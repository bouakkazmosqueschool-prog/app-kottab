import assert from 'node:assert/strict';
import test from 'node:test';
import { clockDay } from '../src/lib/teacherClock.ts';
import { clockMonthDays, summarizeClockMonth, type ClockRow } from '../src/lib/teacherClockMonthly.ts';

const empty: ClockRow = {
  teacher_id: 'first', name: 'أستاذ', arrived_at: null, break_started_at: null,
  break_ended_at: null, departed_at: null, worked_seconds: null,
};

test('selects Casablanca calendar months, including leap days and year boundaries', () => {
  assert.equal(clockDay(new Date('2026-11-30T23:30:00Z')), '2026-12-01');
  assert.equal(clockMonthDays('2026-12').at(-1), '2026-12-31');
  assert.equal(clockMonthDays('2027-01')[0], '2027-01-01');
  assert.equal(clockMonthDays('2028-02').at(-1), '2028-02-29');
  assert.equal(clockMonthDays('2026-02').at(-1), '2026-02-28');
  assert.deepEqual(clockMonthDays('2026-13'), []);
});

test('sums daily RPC durations exactly, counts incomplete punches, and omits empty details', () => {
  const arrived = { ...empty, arrived_at: '2026-12-01T08:00:00+01:00' };
  const teachers = summarizeClockMonth([
    { day: '2026-12-01', rows: [{ ...arrived, departed_at: '2026-12-01T16:00:41+01:00', worked_seconds: 28841 }] },
    { day: '2026-12-02', rows: [{
      ...arrived, arrived_at: '2026-12-02T08:00:00+01:00',
      break_started_at: '2026-12-02T12:00:00+01:00', break_ended_at: '2026-12-02T13:00:00+01:00',
      departed_at: '2026-12-02T16:00:22+01:00', worked_seconds: 25222,
    }] },
    { day: '2026-12-03', rows: [{ ...arrived, arrived_at: '2026-12-03T08:00:00+01:00' }] },
    { day: '2026-12-04', rows: [empty, { ...empty, teacher_id: 'second', name: 'أستاذ آخر' }] },
  ]);
  const first = teachers.find((teacher) => teacher.id === 'first');
  assert.deepEqual(first?.days.map(({ day }) => day), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.equal(first?.incomplete, 1);
  assert.equal(first?.seconds, 54063);
  assert.deepEqual(teachers.find((teacher) => teacher.id === 'second'), {
    id: 'second', name: 'أستاذ آخر', days: [], incomplete: 0, seconds: null,
  });
  assert.deepEqual(summarizeClockMonth([]), []);
});
