begin;

set local lock_timeout = '3s';

create table if not exists public.student_parent_notices (
  student_id text primary key references public.students(id) on delete cascade,
  message text not null check (char_length(message) between 1 and 2000),
  priority text not null check (priority in ('info', 'warning', 'error'))
);

alter table public.student_parent_notices enable row level security;
revoke all on public.student_parent_notices from public, anon, authenticated, qtub_clock_kiosk;

create or replace function public.get_student_parent_notice(p_student_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('message', n.message, 'priority', n.priority)
  from public.student_parent_notices n
  join public.students s on s.id = n.student_id
  join public.teacher_profiles p on p.id = auth.uid()
  where auth.role() = 'authenticated' and n.student_id = p_student_id
    and (p.role in ('super_admin', 'supervisor') or (p.role = 'teacher' and s.created_by = p.id));
$$;

create or replace function public.set_student_parent_notice(p_student_id text, p_message text, p_priority text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  notice_text text := btrim(coalesce(p_message, ''), E' \t\r\n');
begin
  if auth.role() is distinct from 'authenticated' then raise insufficient_privilege; end if;
  perform 1
  from public.students s
  join public.teacher_profiles p on p.id = auth.uid()
  where s.id = p_student_id
    and (p.role in ('super_admin', 'supervisor') or (p.role = 'teacher' and s.created_by = p.id))
  for update of s for share of p;
  if not found then raise insufficient_privilege; end if;

  if p_message is null and p_priority is null then
    delete from public.student_parent_notices where student_id = p_student_id;
  else
    if char_length(notice_text) not between 1 and 2000
      or p_priority is null or p_priority not in ('info', 'warning', 'error') then
      raise invalid_parameter_value;
    end if;
    insert into public.student_parent_notices (student_id, message, priority)
    values (p_student_id, notice_text, p_priority)
    on conflict (student_id) do update set message = excluded.message, priority = excluded.priority;
  end if;
end;
$$;

create or replace function public.get_public_student_parent_notice(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('message', n.message, 'priority', n.priority)
  from public.student_public_links l
  join public.student_parent_notices n on n.student_id = l.student_id
  where l.token = p_token;
$$;

revoke all on function public.get_student_parent_notice(text),
  public.set_student_parent_notice(text, text, text),
  public.get_public_student_parent_notice(uuid)
  from public, anon, authenticated, qtub_clock_kiosk;
grant execute on function public.get_student_parent_notice(text),
  public.set_student_parent_notice(text, text, text) to authenticated;
grant execute on function public.get_public_student_parent_notice(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
