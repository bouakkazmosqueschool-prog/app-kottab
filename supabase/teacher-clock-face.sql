begin;
select pg_advisory_xact_lock(730247193);

-- Retire legacy APIs, including any previously granted access. Preserve historical rows.
drop function if exists public.teacher_clock_punch(uuid,text,text);
drop function if exists public.teacher_clock_set_pin(text,text);
drop function if exists public.teacher_clock_seed_pins(jsonb);

create or replace function public.teacher_clock_roster()
returns table (id uuid, name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not teacher_clock_private.is_kiosk() then raise insufficient_privilege; end if;
  return query select p.id,p.name from public.teacher_profiles p
    where p.role in ('teacher','super_admin') order by p.name,p.id;
end;
$$;

create or replace function teacher_clock_private.record_action(p_teacher uuid, p_action text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  recorded_at timestamptz;
  local_day date;
begin
  if p_action is null or p_action not in ('arrive','break_start','break_end','depart') then
    return '{"error":"invalid"}';
  end if;
  perform pg_advisory_xact_lock(730247193);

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


-- Retire only the obsolete enrollment secret. Existing faces and days stay intact.
drop function if exists public.teacher_clock_manager(text);
drop table if exists teacher_clock_private.face_manager;
create table if not exists teacher_clock_private.faces (
  teacher_id uuid primary key references public.teacher_profiles(id) on delete cascade,
  descriptor real[] not null check (cardinality(descriptor)=128),
  consent_at timestamptz not null default clock_timestamp(),
  model text not null default 'face-api-1.7.15-v1'
);
create table if not exists teacher_clock_private.face_sessions (
  token uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  phase text not null,
  profile uuid references public.teacher_profiles(id) on delete cascade,
  gesture text not null,
  issued timestamptz not null default clock_timestamp()
);
-- One-way binding to the last frame only while a second check is pending.
alter table teacher_clock_private.face_sessions add column if not exists probe_hash bytea;
alter table teacher_clock_private.faces enable row level security;
alter table teacher_clock_private.face_sessions enable row level security;
revoke all on all tables in schema teacher_clock_private from public, anon, authenticated, qtub_clock_kiosk;

create or replace function teacher_clock_private.distance(a real[], b real[])
returns double precision language sql immutable strict set search_path = '' as $$
  select sqrt(sum((x-y)::double precision ^ 2)) from unnest(a,b) as pair(x,y)
$$;

drop function if exists teacher_clock_private.mouth_cycle(numeric,numeric,numeric,numeric,numeric,numeric);

-- Single kiosk-only endpoint. No client-supplied identity for recognition or punch.
create or replace function public.teacher_clock_face(req jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, teacher_clock_private, extensions, pg_temp as $$
declare
  op text := req->>'op';
  target uuid;
  ticket face_sessions%rowtype;
  err text;
  sample real[];
  first_frame real[];
  motion real[];
  confidence real[];
  angles real[];
  direction integer;
  step_up boolean := false;
  weak boolean := false;
  active_check boolean := false;
  natural_blink boolean := false;
  eyelids real[];
  eye_angles real[];
  changes real[];
  closed_sample real[];
  verified real[];
  best uuid;
  label text;
  actions text[];
  scores double precision[];
  stamp timestamptz;
begin
  if not is_kiosk() then raise insufficient_privilege; end if;
  if op is null or op not in ('start','enroll','scan','punch') or octet_length(req::text)>24000 then
    return '{"error":"invalid"}';
  end if;
  perform pg_advisory_xact_lock(730247193);
  stamp := clock_timestamp();
  delete from face_sessions where issued < stamp - interval '40 seconds';
  if op in ('start','enroll') then
    insert into attempts(bucket,window_start,failures) values ('face',stamp,1)
      on conflict(bucket) do update set
        failures = case when attempts.window_start < stamp - interval '1 minute' then 1 else attempts.failures+1 end,
        window_start = case when attempts.window_start < stamp - interval '1 minute' then stamp else attempts.window_start end;
    if (select failures from attempts where bucket='face')>30 then return '{"error":"slow"}'; end if;
    if op <> 'start' then
      target := (req->>'teacher')::uuid;
      if not exists(select from public.teacher_profiles where id=target and role in ('teacher','super_admin')) then
        return '{"error":"invalid"}';
      end if;
      if op='enroll' and req->'consent' is distinct from 'true'::jsonb then return '{"error":"consent"}'; end if;
      if exists (select from faces where teacher_id=target) then
        return '{"error":"registered"}';
      end if;
    end if;
    insert into face_sessions(owner_id,phase,profile,gesture)
      values(auth.uid(),op,target,'passive')
      returning * into ticket;
    return jsonb_build_object('token',ticket.token);
  end if;

  delete from face_sessions where token=(req->>'token')::uuid and owner_id=auth.uid() returning * into ticket;
  if not found or (op='punch') <> (ticket.phase='confirmed')
    or stamp-ticket.issued > (case when op='punch' then interval '20 seconds' else interval '40 seconds' end)
    then return '{"error":"expired"}'; end if;

  -- The controlled kiosk evaluates three fresh RGB crops locally. No pixels are sent.
  if op='scan' then
    -- Attendance never issues or consumes a guided challenge. Enrollment may.
    if ticket.phase='start' and ticket.gesture<>'passive' then return '{"error":"expired"}'; end if;
    if ticket.gesture not in ('passive','left','right','eyes_left','eyes_right') then return '{"error":"expired"}'; end if;
    if jsonb_typeof(req->'scores') is distinct from 'array' or jsonb_typeof(req->'angles') is distinct from 'array'
      then return '{"error":"invalid"}'; end if;
    if jsonb_array_length(req->'scores')<>3 or jsonb_array_length(req->'angles')<>3
      or exists(select from jsonb_array_elements((req->'scores') || (req->'angles')) as t(v)
        where jsonb_typeof(v)<>'number') then return '{"error":"invalid"}'; end if;
    select array_agg(v::real order by i) into confidence from jsonb_array_elements_text(req->'scores') with ordinality as e(v,i);
    select array_agg(v::real order by i) into angles from jsonb_array_elements_text(req->'angles') with ordinality as e(v,i);
    if exists(select from unnest(confidence) v where v not between 0 and 1)
      then return '{"error":"invalid"}'; end if;
    -- An isolated bad exposure can only lead to a challenge, never a passive match.
    weak := (select count(*) from unnest(confidence) v where v<0.10)>=2
      or (select max(v) from unnest(confidence) v)<0.35;
    if ticket.gesture='passive' then
      natural_blink := ticket.phase='start' and req ? 'noseChange';
      if weak and not natural_blink and req->'recaptured' is distinct from 'true'::jsonb then return '{"error":"spoof"}'; end if;
      if exists(select from unnest(angles) v where abs(v)>0.18) then return '{"error":"uncertain"}'; end if;
      -- A high classifier score alone cannot clear a flat, translated image.
      if jsonb_typeof(req->'residuals') is distinct from 'array' then return '{"error":"invalid"}'; end if;
      if jsonb_array_length(req->'residuals')<>2 or exists (
        select from jsonb_array_elements(req->'residuals') as t(v)
        where jsonb_typeof(v)<>'number' or v::text::real not between 0 and 30
      ) then return '{"error":"invalid"}'; end if;
      step_up := (select min(v)<0.75 or avg(v)<0.90 from unnest(confidence) v)
        or (ticket.phase='enroll' and coalesce(req->>'recaptured','false')<>'false')
        or least((req->'residuals'->>0)::real,(req->'residuals'->>1)::real)<3.5;
    end if;
    if ticket.gesture<>'passive' or natural_blink then
      direction := case when ticket.gesture in ('right','eyes_right') then 1 else -1 end;
      active_check := natural_blink or ticket.gesture in ('eyes_left','eyes_right') or weak or confidence[3]<0.35
        or (select avg(v) from unnest(confidence) v)<0.35 or req ? 'eyes';
      if active_check then
        -- Both eyes must change and recover while the head stays facing forward.
        if jsonb_typeof(req->'eyes') is distinct from 'array'
          or jsonb_typeof(req->'eyeChanges') is distinct from 'array'
          or jsonb_typeof(req->'eyeAngles') is distinct from 'array'
          or jsonb_typeof(req->'closedSample') is distinct from 'array' then return '{"error":"spoof"}'; end if;
        if jsonb_array_length(req->'eyes')<>6 or jsonb_array_length(req->'eyeAngles')<>2
          or jsonb_array_length(req->'eyeChanges')<>4
          or exists(select from jsonb_array_elements((req->'eyes')||(req->'eyeAngles')||(req->'eyeChanges')) t(v)
            where jsonb_typeof(v)<>'number') then return '{"error":"invalid"}'; end if;
        select array_agg(v::real order by i) into eyelids from jsonb_array_elements_text(req->'eyes') with ordinality e(v,i);
        select array_agg(v::real order by i) into eye_angles from jsonb_array_elements_text(req->'eyeAngles') with ordinality e(v,i);
        select array_agg(v::real order by i) into changes from jsonb_array_elements_text(req->'eyeChanges') with ordinality e(v,i);
        if exists(select from generate_series(1,2) i where eyelids[i] not between 0.14 and 0.6
          or eyelids[i+2] not between 0 and 0.94*eyelids[i]
          or eyelids[i+4] not between greatest(0.86*eyelids[i],1.045*eyelids[i+2]) and 0.6
          or changes[i] not between 16 and 255 or changes[i+2] not between 0 and changes[i]*0.75
          or abs(eye_angles[i])>0.15 or abs(eye_angles[i]-angles[3])>0.06)
          or abs(eye_angles[1]-eye_angles[2])>0.06 then return '{"error":"eyes"}'; end if;
      end if;
      if natural_blink then
        if jsonb_typeof(req->'noseChange') is distinct from 'number'
          or (req->>'noseChange')::real not between 0 and 10
          or least(changes[1],changes[2])<greatest(18,2.5*(req->>'noseChange')::real)
          or changes[3]>changes[1]*0.65 or changes[4]>changes[2]*0.65
          or eye_angles[1]<>angles[1] or eye_angles[2]<>angles[2]
          or req->'closedSample' is distinct from req->'motion'
          then return '{"error":"eyes"}'; end if;
      elsif stamp-ticket.issued>interval '28 seconds' or ticket.probe_hash is null
        or ticket.probe_hash is distinct from digest((req->'first')::text,'sha256')
        or abs(angles[1])>0.18 or abs(angles[2])>0.65 or abs(angles[3])>0.15
        or direction*angles[2]<0.10 or direction*(angles[2]-angles[1])<0.13
        or direction*(angles[2]-angles[3])<0.10 or abs(angles[3]-angles[1])>0.075
        then return '{"error":"uncertain"}'; end if;
    end if;
  elsif jsonb_typeof(req->'live') is distinct from 'number' or (req->>'live')::real not between 0 and 1
    or (ticket.gesture<>'active' and (req->>'live')::real<0.35) then
    return '{"error":"spoof"}';
  end if;

  foreach err in array (case when op='punch' and ticket.gesture='active' then array['verified','sample']
    when op='punch' then array['sample'] when active_check then array['closedSample','first','motion','sample']
    else array['first','motion','sample'] end) loop
    if jsonb_typeof(req->err) is distinct from 'array' or jsonb_array_length(req->err)<>128
      then return '{"error":"uncertain"}'; end if;
    select array_agg(v::real order by i) into sample from jsonb_array_elements_text(req->err) with ordinality as e(v,i);
    if exists(select from unnest(sample) v where v is null or abs(v)>2)
      or (select sum(v*v) from unnest(sample) v) not between 0.5 and 4 then return '{"error":"uncertain"}'; end if;
    if err='first' then first_frame:=sample; elsif err='motion' then motion:=sample; end if;
    if err='closedSample' then closed_sample:=sample; elsif err='verified' then verified:=sample; end if;
  end loop;
  if op='punch' and ticket.gesture='active' and (ticket.probe_hash is null
    or ticket.probe_hash is distinct from digest((req->'verified')::text,'sha256')
    or distance(verified,sample) not between 0.001 and 0.32) then return '{"error":"lost"}'; end if;
  if op='scan' then
    if active_check and (distance(closed_sample,sample) not between 0.01 and 0.38
      or distance(closed_sample,first_frame)>0.38) then return '{"error":"eyes"}'; end if;
    if distance(first_frame,sample)>0.38 or distance(motion,sample)>0.45 or distance(first_frame,motion)>0.45
      then return '{"error":"uncertain"}'; end if;
    if greatest(distance(first_frame,motion),distance(first_frame,sample),distance(motion,sample))<0.001
      then return '{"error":"stalled"}'; end if;
    if ticket.gesture='passive' and not natural_blink and (step_up or distance(first_frame,motion)<0.005 or distance(motion,sample)<0.005) then
      if ticket.phase='start' then return '{"error":"presence"}'; end if;
      insert into face_sessions(owner_id,phase,profile,gesture,probe_hash)
        values(auth.uid(),ticket.phase,ticket.profile,(case when weak then 'eyes_' else '' end) ||
          case when random()<0.5 then 'left' else 'right' end,
          digest((req->'sample')::text,'sha256')) returning * into ticket;
      return jsonb_build_object('token',ticket.token,'direction',replace(ticket.gesture,'eyes_',''),'eyes',weak);
    end if;
    if ticket.gesture<>'passive' and least(distance(first_frame,motion),distance(motion,sample))<0.015
      then return '{"error":"uncertain"}'; end if;
  end if;

  if ticket.phase='enroll' then
    if not exists(select from public.teacher_profiles where id=ticket.profile and role in ('teacher','super_admin'))
      or exists(select from faces where teacher_id<>ticket.profile and least(distance(descriptor,sample),
        distance(descriptor,first_frame),distance(descriptor,motion))<0.52)
      then return '{"error":"uncertain"}'; end if;
    delete from face_sessions where profile=ticket.profile;
    insert into faces(teacher_id,descriptor) values(ticket.profile,sample)
      on conflict(teacher_id) do nothing;
    if not found then return '{"error":"registered"}'; end if;
    return '{"saved":true}';
  end if;

  select (array_agg(id order by d))[1], array_agg(d order by d) into best,scores from (
    select p.id, distance(f.descriptor,sample) d from faces f join public.teacher_profiles p on p.id=f.teacher_id
      where p.role in ('teacher','super_admin') and f.model='face-api-1.7.15-v1' order by d limit 2
  ) ranked;
  if best is null or scores[1]>0.43 or scores[2]-scores[1]<0.08 then return '{"error":"uncertain"}'; end if;
  if op='punch' then
    if best is distinct from ticket.profile then return '{"error":"uncertain"}'; end if;
    return record_action(best,req->>'action');
  end if;
  if exists(select from faces where teacher_id=best and
    (distance(descriptor,first_frame)>0.43 or distance(descriptor,motion)>0.49)) then return '{"error":"uncertain"}'; end if;
  -- A hint for the kiosk only. record_action still enforces the state at punch time.
  select case
    when departed_at is not null then array[]::text[]
    when break_started_at is null then array['break_start','depart']
    when break_ended_at is null then array['break_end']
    else array['depart'] end
    into actions from days where teacher_id=best and day=(stamp at time zone 'Africa/Casablanca')::date;
  if not found then actions := array['arrive']; end if;
  select name into label from public.teacher_profiles where id=best;
  insert into face_sessions(owner_id,phase,profile,gesture,probe_hash)
    values(auth.uid(),'confirmed',best,case when active_check then 'active' else ticket.gesture end,
      case when active_check then digest((req->'sample')::text,'sha256') end)
    returning * into ticket;
  return jsonb_build_object('token',ticket.token,'name',label,'actions',actions);
end;
$$;
revoke all on function public.teacher_clock_face(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.teacher_clock_face(jsonb) to qtub_clock_kiosk;
revoke all on function teacher_clock_private.record_action(uuid,text), teacher_clock_private.distance(real[],real[])
  from public, anon, authenticated, qtub_clock_kiosk;

-- Revocation requires the authenticated director, never a kiosk session.
create or replace function public.teacher_clock_revoke_face(p_teacher uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'authenticated' or not exists (
    select from public.teacher_profiles p join auth.users u on u.id=p.id
    where p.id=auth.uid() and p.role='super_admin' and lower(u.email)='abdelhaq.fadli@kottab.local'
  ) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(730247193);
  delete from teacher_clock_private.face_sessions where profile=p_teacher;
  delete from teacher_clock_private.faces where teacher_id=p_teacher;
  return found;
end;
$$;
revoke all on function public.teacher_clock_revoke_face(uuid) from public,anon,qtub_clock_kiosk,service_role;
grant execute on function public.teacher_clock_revoke_face(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
