begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
set local search_path = public, extensions;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'qtub_clock_kiosk') then
    create role qtub_clock_kiosk nologin noinherit;
  end if;
end;
$$;
grant qtub_clock_kiosk to authenticator;
grant usage on schema public to qtub_clock_kiosk;

-- PUBLIC is inherited even by NOINHERIT roles. Preserve the existing API roles'
-- access to any public RPCs that previously relied on the implicit grant.
do $$
declare routine record;
begin
  for routine in
    select p.oid::regprocedure as signature
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
      and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner)))
        where grantee = 0 and privilege_type = 'EXECUTE')
  loop
    execute format('grant execute on function %s to anon, authenticated, service_role, supabase_auth_admin', routine.signature);
    execute format('revoke execute on function %s from public', routine.signature);
  end loop;
end;
$$;
alter default privileges revoke execute on functions from public;

create schema if not exists teacher_clock_private;
revoke all on schema teacher_clock_private from public, anon, authenticated, qtub_clock_kiosk;

create table if not exists teacher_clock_private.pins (
  teacher_id uuid primary key references public.teacher_profiles(id) on delete cascade,
  pin_hash text not null
);
create table if not exists teacher_clock_private.days (
  teacher_id uuid not null references public.teacher_profiles(id),
  day date not null,
  arrived_at timestamptz not null,
  break_started_at timestamptz,
  break_ended_at timestamptz,
  departed_at timestamptz,
  primary key (teacher_id, day),
  check (break_started_at is null or break_started_at > arrived_at),
  check (break_ended_at is null or (break_started_at is not null and break_ended_at > break_started_at)),
  check (departed_at is null or (departed_at > arrived_at and (
    break_started_at is null or (break_ended_at is not null and departed_at > break_ended_at)
  )))
);
create table if not exists teacher_clock_private.attempts (
  bucket text primary key,
  window_start timestamptz not null,
  failures integer not null default 0
);
alter table teacher_clock_private.pins enable row level security;
alter table teacher_clock_private.days enable row level security;
alter table teacher_clock_private.attempts enable row level security;
revoke all on all tables in schema teacher_clock_private from public, anon, authenticated, qtub_clock_kiosk;

create or replace function teacher_clock_private.is_kiosk()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(auth.role() = 'qtub_clock_kiosk' and exists (
    select 1 from auth.users u where u.id = auth.uid() and u.role = 'qtub_clock_kiosk'
      and lower(u.email) = 'attendance-kiosk@kottab.local'
  ), false);
$$;

create or replace function public.teacher_clock_roster()
returns table (id uuid, name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not teacher_clock_private.is_kiosk() then raise insufficient_privilege; end if;
  return query select p.id, p.name from public.teacher_profiles p
    join teacher_clock_private.pins c on c.teacher_id = p.id
    where p.role in ('teacher', 'super_admin') order by p.name, p.id;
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
  if p_teacher is null or p_pin is null or p_pin !~ '^[0-9]{6,12}$'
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

create or replace function public.teacher_clock_report(p_day date)
returns table (teacher_id uuid, name text, arrived_at timestamptz, break_started_at timestamptz,
  break_ended_at timestamptz, departed_at timestamptz, worked_seconds integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'authenticated' or not exists (
    select 1 from public.teacher_profiles p join auth.users u on u.id = p.id where p.id = auth.uid()
    and ((p.role = 'super_admin' and lower(u.email) = 'abdelhaq.fadli@kottab.local')
      or (p.role = 'supervisor' and lower(u.email) = 'ahmed.zemmouri@kottab.local'))
  ) then raise insufficient_privilege; end if;
  return query select p.id, p.name, d.arrived_at, d.break_started_at, d.break_ended_at, d.departed_at,
    floor(extract(epoch from (d.departed_at - d.arrived_at
      - coalesce(d.break_ended_at - d.break_started_at, interval '0 seconds'))))::integer
    from public.teacher_profiles p left join teacher_clock_private.days d
      on d.teacher_id = p.id and d.day = p_day
    where p.role in ('teacher', 'super_admin') or d.teacher_id is not null
    order by p.name, p.id;
end;
$$;

create or replace function public.teacher_clock_set_pin(p_email text, p_pin text)
returns void language plpgsql security definer set search_path = extensions, public, pg_temp as $$
declare staff_id uuid;
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
  if p_pin is null or p_pin !~ '^[0-9]{6,12}$' then raise invalid_parameter_value; end if;
  select p.id into strict staff_id from public.teacher_profiles p join auth.users u on u.id = p.id
    where lower(u.email) = lower(p_email) and p.role in ('teacher', 'super_admin');
  perform pg_advisory_xact_lock(730247193);
  insert into teacher_clock_private.pins(teacher_id, pin_hash)
    values (staff_id, crypt(p_pin, gen_salt('bf', 10)))
    on conflict (teacher_id) do update set pin_hash = excluded.pin_hash;
  delete from teacher_clock_private.attempts where bucket = staff_id::text;
end;
$$;

revoke all on function public.teacher_clock_roster(), public.teacher_clock_punch(uuid, text, text),
  public.teacher_clock_report(date), public.teacher_clock_set_pin(text, text)
  from public, anon, authenticated, qtub_clock_kiosk, service_role;
grant execute on function public.teacher_clock_roster(), public.teacher_clock_punch(uuid, text, text) to qtub_clock_kiosk;
grant execute on function public.teacher_clock_report(date) to authenticated;
grant execute on function public.teacher_clock_set_pin(text, text) to service_role;

do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and (has_table_privilege('qtub_clock_kiosk', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_any_column_privilege('qtub_clock_kiosk', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
  ) or exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
      and p.oid not in ('public.teacher_clock_roster()'::regprocedure, 'public.teacher_clock_punch(uuid,text,text)'::regprocedure)
      and has_function_privilege('qtub_clock_kiosk', p.oid, 'EXECUTE')
  ) then raise exception 'Kiosk role has unexpected API grants'; end if;
end;
$$;
notify pgrst, 'reload schema';
commit;
