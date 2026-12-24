import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

test('face-only kiosk, consent, identity continuity, revocation and shared clock history', async () => {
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
    const face = await readFile(new URL('../supabase/teacher-clock-face.sql', import.meta.url), 'utf8');
    await db.exec(face);
    await db.exec(face);
    const revoke = () => db.query('select public.teacher_clock_revoke_face($1) as removed',[teacher]);
    const call = async (req: object) => (await db.query<{ result: {
      token?: string; actions?: string[]; name?: string; saved?: boolean; removed?: boolean; error?: string; recorded_at?: string; direction?: string; eyes?:boolean;
    } }>('select public.teacher_clock_face($1) as result', [JSON.stringify(req)])).rows[0].result;
    await signIn(supervisor, 'authenticated');
    await assert.rejects(call({ op: 'start' }), { code: '42501' });
    await signIn(kiosk, 'qtub_clock_kiosk');
    await assert.rejects(db.query('select * from teacher_clock_private.faces'), { code: '42501' });
    await assert.rejects(db.query("select public.teacher_clock_punch($1,'1234','arrive')",[teacher]), { code: '42883' });
    await assert.rejects(db.query("select public.teacher_clock_manager('unauthorized')"), { code: '42883' });
    assert.equal((await db.query('select * from public.teacher_clock_roster()')).rows.length, 2);
    const enroll = { op:'enroll', teacher, consent:true };
    assert.equal((await call({...enroll, consent:false})).error,'consent');
    await assert.rejects(revoke(), {code:'42501'});
    assert.equal((await call({...enroll, teacher:supervisor})).error,'invalid');
    const vector = (x = 0) => [1,x,...Array(126).fill(0)];
    const passive = (token?: string,x=0) => ({op:'scan',token,first:vector(x),motion:vector(x+0.025),
      sample:vector(x+0.002),angles:[0,0,0],residuals:[5,6],scores:[0.93,0.99,0.98]});
    async function scan(request: object = { op:'start' }, x=0) {
      return call(passive((await call(request)).token,x));
    }
    const fresh = async () => passive((await call(enroll)).token);
    assert.equal((await call({...await fresh(),scores:[0.05,0.1,0.04]})).error,'spoof');
    assert.equal((await call({...await fresh(),scores:[1,null,1]})).error,'invalid');
    assert.equal((await call({...await fresh(),scores:undefined})).error,'invalid');
    assert.equal((await call({...await fresh(),motion:vector(),sample:vector()})).error,'stalled');
    assert.equal((await call({...await fresh(),scores:[-0.01,1,1]})).error,'invalid');
    assert.equal((await call({...await fresh(),scores:[0.01,0.99,0.02]})).error,'spoof');
    assert.equal((await call({...await fresh(),scores:[0.2,0.2,0.2]})).error,'spoof');
    const flat = await call({...await fresh(),residuals:[0.7,0.4]});
    assert.ok(flat.direction && !flat.saved);
    const retry = await call({...await fresh(),recaptured:true});
    assert.ok(retry.direction && !retry.saved && !retry.name);
    const doubtful = async (scores=[0.68,0.65,0.8]) => {
      const proof = {...await fresh(),scores};
      const reply = await call(proof);
      assert.ok(reply.direction==='left' || reply.direction==='right');
      assert.equal(reply.saved,undefined);
      assert.equal((await call(proof)).error,'expired');
      const sign = reply.direction==='right'?1:-1;
      return {...proof,token:reply.token, first:proof.sample, motion:vector(0.12),sample:vector(0.003),angles:[0,0.21*sign,0]};
    };
    const wrong = await doubtful();
    assert.equal((await call({...wrong,angles:[0,-wrong.angles[1],0]})).error,'uncertain');
    assert.equal((await call({...await doubtful(),first:vector(0.03)})).error,'uncertain');
    assert.equal((await call({...await doubtful(),scores:[0.8,0.92,0.05]})).error,'spoof');
    assert.equal((await call({...await doubtful([0.03,0.98,0.97]),scores:[0.97,0.04,0.91]})).saved,true);
    await signIn(director,'authenticated');
    await revoke();
    await signIn(kiosk,'qtub_clock_kiosk');
    const racing = await call(enroll);
    assert.ok((await scan(enroll)).saved);
    assert.equal((await call({op:'scan',token:racing.token})).error,'expired');
    assert.equal((await call(enroll)).error,'registered');
    assert.equal((await call({...enroll,manager:'obsolete'})).error,'registered');
    const stale = await scan();
    await signIn(supervisor,'authenticated');
    await assert.rejects(revoke(), {code:'42501'});
    await signIn(teacher,'authenticated');
    await assert.rejects(revoke(), {code:'42501'});
    await signIn(director,'authenticated');
    assert.deepEqual((await revoke()).rows,[{removed:true}]);
    await signIn(kiosk,'qtub_clock_kiosk');
    assert.ok((await scan(enroll,0.02)).saved);
    assert.equal((await call({op:'punch',live:0.97, token:stale.token, action:'arrive',sample:vector()})).error,'expired');
    const expired = await scan();
    await db.exec('reset role');
    await db.query("update teacher_clock_private.face_sessions set issued=now()-interval '21 seconds' where token=$1",[expired.token]);
    await signIn(kiosk,'qtub_clock_kiosk');
    assert.equal((await call({op:'punch',live:0.97, token:expired.token, action:'arrive',sample:vector()})).error,'expired');
    assert.equal((await scan({...enroll, teacher:director})).error,'uncertain');
    assert.ok((await scan({...enroll, teacher:director},0.7)).saved);
    assert.equal((await scan(undefined,0.36)).error,'uncertain');
    assert.equal((await scan(undefined,-0.6)).error,'uncertain');
    const identified = await scan();
    assert.equal(identified.name,'Teacher');
    assert.deepEqual(Object.keys(identified).sort(),['actions','name','token']);
    const punch = (token?: string, action='arrive', x=0) => call({op:'punch',live:0.97, token, action, sample:vector(x),teacher:director});
    assert.equal((await call({op:'punch',token:(await scan()).token,action:'arrive',sample:vector(),live:0.02})).error,'spoof');
    assert.equal((await punch(identified.token,'arrive',0.7)).error,'uncertain');
    assert.equal((await punch(identified.token)).error,'expired');
    assert.equal((await punch((await call({op:'start'})).token)).error,'expired');
    // Start a new test minute after the malformed requests and replay cases.
    await db.exec("reset role; update teacher_clock_private.attempts set window_start=now()-interval '61 seconds' where bucket='face'");
    await signIn(kiosk,'qtub_clock_kiosk');
    // Neither weak scores nor motion consistent with a sliding photo may reveal a name
    // or issue an interactive challenge on the attendance route.
    const start=async()=>passive((await call({op:'start'})).token);
    for(const extra of [
      {recaptured:true,scores:[0.01,0.02,0.01]},
      {residuals:[0.7,0.4]},
      {scores:[0.8,0.6,0.8]},
      {motion:vector(0.002)},
    ]) {
      const req={...await start(),...extra};
      assert.deepEqual(await call(req),{error:'presence'});
      assert.equal((await call(req)).error,'expired');
    }
    const automatic=await call({...await start(),recaptured:true});
    assert.equal(automatic.name,'Teacher');
    assert.equal(automatic.direction,undefined);
    const natural=async()=>({...passive((await call({op:'start'})).token),
      scores:[0.01,0.02,0.01],noseChange:4,eyes:[0.25,0.26,0.15,0.15,0.24,0.26],
      eyeChanges:[30,32,8,9],eyeAngles:[0,0],closedSample:vector(0.025)});
    assert.equal((await call({...await natural(),eyes:undefined,scores:[1,1,1]})).error,'spoof');
    assert.equal((await call({...await natural(),angles:[0,0.21,0]})).error,'uncertain');
    assert.equal((await call({...await natural(),eyes:[0.25,0.24,0.25,0.24,0.25,0.24]})).error,'eyes');
    assert.equal((await call({...await natural(),eyeAngles:[0,0.14]})).error,'eyes');
    assert.equal((await call({...await natural(),eyeChanges:[2,1,1,1]})).error,'eyes');
    assert.equal((await call({...await natural(),eyeChanges:[20,28,20,28]})).error,'eyes');
    assert.equal((await call({...await natural(),closedSample:vector(0.7)})).error,'eyes');
    const active=async()=> {
      const proof=await natural();
      const result=await call(proof);
      assert.equal(result.name,'Teacher');
      return {op:'punch',token:result.token,action:'arrive',sample:vector(),verified:proof.sample,live:0.01};
    };
    assert.equal((await call({...await active(),verified:vector(0.03)})).error,'lost');
    assert.equal((await call({...await active(),sample:vector(0.7)})).error,'lost');
    assert.equal((await call({...await active(),sample:vector(0.002)})).error,'lost');
    assert.equal((await call({...await natural(),noseChange:15})).error,'eyes');
    assert.equal((await call({...await natural(),eyeChanges:[25,2,4,1]})).error,'eyes');
    assert.equal((await call({...await natural(),eyeChanges:[25,25,24,24]})).error,'eyes');
    assert.equal((await call({...await natural(),motion:vector(0.4)})).error,'eyes');
    assert.equal((await call({...await natural(),closedSample:vector(0.7),motion:vector(0.7)})).error,'eyes');
    await db.exec("reset role; update teacher_clock_private.attempts set window_start=now()-interval '61 seconds' where bucket='face'");
    await signIn(kiosk,'qtub_clock_kiosk');
    for (const action of ['arrive','break_start','break_end','depart']) {
      const { token, actions } = await scan();
      assert.deepEqual(actions,action==='break_start' ? ['break_start','depart'] : [action]);
      if(action==='arrive') {
        const req=await active();
        assert.ok((await call(req)).recorded_at);
        assert.equal((await call(req)).error,'expired');
        assert.equal((await punch(token,action)).error,'transition');
      } else if(action==='break_start') {
        const proof=await natural();
        const match=await call(proof);
        assert.equal(match.name,'Teacher');
        assert.equal(match.direction,undefined);
        assert.ok((await call({op:'punch',token:match.token,verified:proof.sample,live:0.02,sample:vector(0.05),action})).recorded_at);
        assert.equal((await punch(token,action)).error,'transition');
      } else assert.ok((await punch(token,action)).recorded_at);
      assert.equal((await punch(token,action)).error,'expired');
      assert.equal((await punch((await scan()).token,action)).error,'transition');
    }
    const pending = await scan();
    assert.deepEqual(pending.actions,[]);
    assert.equal((await call({...enroll,op:'remove',manager:'bad'})).error,'invalid');
    assert.equal((await call({...enroll,op:'remove'})).error,'invalid');
    await signIn(director,'authenticated');
    assert.deepEqual((await revoke()).rows,[{removed:true}]);
    await signIn(kiosk,'qtub_clock_kiosk');
    assert.equal((await punch(pending.token)).error,'expired');
    assert.equal((await scan()).error,'uncertain');
    await signIn(supervisor,'authenticated');
    const report = await db.query<{teacher_id:string; departed_at:string}>(
      "select * from public.teacher_clock_report((now() at time zone 'Africa/Casablanca')::date)");
    assert.ok(report.rows.find(row => row.teacher_id===teacher)?.departed_at);
  } finally { await db.close(); }
});
