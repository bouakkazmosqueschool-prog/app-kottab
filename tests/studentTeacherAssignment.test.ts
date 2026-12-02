import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { canAssignStudentTeacher, canRecordPayments, canSeeAcademics } from '../src/data/teachers.ts';

test('Zemmouri can assign teachers with the financial supervisor interface', () => {
  const zemmouri = 'محمد الزموري';
  assert.equal(canAssignStudentTeacher(zemmouri), true);
  assert.equal(canRecordPayments(zemmouri), true);
  assert.equal(canSeeAcademics(zemmouri), false);
  assert.equal(canAssignStudentTeacher('عبد الحق فضلي'), true);
  assert.equal(canAssignStudentTeacher('أحمد بحلا'), false);
  assert.equal(canAssignStudentTeacher(), false);
});

test('PostgreSQL restricts assignment independently of the student update policies', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create role qtub_clock_kiosk;
      create publication supabase_realtime;
      create schema auth;
      create schema vault;
      create table vault.decrypted_secrets (name text, decrypted_secret text);
      insert into vault.decrypted_secrets values ('pii_key', 'test-key');
      create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as
        'select current_setting(''request.jwt.claim.sub'', true)::uuid';
      create function auth.role() returns text language sql stable as
        'select current_setting(''request.jwt.claim.role'', true)';
      grant usage on schema auth to authenticated, anon;
    `);
    const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
    const migration = await readFile(new URL('../supabase/add-student-teacher-assignment.sql', import.meta.url), 'utf8');
    await db.exec(schema);
    await db.exec(migration);
    await db.exec(migration);
    const [zemmouri, supervisor, teacher, otherTeacher, admin] = Array.from(
      { length: 5 }, (_, index) => `00000000-0000-0000-0000-00000000000${index + 1}`,
    );
    await db.exec(`
      insert into auth.users values
        ('${zemmouri}', 'ahmed.zemmouri@kottab.local'), ('${supervisor}', 'other@kottab.local'),
        ('${teacher}', 'teacher@kottab.local'), ('${otherTeacher}', 'second@kottab.local'),
        ('${admin}', 'admin@kottab.local');
      insert into public.teacher_profiles (id, name, role) values
        ('${zemmouri}', 'Zemmouri', 'supervisor'), ('${supervisor}', 'Supervisor', 'supervisor'),
        ('${teacher}', 'Teacher', 'teacher'), ('${otherTeacher}', 'Second teacher', 'teacher'),
        ('${admin}', 'Admin', 'super_admin');
      grant select, insert, update, delete on public.students to authenticated, anon;
      grant usage on all sequences in schema public to authenticated, anon;
      set request.jwt.claim.role = 'authenticated';
      set role authenticated;
    `);
    const signIn = (id: string) => db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    const assign = (id: string | null) => db.query(
      "update public.students set created_by = $1 where id = 'student' returning created_by", [id],
    );
    const insert = (id: string, owner: string | null) => db.query(
      "insert into public.students (id, full_name, level, join_date, created_by) values ($1, 'Student', 'A', current_date, $2)",
      [id, owner],
    );

    await signIn(supervisor);
    await insert('student', null);
    await assert.rejects(assign(teacher), { code: '42501' });
    await assert.rejects(insert('preassigned', teacher), { code: '42501' });
    assert.equal((await db.exec("update public.students set notes = 'Updated' where id = 'student'"))[0].affectedRows, 1);

    await signIn(zemmouri);
    await insert('zemmouri-unassigned', null);
    await insert('zemmouri-assigned', teacher);
    await assert.rejects(insert('invalid-supervisor-target', supervisor), { code: '23514' });
    assert.deepEqual((await db.query(
      "with removed as (delete from public.students where id like 'zemmouri-%' returning id, created_by) select * from removed order by id",
    )).rows, [{ id: 'zemmouri-assigned', created_by: teacher }, { id: 'zemmouri-unassigned', created_by: null }]);
    assert.deepEqual((await assign(teacher)).rows, [{ created_by: teacher }]);
    assert.deepEqual((await assign(otherTeacher)).rows, [{ created_by: otherTeacher }]);
    await assert.rejects(assign(supervisor), { code: '23514' });
    await assert.rejects(assign(null), { code: '23514' });

    await signIn(otherTeacher);
    await insert('own-student', otherTeacher);
    await assert.rejects(insert('teacher-assigned-to-other', teacher), { code: '42501' });
    await assert.rejects(insert('teacher-unassigned', null), { code: '42501' });
    await assert.rejects(assign(teacher), { code: '42501' });
    assert.deepEqual((await assign(otherTeacher)).rows, [{ created_by: otherTeacher }]);

    await signIn(admin);
    await insert('admin-unassigned', null);
    await insert('admin-assigned', otherTeacher);
    assert.deepEqual((await db.query(
      "with removed as (delete from public.students where id like 'admin-%' returning id, created_by) select * from removed order by id",
    )).rows, [{ id: 'admin-assigned', created_by: otherTeacher }, { id: 'admin-unassigned', created_by: null }]);
    assert.deepEqual((await assign(teacher)).rows, [{ created_by: teacher }]);

    await db.exec("update public.students set guardian_phone = 'enc:v1:old-phone', photo = 'enc:v1:old-photo' where id = 'student'");
    await db.exec('reset role');
    const contacts = await readFile(new URL('../supabase/add-student-whatsapp.sql', import.meta.url), 'utf8');
    const original = await db.query('select to_jsonb(s) as record from public.students s order by id');
    await db.exec(contacts);
    await db.exec(contacts);
    const after = await db.query("select to_jsonb(s) - 'guardian_whatsapp' as record from public.students s order by id");
    assert.deepEqual(after.rows, original.rows);
    await db.exec('set role authenticated');
    const key = () => db.query('select public.get_pii_key() as key');
    const readWhatsApp = () => db.query('select guardian_whatsapp from public.student_whatsapp_details');
    assert.deepEqual((await key()).rows, [{ key: 'test-key' }]);
    await signIn(zemmouri);
    assert.deepEqual((await key()).rows, [{ key: 'test-key' }]);
    await assert.rejects(db.exec("update public.students set guardian_whatsapp = '0612345678' where id = 'student'"),
      { code: '23514' });
    await db.exec(`
      update public.students set guardian_whatsapp = 'enc:v1:whatsapp',
        guardian_phone = 'enc:v1:new-phone', photo = 'enc:v1:new-photo' where id = 'student'
    `);
    assert.deepEqual((await readWhatsApp()).rows, [{ guardian_whatsapp: 'enc:v1:whatsapp' }]);
    assert.deepEqual((await db.query("select guardian_whatsapp from public.students where id = 'student'")).rows,
      [{ guardian_whatsapp: null }]);
    for (const account of [supervisor, teacher]) {
      await signIn(account);
      assert.deepEqual((await key()).rows, [{ key: null }]);
      assert.deepEqual((await readWhatsApp()).rows, []);
      await assert.rejects(db.exec("update public.students set guardian_whatsapp = '' where id = 'student'"),
        { code: '42501' });
      await assert.rejects(db.exec("update public.students set guardian_phone = null where id = 'student'"),
        { code: '42501' });
    }
    await assert.rejects(db.exec("update public.students set photo = null where id = 'student'"), { code: '42501' });
    await assert.rejects(db.query(
      "insert into public.students (id, full_name, level, join_date, created_by, guardian_phone) values ('forbidden', 'Student', 'A', current_date, $1, 'enc:v1:phone')",
      [teacher],
    ), { code: '42501' });

    await db.exec('reset role');
    const assignedContacts = await readFile(new URL('../supabase/add-assigned-student-contacts.sql', import.meta.url), 'utf8');
    await db.exec(assignedContacts);
    const getAssigned = (id: string) => db.query(
      "select * from public.get_assigned_student_contact_ciphertext($1, 'student')", [id],
    );
    const asRole = (role: 'authenticated' | 'service_role') => db.exec(`reset role; set request.jwt.claim.role = '${role}'; set role ${role}`);
    await asRole('authenticated');
    await assert.rejects(getAssigned(teacher), { code: '42501' });
    await asRole('service_role');
    assert.deepEqual((await getAssigned(teacher)).rows, [{
      phone: 'enc:v1:new-phone', whatsapp: 'enc:v1:whatsapp', photo: 'enc:v1:new-photo', encryption_key: 'test-key',
    }]);
    for (const nonOwner of [otherTeacher, supervisor, zemmouri, admin]) {
      assert.deepEqual((await getAssigned(nonOwner)).rows, []);
    }
    await asRole('authenticated');
    await signIn(admin);
    await assign(otherTeacher);
    await asRole('service_role');
    assert.deepEqual((await getAssigned(teacher)).rows, []);
    assert.equal((await getAssigned(otherTeacher)).rows.length, 1);
    await asRole('authenticated');
    await signIn(admin);
    await assign(null);
    await asRole('service_role');
    assert.deepEqual((await getAssigned(otherTeacher)).rows, []);
    await asRole('authenticated');
    await signIn(admin);
    await db.exec("update public.students set guardian_whatsapp = '' where id = 'student'");
    assert.deepEqual((await readWhatsApp()).rows, []);
    await db.exec("set role anon; set request.jwt.claim.role = 'anon'");
    await assert.rejects(getAssigned(teacher), { code: '42501' });
    await assert.rejects(readWhatsApp(), { code: '42501' });
    assert.deepEqual((await assign(otherTeacher)).rows, []);
  } finally {
    await db.close();
  }
});
