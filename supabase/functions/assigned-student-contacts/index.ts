import { createClient } from 'npm:@supabase/supabase-js@2.112.3';
import { decryptStudentContacts } from './decrypt.ts';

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
    const { data, error } = await db.rpc('get_assigned_student_contact_ciphertext', {
      p_teacher_id: user.id, p_student_id: studentId,
    });
    if (error) return reply({ error: 'unavailable' }, 503);
    if (!data?.[0]) return reply({ error: 'not_found' }, 404);
    return reply(await decryptStudentContacts(data[0]));
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
});
