begin;

-- Only the Edge Function's service client may receive the key and ciphertext.
-- Its user ID comes from a validated Auth token, never from the request payload.
create or replace function public.get_assigned_student_contact_ciphertext(p_teacher_id uuid, p_student_id text)
returns table (phone text, whatsapp text, photo text, encryption_key text)
language sql stable security definer set search_path = '' as $$
  select s.guardian_phone, w.guardian_whatsapp, s.photo,
    (select decrypted_secret from vault.decrypted_secrets where name = 'pii_key' limit 1)
  from public.students s
  join public.teacher_profiles t on t.id = s.created_by and t.role = 'teacher'
  left join public.student_whatsapp_details w on w.student_id = s.id
  where auth.role() = 'service_role' and s.created_by = p_teacher_id and s.id = p_student_id;
$$;

revoke all on function public.get_assigned_student_contact_ciphertext(uuid, text)
  from public, anon, authenticated, qtub_clock_kiosk, service_role;
grant execute on function public.get_assigned_student_contact_ciphertext(uuid, text) to service_role;
notify pgrst, 'reload schema';
commit;
