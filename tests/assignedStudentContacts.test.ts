import assert from 'node:assert/strict';
import test from 'node:test';
import { decryptStudentContacts } from '../supabase/functions/assigned-student-contacts/decrypt.ts';

test('decrypts authorized fields without returning the key and keeps the WhatsApp fallback', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
  async function encrypt(text: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
    return 'enc:v1:' + Buffer.concat([iv, Buffer.from(body)]).toString('base64');
  }
  const row = {
    phone: await encrypt('test phone'), whatsapp: null, photo: await encrypt('test photo'),
    encryption_key: Buffer.from(secret).toString('base64'),
  };
  assert.deepEqual(await decryptStudentContacts(row), { phone: 'test phone', whatsApp: 'test phone', photo: 'test photo' });
  assert.deepEqual(await decryptStudentContacts({ ...row, whatsapp: await encrypt('test dedicated') }), {
    phone: 'test phone', whatsApp: 'test dedicated', photo: 'test photo',
  });
  assert.deepEqual(await decryptStudentContacts({ ...row, phone: 'plaintext', photo: 'enc:v1:bad' }), {
    phone: null, whatsApp: null, photo: null,
  });
});
