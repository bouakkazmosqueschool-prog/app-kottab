import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, QTUB_CLOCK_PASSWORD } = process.env;
const pinsPath = process.argv[2];
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || (!QTUB_CLOCK_PASSWORD && !pinsPath)) {
  throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then supply QTUB_CLOCK_PASSWORD and/or a PIN file path.');
}
if (QTUB_CLOCK_PASSWORD && QTUB_CLOCK_PASSWORD.length < 12) {
  throw new Error('Use a kiosk password of at least 12 characters.');
}

const pins = pinsPath ? JSON.parse(await readFile(pinsPath, 'utf8')) : [];
if (!Array.isArray(pins) || pins.some((entry) => typeof entry?.email !== 'string'
  || typeof entry.pin !== 'string' || !/^[0-9]{6,12}$/.test(entry.pin))
  || new Set(pins.map(({ email }) => email.toLowerCase())).size !== pins.length
  || new Set(pins.map(({ pin }) => pin)).size !== pins.length) {
  throw new Error('The PIN file must contain distinct teacher emails and distinct PIN strings of 6–12 digits.');
}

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

for (const [index, entry] of pins.entries()) {
  const { error } = await supabase.rpc('teacher_clock_set_pin', { p_email: entry.email.trim(), p_pin: entry.pin });
  if (error) throw new Error(`PIN provisioning failed for entry ${index + 1} (${error.code}).`);
}
console.log(`Configured PINs: ${pins.length}.`);
