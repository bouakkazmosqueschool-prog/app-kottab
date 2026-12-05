import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { decryptStudentContacts, encryptStudentContactChanges } from '../supabase/functions/assigned-student-contacts/decrypt.ts';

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
  assert.deepEqual(await decryptStudentContacts(row), {
    phone: 'test phone', whatsApp: 'test phone', whatsAppOverride: null, photo: 'test photo',
  });
  assert.deepEqual(await decryptStudentContacts({ ...row, whatsapp: await encrypt('test dedicated') }), {
    phone: 'test phone', whatsApp: 'test dedicated', whatsAppOverride: 'test dedicated', photo: 'test photo',
  });
  assert.deepEqual(await decryptStudentContacts({ ...row, phone: 'plaintext', photo: 'enc:v1:bad' }), {
    phone: null, whatsApp: null, whatsAppOverride: null, photo: null,
  });
  const [phone, whatsapp] = await encryptStudentContactChanges(row.encryption_key, '0612345678', '+212698765432');
  assert.match(phone!, /^enc:v1:/);
  assert.match(whatsapp!, /^enc:v1:/);
  assert.deepEqual(await decryptStudentContacts({ ...row, phone, whatsapp }), {
    phone: '0612345678', whatsApp: '+212698765432', whatsAppOverride: '+212698765432', photo: 'test photo',
  });
  assert.deepEqual(await encryptStudentContactChanges(row.encryption_key, '', undefined), [null, null]);
  await assert.rejects(encryptStudentContactChanges(null, '0612345678'));
});

test('only the contact service can edit numbers for the currently assigned teacher', async () => {
  const db = new PGlite();
  const teacher = '00000000-0000-0000-0000-000000000001';
  const other = '00000000-0000-0000-0000-000000000002';
  const supervisor = '00000000-0000-0000-0000-000000000003';
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role qtub_clock_kiosk;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid, email text);
      create schema vault;
      create table vault.decrypted_secrets (name text, decrypted_secret text);
      create function auth.uid() returns uuid language sql stable as
        'select null::uuid';
      create function auth.role() returns text language sql stable as
        'select current_setting(''test.role'', true)';
      create function public.is_super_teacher() returns boolean language sql stable as 'select false';
      create function public.is_supervisor() returns boolean language sql stable as 'select false';
      create table public.teacher_profiles (id uuid primary key, role text);
      insert into public.teacher_profiles values
        ('${teacher}', 'teacher'), ('${other}', 'teacher'), ('${supervisor}', 'supervisor');
      create table public.students (id text primary key, created_by uuid, guardian_phone text, photo text);
      insert into public.students values ('first', '${teacher}', null, 'enc:v1:photo'),
        ('second', '${other}', null, null), ('third', '${supervisor}', null, null);
      grant insert, update, select on public.students to authenticated;
    `);
    for (const file of ['add-student-whatsapp.sql', 'allow-assigned-student-contact-edits.sql']) {
      await db.exec(await readFile(new URL(`../supabase/${file}`, import.meta.url), 'utf8'));
    }
    const role = async (name: string) => {
      await db.exec('reset role');
      await db.query("select set_config('test.role', $1, false)", [name]);
      await db.exec(`set role ${name}`);
    };
    const edit = (id: string, student = 'first', phone: string | null = 'enc:v1:phone') =>
      db.query('select public.update_assigned_student_contact_ciphertext($1,$2,true,$3,true,$4) as saved',
        [id, student, phone, 'enc:v1:whatsapp']);
    for (const deniedRole of ['anon', 'authenticated', 'qtub_clock_kiosk']) {
      await role(deniedRole);
      await assert.rejects(edit(teacher), { code: '42501' });
    }
    await role('authenticated');
    await assert.rejects(db.exec("update public.students set guardian_phone = 'enc:v1:blocked' where id = 'first'"), { code: '42501' });
    await assert.rejects(db.exec("update public.students set photo = 'enc:v1:blocked' where id = 'first'"), { code: '42501' });
    await assert.rejects(db.exec("update public.students set guardian_whatsapp = 'enc:v1:blocked' where id = 'first'"), { code: '42501' });
    await assert.rejects(db.exec("insert into public.students (id, guardian_phone) values ('blocked', 'enc:v1:blocked')"), { code: '42501' });

    await role('service_role');
    assert.deepEqual((await edit(teacher)).rows, [{ saved: true }]);
    assert.deepEqual((await edit(teacher, 'second')).rows, [{ saved: false }]);
    assert.deepEqual((await edit(supervisor, 'third')).rows, [{ saved: false }]);
    await assert.rejects(edit(teacher, 'first', 'plaintext'), { code: '23514' });
    await db.exec('reset role');
    assert.deepEqual((await db.query(`
      select guardian_phone, photo, w.guardian_whatsapp from public.students
      join public.student_whatsapp_details w on w.student_id = students.id where students.id = 'first'
    `)).rows, [{ guardian_phone: 'enc:v1:phone', photo: 'enc:v1:photo', guardian_whatsapp: 'enc:v1:whatsapp' }]);
    await db.query("update public.students set created_by = $1 where id = 'first'", [other]);
    await role('service_role');
    assert.deepEqual((await edit(teacher)).rows, [{ saved: false }]);
    assert.deepEqual((await db.query(
      "select public.update_assigned_student_contact_ciphertext($1,'first',false,null,true,null) as saved", [other],
    )).rows, [{ saved: true }]);
    await db.exec('reset role');
    assert.deepEqual((await db.query("select guardian_phone from public.students where id = 'first'")).rows,
      [{ guardian_phone: 'enc:v1:phone' }]);
    assert.deepEqual((await db.query('select * from public.student_whatsapp_details')).rows, []);
  } finally {
    await db.close();
  }
});
