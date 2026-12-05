import type { Goal, GoalStatus, GoalUnit } from '../types';

const EIGHTHS_PER_UNIT = { thumn: 1, rub: 2, nisf: 4, hizb: 8 } as const;

export function canConvertGoalUnit(from: GoalUnit, to: GoalUnit): boolean {
  return (from === 'aya') === (to === 'aya');
}

export function convertGoalAmount(amount: number, from: GoalUnit, to: GoalUnit): number | null {
  if (!Number.isFinite(amount) || amount < 0) return null;
  if (from === to) return amount;
  if (from === 'aya' || to === 'aya') return null;
  const converted = amount * (EIGHTHS_PER_UNIT[from] / EIGHTHS_PER_UNIT[to]);
  return Number.isFinite(converted) ? converted : null;
}

export function achievementEntry({ unit, achievedUnit, achievedAmount }: Pick<Goal, 'unit' | 'achievedUnit' | 'achievedAmount'>) {
  if (achievedAmount === null) return { unit, amount: '' };
  if (achievedUnit) {
    const converted = convertGoalAmount(achievedAmount, unit, achievedUnit);
    if (converted !== null) return { unit: achievedUnit, amount: String(converted) };
  }
  return { unit, amount: String(achievedAmount) };
}

/**
 * يحسب حالة الإنجاز تلقائياً بمقارنة المطلوب بالمنجز.
 * - achievedAmount === null      → لم يُسجَّل بعد (الفترة مازالت جارية)
 * - achieved < target            → غير تام
 * - achieved === target          → تم
 * - achieved > target            → تم بزيادة
 */
export function computeStatus(targetAmount: number, achievedAmount: number | null): GoalStatus {
  if (achievedAmount === null) return 'pending';
  if (achievedAmount < targetAmount) return 'incomplete';
  if (achievedAmount === targetAmount) return 'completed';
  return 'completed_plus';
}

/** نسبة الإنجاز المئوية (منجز/مطلوب × 100)، منزلة عشرية واحدة. null إن لم يُسجَّل بعد */
export function computePercentage(targetAmount: number, achievedAmount: number | null): number | null {
  if (achievedAmount === null) return null;
  if (targetAmount <= 0) return achievedAmount > 0 ? 100 : 0;
  return Math.round((achievedAmount / targetAmount) * 1000) / 10;
}

export interface GoalComputed {
  status: GoalStatus;
  percentage: number | null;
}

export function computeGoal(goal: Pick<Goal, 'targetAmount' | 'achievedAmount'>): GoalComputed {
  const status = computeStatus(goal.targetAmount, goal.achievedAmount);
  const percentage = computePercentage(goal.targetAmount, goal.achievedAmount);
  return { status, percentage };
}

export const STATUS_LABELS: Record<GoalStatus, string> = {
  pending: 'قيد الإنجاز',
  incomplete: 'غير تام',
  completed: 'تم',
  completed_plus: 'تم بزيادة',
};

/** إحصائيات مجمّعة على مجموعة أهداف */
export interface GoalStats {
  total: number;
  pending: number;
  incomplete: number;
  completed: number;
  completedPlus: number;
  /** معدل الإنجاز العام: متوسط النسب المئوية للأهداف المسجَّلة فقط */
  averagePercentage: number | null;
}

export function computeGoalStats(goals: Pick<Goal, 'targetAmount' | 'achievedAmount'>[]): GoalStats {
  const stats: GoalStats = {
    total: goals.length,
    pending: 0,
    incomplete: 0,
    completed: 0,
    completedPlus: 0,
    averagePercentage: null,
  };
  let sumPct = 0;
  let countRecorded = 0;
  for (const g of goals) {
    const { status, percentage } = computeGoal(g);
    switch (status) {
      case 'pending':
        stats.pending++;
        break;
      case 'incomplete':
        stats.incomplete++;
        break;
      case 'completed':
        stats.completed++;
        break;
      case 'completed_plus':
        stats.completedPlus++;
        break;
    }
    if (percentage !== null) {
      sumPct += percentage;
      countRecorded++;
    }
  }
  stats.averagePercentage = countRecorded > 0 ? Math.round((sumPct / countRecorded) * 10) / 10 : null;
  return stats;
}
