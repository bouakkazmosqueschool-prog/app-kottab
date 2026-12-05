import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { achievementEntry, canConvertGoalUnit, computeGoal, convertGoalAmount } from '../src/lib/goalCalculations.ts';
import { formatAchievementEntry } from '../src/lib/constants.ts';

test('compares an achievement in a different subdivision with its goal', () => {
  for (const [quarters, status, percentage] of [
    [3, 'incomplete', 75],
    [4, 'completed', 100],
    [5, 'completed_plus', 125],
  ] as const) {
    const achievedAmount = convertGoalAmount(quarters, 'rub', 'hizb');
    assert.deepEqual(computeGoal({ targetAmount: 1, achievedAmount }), { status, percentage });
  }
  assert.equal(convertGoalAmount(1, 'thumn', 'hizb'), 0.125);
  assert.equal(convertGoalAmount(1, 'nisf', 'thumn'), 4);
  assert.equal(convertGoalAmount(0.25, 'thumn', 'hizb'), 0.03125);
  assert.equal(convertGoalAmount(0.03125, 'hizb', 'thumn'), 0.25);
});

test('retains verse counts and rejects conversions that need a verse range', () => {
  assert.equal(convertGoalAmount(12, 'aya', 'aya'), 12);
  assert.equal(canConvertGoalUnit('aya', 'thumn'), false);
  assert.equal(convertGoalAmount(12, 'aya', 'hizb'), null);
  assert.equal(convertGoalAmount(1, 'hizb', 'aya'), null);
  assert.equal(convertGoalAmount(0, 'hizb', 'rub'), 0);
  assert.equal(convertGoalAmount(-1, 'rub', 'thumn'), null);
  assert.equal(convertGoalAmount(Infinity, 'rub', 'thumn'), null);
  assert.equal(computeGoal({ targetAmount: 1, achievedAmount: null }).status, 'pending');
});

test('reopens the selected unit without changing the normalized amount or status', () => {
  const achievedAmount = convertGoalAmount(3, 'rub', 'hizb');
  const saved = { unit: 'hizb', achievedUnit: 'rub', achievedAmount, targetAmount: 1 } as const;
  const entry = achievementEntry(saved);
  assert.deepEqual(entry, { amount: '3', unit: 'rub' });
  assert.equal(formatAchievementEntry(entry), '3 أرباع');
  assert.equal(formatAchievementEntry(achievementEntry({ unit: 'aya', achievedAmount: 8 })), '8 آيات');
  assert.equal(formatAchievementEntry(achievementEntry({ unit: 'hizb', achievedAmount: 0.75 })), '0.75 حزب');
  assert.equal(convertGoalAmount(Number(entry.amount), entry.unit, saved.unit), achievedAmount);
  assert.deepEqual(computeGoal(saved), { status: 'incomplete', percentage: 75 });
  assert.deepEqual(achievementEntry({ unit: 'hizb', achievedAmount: 0.75 }), { amount: '0.75', unit: 'hizb' });
  assert.deepEqual(achievementEntry({ ...saved, achievedAmount: null }), { amount: '', unit: 'hizb' });
  assert.deepEqual(achievementEntry({ ...saved, achievedUnit: 'aya' }), { amount: '0.75', unit: 'hizb' });
  assert.deepEqual(achievementEntry({ ...saved, achievedAmount: 0 }), { amount: '0', unit: 'rub' });
});

test('adds the optional unit without rewriting existing goals', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table public.goals (id text primary key, unit text, achieved_amount double precision);
      insert into public.goals values ('old', 'hizb', 0.75), ('empty', 'hizb', null);
    `);
    const sql = await readFile(new URL('../supabase/add-goal-achievement-unit.sql', import.meta.url), 'utf8');
    await db.exec(sql);
    await db.exec(sql);
    assert.deepEqual((await db.query("select achieved_amount, achieved_unit from public.goals where id = 'old'")).rows,
      [{ achieved_amount: 0.75, achieved_unit: null }]);
    await db.query("update public.goals set achieved_amount = 0.75, achieved_unit = 'rub' where id = 'empty'");
    const { rows } = await db.query<{ unit: 'hizb'; achieved_amount: number; achieved_unit: 'rub' }>(
      "select unit, achieved_amount, achieved_unit from public.goals where id = 'empty'",
    );
    assert.deepEqual(achievementEntry({
      unit: rows[0].unit, achievedAmount: rows[0].achieved_amount, achievedUnit: rows[0].achieved_unit,
    }), { unit: 'rub', amount: '3' });
    await assert.rejects(db.exec("update public.goals set achieved_unit = 'invalid'"), { code: '23514' });
  } finally {
    await db.close();
  }
});
