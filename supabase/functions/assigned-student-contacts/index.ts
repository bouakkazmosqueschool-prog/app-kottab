import { createClient } from 'npm:@supabase/supabase-js@2.112.3';
import { decryptStudentContacts, encryptStudentContactChanges } from './decrypt.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'private, no-store',
  'Content-Type': 'application/json',
};
const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers });

function readNumber(value: unknown) {
  if (typeof value !== 'string' || value.length > 48) return undefined;
  const number = value.trim().replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16));
  return !number || /^\+?[0-9\s().-]+$/.test(number) && /^\d{6,17}$/.test(number.replace(/[^0-9]/g, ''))
    ? number : undefined;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token) return reply({ error: 'unauthorized' }, 401);
  try {
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    if (authError || !user || user.role !== 'authenticated') return reply({ error: 'unauthorized' }, 401);
    const body = await request.json().catch(() => null);
    const studentId = body?.studentId;
    if (typeof studentId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(studentId)) {
      return reply({ error: 'invalid_request' }, 400);
    }
    const editing = body.action === 'update';
    if (body.action !== undefined && !editing) return reply({ error: 'invalid_request' }, 400);
    const updatePhone = editing && Object.hasOwn(body, 'phone');
    const updateWhatsApp = editing && Object.hasOwn(body, 'whatsApp');
    const phone = updatePhone ? readNumber(body.phone) : undefined;
    const whatsApp = updateWhatsApp ? readNumber(body.whatsApp) : undefined;
    if (editing && (
      Object.keys(body).some((field) => !['studentId', 'action', 'phone', 'whatsApp'].includes(field))
      || (!updatePhone && !updateWhatsApp)
      || (updatePhone && phone === undefined)
      || (updateWhatsApp && (whatsApp === undefined || (whatsApp && !/^\+[1-9]\d{7,14}$/.test(whatsApp))))
    )) return reply({ error: 'invalid_request' }, 400);
    const { data, error } = await db.rpc('get_assigned_student_contact_ciphertext', {
      p_teacher_id: user.id, p_student_id: studentId,
    });
    if (error) return reply({ error: 'unavailable' }, 503);
    if (!data?.[0]) return reply({ error: 'not_found' }, 404);
    if (editing) {
      const [p_phone, p_whatsapp] = await encryptStudentContactChanges(data[0].encryption_key, phone, whatsApp);
      const { data: saved, error: saveError } = await db.rpc('update_assigned_student_contact_ciphertext', {
        p_teacher_id: user.id, p_student_id: studentId,
        p_update_phone: updatePhone, p_phone, p_update_whatsapp: updateWhatsApp, p_whatsapp,
      });
      if (saveError) return reply({ error: 'unavailable' }, 503);
      return saved ? reply({ saved: true }) : reply({ error: 'not_found' }, 404);
    }
    return reply(await decryptStudentContacts(data[0]));
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
});
