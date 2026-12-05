import assert from 'node:assert/strict';
import test from 'node:test';
import { canConvertGoalUnit, computeGoal, convertGoalAmount } from '../src/lib/goalCalculations.ts';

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
