begin;

set local lock_timeout = '3s';

create or replace function public.enforce_student_contacts()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  phone_changed boolean;
  photo_changed boolean;
begin
  if tg_op = 'INSERT' then
    phone_changed := new.guardian_phone is not null;
    photo_changed := new.photo is not null;
  else
    phone_changed := new.guardian_phone is distinct from old.guardian_phone;
    photo_changed := new.photo is distinct from old.photo;
  end if;
  if not phone_changed and not photo_changed and new.guardian_whatsapp is null then
    return new;
  end if;
  -- The Edge Function writes phone ciphertext through the service-only RPC.
  if tg_op = 'UPDATE' and auth.role() = 'service_role' and phone_changed
    and not photo_changed and new.guardian_whatsapp is null
    and new.id = old.id and new.created_by is not distinct from old.created_by
    and (new.guardian_phone is null or new.guardian_phone like 'enc:v1:%') then
    return new;
  end if;
  if not public.can_manage_student_contacts() then
    raise exception 'Student contact update is forbidden' using errcode = '42501';
  end if;
  if (phone_changed and new.guardian_phone not like 'enc:v1:%')
    or (photo_changed and new.photo not like 'enc:v1:%')
    or (new.guardian_whatsapp <> '' and new.guardian_whatsapp not like 'enc:v1:%') then
    raise exception 'Student contact details must be encrypted' using errcode = '23514';
  end if;
  if new.guardian_whatsapp is null then
    return new;
  end if;

  if new.guardian_whatsapp = '' then
    delete from public.student_whatsapp_details where student_id = new.id;
  else
    insert into public.student_whatsapp_details (student_id, guardian_whatsapp)
    values (new.id, new.guardian_whatsapp)
    on conflict (student_id) do update set guardian_whatsapp = excluded.guardian_whatsapp;
  end if;
  new.guardian_whatsapp := null;
  return new;
end;
$$;


create or replace function public.update_assigned_student_contact_ciphertext(
  p_teacher_id uuid, p_student_id text,
  p_update_phone boolean, p_phone text,
  p_update_whatsapp boolean, p_whatsapp text
)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise insufficient_privilege;
  end if;

  -- Lock the assignment before writing either field. A concurrent reassignment
  -- and a contact update are ordered by the same student row lock.
  perform 1 from public.students s
    join public.teacher_profiles t on t.id = s.created_by and t.role = 'teacher'
    where s.created_by = p_teacher_id and s.id = p_student_id
    for update of s for share of t;
  if not found then return false; end if;

  if (p_update_phone and p_phone not like 'enc:v1:%')
    or (p_update_whatsapp and p_whatsapp not like 'enc:v1:%') then
    raise check_violation;
  end if;

  if p_update_phone then
    update public.students set guardian_phone = p_phone where id = p_student_id;
  end if;
  if p_update_whatsapp then
    if p_whatsapp is null then
      delete from public.student_whatsapp_details where student_id = p_student_id;
    else
      insert into public.student_whatsapp_details (student_id, guardian_whatsapp)
      values (p_student_id, p_whatsapp)
      on conflict (student_id) do update set guardian_whatsapp = excluded.guardian_whatsapp;
    end if;
  end if;
  return true;
end;
$$;

revoke all on function public.update_assigned_student_contact_ciphertext(uuid, text, boolean, text, boolean, text)
  from public, anon, authenticated, qtub_clock_kiosk, service_role;
grant execute on function public.update_assigned_student_contact_ciphertext(uuid, text, boolean, text, boolean, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
