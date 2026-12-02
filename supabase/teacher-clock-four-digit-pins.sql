begin;

-- The previous format cannot be validated from its hashes. Stop if codes
-- already exist, leaving them active for a separate, authorized transition.
set local lock_timeout = '3s';
select pg_advisory_xact_lock(730247193);
do $$
begin
  if exists (select 1 from teacher_clock_private.pins) then
    raise exception 'Existing teacher PINs must be preserved';
  end if;
end;
$$;

create or replace function public.teacher_clock_punch(p_teacher uuid, p_pin text, p_action text)
returns jsonb language plpgsql security definer set search_path = extensions, public, pg_temp as $$
declare
  recorded_at timestamptz;
  local_day date;
  profile_hash text;
  per_teacher text;
begin
  if not teacher_clock_private.is_kiosk() then raise insufficient_privilege; end if;
  if p_teacher is null or p_pin is null or p_pin !~ '^[0-9]{4}$'
    or p_action is null or p_action not in ('arrive', 'break_start', 'break_end', 'depart') then
    return jsonb_build_object('error', 'invalid');
  end if;

  -- Serialize checks and punches so concurrent requests cannot bypass either limit.
  perform pg_advisory_xact_lock(730247193);
  recorded_at := clock_timestamp();
  select c.pin_hash into profile_hash from teacher_clock_private.pins c
    join public.teacher_profiles p on p.id = c.teacher_id
    where c.teacher_id = p_teacher and p.role in ('teacher', 'super_admin');
  per_teacher := coalesce(case when profile_hash is not null then p_teacher::text end, 'unknown');
  insert into teacher_clock_private.attempts(bucket, window_start)
    values ('all', recorded_at), (per_teacher, recorded_at)
    on conflict (bucket) do nothing;
  update teacher_clock_private.attempts set window_start = recorded_at, failures = 0
    where bucket in ('all', per_teacher) and window_start <= recorded_at - interval '15 minutes';
  if exists (select 1 from teacher_clock_private.attempts
    where (bucket = 'all' and failures >= 30) or (bucket = per_teacher and failures >= 5)) then
    return jsonb_build_object('error', 'limited');
  end if;
  if profile_hash is null or crypt(p_pin, profile_hash) is distinct from profile_hash then
    update teacher_clock_private.attempts set failures = failures + 1 where bucket in ('all', per_teacher);
    return jsonb_build_object('error', 'invalid');
  end if;

  recorded_at := clock_timestamp();
  local_day := (recorded_at at time zone 'Africa/Casablanca')::date;
  if p_action = 'arrive' then
    insert into teacher_clock_private.days(teacher_id, day, arrived_at)
      values (p_teacher, local_day, recorded_at) on conflict do nothing;
  elsif p_action = 'break_start' then
    update teacher_clock_private.days set break_started_at = recorded_at
      where teacher_id = p_teacher and day = local_day and break_started_at is null
        and departed_at is null and recorded_at > arrived_at;
  elsif p_action = 'break_end' then
    update teacher_clock_private.days set break_ended_at = recorded_at
      where teacher_id = p_teacher and day = local_day and break_ended_at is null
        and departed_at is null and recorded_at > break_started_at;
  else
    update teacher_clock_private.days set departed_at = recorded_at
      where teacher_id = p_teacher and day = local_day and departed_at is null
        and recorded_at > arrived_at and (break_started_at is null or recorded_at > break_ended_at);
  end if;
  if not found then return jsonb_build_object('error', 'transition'); end if;
  return jsonb_build_object('recorded_at', recorded_at);
end;
$$;

create or replace function public.teacher_clock_set_pin(p_email text, p_pin text)
returns void language plpgsql security definer set search_path = extensions, public, pg_temp as $$
declare staff_id uuid;
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then raise invalid_parameter_value; end if;
  select p.id into strict staff_id from public.teacher_profiles p join auth.users u on u.id = p.id
    where lower(u.email) = lower(p_email) and p.role in ('teacher', 'super_admin');
  perform pg_advisory_xact_lock(730247193);
  insert into teacher_clock_private.pins(teacher_id, pin_hash)
    values (staff_id, crypt(p_pin, gen_salt('bf', 10)))
    on conflict (teacher_id) do update set pin_hash = excluded.pin_hash;
  delete from teacher_clock_private.attempts where bucket = staff_id::text;
end;
$$;

create or replace function public.teacher_clock_seed_pins(p_pins jsonb)
returns integer language plpgsql security definer set search_path = extensions, public, pg_temp as $$
declare inserted integer;
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
  if jsonb_typeof(p_pins) is distinct from 'array' then raise invalid_parameter_value; end if;
  if jsonb_array_length(p_pins) not between 1 and 100 then raise invalid_parameter_value; end if;
  if exists (select 1 from jsonb_array_elements(p_pins) entry
    where jsonb_typeof(entry->'pin') is distinct from 'string' or entry->>'pin' !~ '^[0-9]{4}$') then
    raise invalid_parameter_value;
  end if;
  perform pg_advisory_xact_lock(730247193);
  if exists (select 1 from teacher_clock_private.pins) then raise unique_violation; end if;
  if exists (select 1 from jsonb_to_recordset(p_pins) as x(teacher_id uuid, pin text)
    group by pin having count(*) > 1) then raise invalid_parameter_value; end if;

  insert into teacher_clock_private.pins (teacher_id, pin_hash)
    select p.id, crypt(x.pin, gen_salt('bf', 10))
    from jsonb_to_recordset(p_pins) as x(teacher_id uuid, pin text)
    join public.teacher_profiles p on p.id = x.teacher_id
    join auth.users u on u.id = p.id
    where p.role in ('teacher', 'super_admin') and lower(u.email) like '%@kottab.local';
  get diagnostics inserted = row_count;
  if inserted <> jsonb_array_length(p_pins) or inserted <> (
    select count(*) from public.teacher_profiles p join auth.users u on u.id = p.id
    where p.role in ('teacher', 'super_admin') and lower(u.email) like '%@kottab.local'
  ) then raise invalid_parameter_value; end if;
  return inserted;
end;
$$;
revoke all on function public.teacher_clock_seed_pins(jsonb) from public, anon, authenticated, qtub_clock_kiosk, service_role;
grant execute on function public.teacher_clock_seed_pins(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
