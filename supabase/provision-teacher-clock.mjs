import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, QTUB_CLOCK_PASSWORD, QTUB_FACE_MANAGER } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || (!QTUB_CLOCK_PASSWORD && !QTUB_FACE_MANAGER)) {
  throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then supply QTUB_CLOCK_PASSWORD and/or QTUB_FACE_MANAGER.');
}
if (QTUB_CLOCK_PASSWORD && QTUB_CLOCK_PASSWORD.length < 12) {
  throw new Error('Use a kiosk password of at least 12 characters.');
}

if (QTUB_FACE_MANAGER && (Buffer.byteLength(QTUB_FACE_MANAGER) < 16 || Buffer.byteLength(QTUB_FACE_MANAGER) > 72
  || QTUB_FACE_MANAGER === QTUB_CLOCK_PASSWORD)) throw new Error('Use a distinct management secret of 16–72 bytes.');

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

if (QTUB_CLOCK_PASSWORD) {
  const role = 'qtub_clock_kiosk';
  const { data, error } = await supabase.auth.admin.createUser({
    email: 'attendance-kiosk@kottab.local',
    email_confirm: true,
    password: QTUB_CLOCK_PASSWORD,
    role,
  });
  if (error) throw new Error(`Kiosk provisioning failed (${error.code ?? error.status}).`);
  if (!data.user) throw new Error('Supabase did not return the newly created account.');
  if (data.user.role !== role) {
    const cleanup = await supabase.auth.admin.deleteUser(data.user.id);
    throw new Error(cleanup.error
      ? 'Role verification failed. Disable the newly created kiosk account in Supabase immediately.'
      : 'Role verification failed. The newly created account was removed.');
  }
  console.log('Kiosk identity created.');
}

if (QTUB_FACE_MANAGER) {
  const { error } = await supabase.rpc('teacher_clock_manager', { secret: QTUB_FACE_MANAGER });
  if (error) throw new Error('Face management setup failed.');
  console.log('Face management secret configured.');
}
