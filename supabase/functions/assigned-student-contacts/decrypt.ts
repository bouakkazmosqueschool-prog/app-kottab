type Ciphertext = { phone: string | null; whatsapp: string | null; photo: string | null; encryption_key: string | null };

function bytes(base64: string) {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export async function decryptStudentContacts(row: Ciphertext) {
  if (!row.phone && !row.whatsapp && !row.photo) return { phone: null, whatsApp: null, photo: null };
  if (!row.encryption_key) throw new Error('Contact key unavailable');
  const key = await crypto.subtle.importKey('raw', bytes(row.encryption_key), 'AES-GCM', false, ['decrypt']);

  async function decrypt(value: string | null) {
    if (!value?.startsWith('enc:v1:')) return null;
    try {
      const encoded = bytes(value.slice(7));
      const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: encoded.slice(0, 12) }, key, encoded.slice(12));
      return new TextDecoder().decode(plaintext) || null;
    } catch {
      return null;
    }
  }
  const [phone, whatsApp, photo] = await Promise.all([decrypt(row.phone), decrypt(row.whatsapp), decrypt(row.photo)]);
  return { phone, whatsApp: whatsApp ?? phone, photo };
}
