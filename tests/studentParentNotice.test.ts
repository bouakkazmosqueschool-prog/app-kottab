import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('staff publish only within their student scope and a parent token reads only its own notice', async () => {
  const db = new PGlite();
  const teacher = '00000000-0000-0000-0000-000000000001';
  const otherTeacher = '00000000-0000-0000-0000-000000000002';
  const director = '00000000-0000-0000-0000-000000000003';
  const supervisor = '00000000-0000-0000-0000-000000000004';
  const unknown = '00000000-0000-0000-0000-000000000005';
  const firstToken = '00000000-0000-0000-0000-000000000011';
  const secondToken = '00000000-0000-0000-0000-000000000012';
  const newToken = '00000000-0000-0000-0000-000000000013';
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role qtub_clock_kiosk;
      create schema auth;
      create function auth.role() returns text language sql stable as
        'select current_setting(''test.role'', true)';
      create function auth.uid() returns uuid language sql stable as
        'select nullif(current_setting(''test.uid'', true), '''')::uuid';
      create table public.teacher_profiles (id uuid primary key, role text);
      insert into public.teacher_profiles values
        ('${teacher}', 'teacher'), ('${otherTeacher}', 'teacher'),
        ('${director}', 'super_admin'), ('${supervisor}', 'supervisor');
      create table public.students (id text primary key, created_by uuid);
      insert into public.students values ('first', '${teacher}'), ('second', '${otherTeacher}');
      create table public.student_public_links (student_id text primary key, token uuid unique);
      insert into public.student_public_links values ('first', '${firstToken}'), ('second', '${secondToken}');
    `);
    const migration = await readFile(new URL('../supabase/add-student-parent-notice.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.exec(migration);

    const actingAs = async (role: 'authenticated' | 'anon' | 'qtub_clock_kiosk', id = '') => {
      await db.exec('reset role');
      await db.query("select set_config('test.role', $1, false), set_config('test.uid', $2, false)", [role, id]);
      await db.exec(`set role ${role}`);
    };
    const publish = (student: string, message: string | null, priority: string | null) =>
      db.query('select public.set_student_parent_notice($1, $2, $3)', [student, message, priority]);
    const parentRead = async (token: string) => (await db.query<{ notice: unknown }>(
      'select public.get_public_student_parent_notice($1) as notice', [token],
    )).rows[0].notice;
    const staffRead = async (student: string) => (await db.query<{ notice: unknown }>(
      'select public.get_student_parent_notice($1) as notice', [student],
    )).rows[0].notice;

    await actingAs('authenticated', teacher);
    assert.equal(await staffRead('first'), null);
    await publish('first', '  ملاحظة للوالدين  ', 'info');
    assert.deepEqual(await staffRead('first'), { message: 'ملاحظة للوالدين', priority: 'info' });
    await assert.rejects(publish('second', 'forbidden', 'warning'), { code: '42501' });
    await assert.rejects(publish('first', 'invalid', 'urgent'), { code: '22023' });
    await assert.rejects(publish('first', '  \n  ', 'info'), { code: '22023' });
    await assert.rejects(publish('first', 'x'.repeat(2001), 'info'), { code: '22023' });
    await assert.rejects(db.query('select * from public.student_parent_notices'), { code: '42501' });

    await actingAs('authenticated', director);
    await publish('second', 'Message distinct', 'warning');
    await actingAs('authenticated', supervisor);
    await publish('first', 'تنبيه للوالدين', 'error');
    await actingAs('authenticated', otherTeacher);
    assert.equal(await staffRead('first'), null);
    await assert.rejects(publish('first', null, null), { code: '42501' });
    await actingAs('authenticated', unknown);
    await assert.rejects(publish('first', 'forbidden', 'info'), { code: '42501' });

    await actingAs('anon');
    assert.deepEqual(await parentRead(firstToken), { message: 'تنبيه للوالدين', priority: 'error' });
    assert.deepEqual(await parentRead(secondToken), { message: 'Message distinct', priority: 'warning' });
    assert.equal(await parentRead(newToken), null);
    await assert.rejects(staffRead('first'), { code: '42501' });
    await assert.rejects(publish('first', 'forbidden', 'info'), { code: '42501' });
    await actingAs('qtub_clock_kiosk');
    await assert.rejects(parentRead(firstToken), { code: '42501' });
    await assert.rejects(publish('first', 'forbidden', 'info'), { code: '42501' });

    await db.exec('reset role');
    await db.query("update public.students set created_by = $1 where id = 'first'", [otherTeacher]);
    await db.query("update public.student_public_links set token = $1 where student_id = 'first'", [newToken]);
    await actingAs('authenticated', teacher);
    await assert.rejects(publish('first', 'forbidden', 'info'), { code: '42501' });
    await actingAs('authenticated', otherTeacher);
    assert.deepEqual(await staffRead('first'), { message: 'تنبيه للوالدين', priority: 'error' });
    await actingAs('anon');
    assert.equal(await parentRead(firstToken), null);
    assert.deepEqual(await parentRead(newToken), { message: 'تنبيه للوالدين', priority: 'error' });
    await actingAs('authenticated', otherTeacher);
    await publish('first', null, null);
    await actingAs('anon');
    assert.equal(await parentRead(newToken), null);
    assert.deepEqual(await parentRead(secondToken), { message: 'Message distinct', priority: 'warning' });
  } finally {
    await db.close();
  }
});
