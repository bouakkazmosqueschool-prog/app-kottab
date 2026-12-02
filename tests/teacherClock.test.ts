import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

test('isolates kiosk access, validates punches, limits PIN attempts, and restricts the report', async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  const kiosk = '00000000-0000-0000-0000-000000000001';
  const teacher = '00000000-0000-0000-0000-000000000002';
  const director = '00000000-0000-0000-0000-000000000003';
  const supervisor = '00000000-0000-0000-0000-000000000004';
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create role authenticator;
      create role supabase_auth_admin;
      create schema auth;
      create table auth.users (id uuid primary key, email text not null, role text not null);
      create function auth.uid() returns uuid language sql stable as
        'select current_setting(''test.uid'', true)::uuid';
      create function auth.role() returns text language sql stable as
        'select current_setting(''test.role'', true)';
      insert into auth.users values
        ('${kiosk}', 'attendance-kiosk@kottab.local', 'qtub_clock_kiosk'),
        ('${teacher}', 'teacher@kottab.local', 'authenticated'),
        ('${director}', 'abdelhaq.fadli@kottab.local', 'authenticated'),
        ('${supervisor}', 'ahmed.zemmouri@kottab.local', 'authenticated');
      create table public.teacher_profiles (id uuid primary key references auth.users, name text, role text);
      insert into public.teacher_profiles values
        ('${teacher}', 'Teacher', 'teacher'), ('${director}', 'Director', 'super_admin'),
        ('${supervisor}', 'Supervisor', 'supervisor');
      create table public.students (id uuid primary key);
      grant select on public.students to authenticated;
      create function public.existing_report() returns integer language sql as 'select 1';
      revoke execute on function public.existing_report() from public;
      grant execute on function public.existing_report() to authenticated;
    `);
    const migration = await readFile(new URL('../supabase/add-teacher-clock.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.exec(migration);
    await db.exec(await readFile(new URL('../supabase/teacher-clock-four-digit-pins.sql', import.meta.url), 'utf8'));
    const signIn = async (id: string, role: string) => {
      await db.exec('reset role');
      await db.query("select set_config('test.uid', $1, false), set_config('test.role', $2, false)", [id, role]);
      await db.exec(`set role ${role}`);
    };
    await signIn(director, 'service_role');
    await assert.rejects(db.query("select public.teacher_clock_set_pin('teacher@kottab.local', $1)", ['479286']), { code: '22023' });
    const pins = JSON.stringify([{ teacher_id: teacher, pin: '0792' }, { teacher_id: director, pin: '5864' }]);
    const seed = () => db.query('select public.teacher_clock_seed_pins($1::jsonb) as inserted', [pins]);
    await assert.rejects(db.query('select public.teacher_clock_seed_pins($1::jsonb)', [
      JSON.stringify([{ teacher_id: teacher, pin: '0792' }, { teacher_id: director, pin: '0792' }]),
    ]), { code: '22023' });
    assert.deepEqual((await seed()).rows, [{ inserted: 2 }]);
    await assert.rejects(seed(), { code: '23505' });
    await signIn(kiosk, 'qtub_clock_kiosk');
    assert.equal((await db.query('select * from public.teacher_clock_roster()')).rows.length, 2);
    await assert.rejects(db.query('select * from public.students'), { code: '42501' });
    await assert.rejects(db.query('select public.existing_report()'), { code: '42501' });
    await assert.rejects(db.query('select * from teacher_clock_private.pins'), { code: '42501' });
    await assert.rejects(db.query('select * from public.teacher_clock_report(current_date)'), { code: '42501' });
    await assert.rejects(seed(), { code: '42501' });
    const punch = async (id: string, action: string, pin = '0792') => (await db.query<{
      result: { error?: string; recorded_at?: string };
    }>('select public.teacher_clock_punch($1, $2, $3) as result', [id, pin, action])).rows[0].result;

    assert.equal((await punch(teacher, 'depart')).error, 'transition');
    assert.ok((await punch(teacher, 'arrive')).recorded_at);
    assert.equal((await punch(teacher, 'arrive')).error, 'transition');
    assert.equal((await punch(teacher, 'break_end')).error, 'transition');
    assert.ok((await punch(teacher, 'break_start')).recorded_at);
    assert.equal((await punch(teacher, 'depart')).error, 'transition');
    assert.ok((await punch(teacher, 'break_end')).recorded_at);
    assert.ok((await punch(teacher, 'depart')).recorded_at);
    assert.equal((await punch(teacher, 'depart')).error, 'transition');
    assert.ok((await punch(director, 'arrive', '5864')).recorded_at);
    assert.ok((await punch(director, 'depart', '5864')).recorded_at);
    for (let index = 0; index < 5; index++) assert.equal((await punch(teacher, 'arrive', '1001')).error, 'invalid');
    assert.equal((await punch(teacher, 'arrive')).error, 'limited');

    const report = "select * from public.teacher_clock_report((now() at time zone 'Africa/Casablanca')::date)";
    for (const manager of [director, supervisor]) {
      await signIn(manager, 'authenticated');
      const { rows } = await db.query<{ worked_seconds: number; departed_at: string }>(report);
      assert.equal(rows.length, 2);
      assert.ok(rows.every((row) => row.worked_seconds >= 0 && row.departed_at));
      await assert.rejects(db.query('delete from teacher_clock_private.days'), { code: '42501' });
    }
    await signIn(teacher, 'authenticated');
    assert.equal((await db.query('select public.existing_report()')).rows.length, 1);
    await assert.rejects(db.query(report), { code: '42501' });
    await assert.rejects(punch(teacher, 'arrive'), { code: '42501' });
    await signIn(kiosk, 'authenticated');
    await assert.rejects(db.query('select * from public.teacher_clock_roster()'), { code: '42501' });

    await db.exec(`
      reset role;
      insert into teacher_clock_private.days values
        ('${teacher}', '2026-12-01', '2026-12-01 08:00+01', '2026-12-01 12:00+01',
         '2026-12-01 13:00+01', '2026-12-01 17:00+01'),
        ('${director}', '2026-12-01', '2026-12-01 08:00+01', '2026-12-01 12:00+01', null, null);
    `);
    await signIn(supervisor, 'authenticated');
    const history = await db.query<{ teacher_id: string; worked_seconds: number | null }>(
      "select teacher_id, worked_seconds from public.teacher_clock_report('2026-12-01') order by teacher_id",
    );
    assert.deepEqual(history.rows, [
      { teacher_id: teacher, worked_seconds: 8 * 3600 },
      { teacher_id: director, worked_seconds: null },
    ]);
  } finally {
    await db.close();
  }
});
