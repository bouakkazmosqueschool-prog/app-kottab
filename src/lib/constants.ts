import type { GoalType, GoalUnit, Halqa, PeriodType } from '../types';

export const GOAL_TYPE_LABELS: Record<GoalType, string> = {
  hifz: 'حفظ',
  murajaa: 'مراجعة',
  alwah: 'الألواح',
  ijaza: 'إجازة',
  tajwid: 'تصحيح التلاوة',
};

export const GOAL_TYPE_DESCRIPTIONS: Record<GoalType, string> = {
  hifz: 'حفظ آيات جديدة من القرآن الكريم',
  murajaa: 'مراجعة وتثبيت المحفوظ سابقاً',
  alwah: 'كتابة وتصحيح الألواح',
  ijaza: 'متابعة الإجازة والسند',
  tajwid: 'تصحيح التلاوة وأحكام التجويد',
};

/** كل حلقة تقابل تماماً نوع عمل واحد */
export const HALQA_LABELS: Record<Halqa, string> = {
  hifz: 'حلقة الحفظ',
  murajaa: 'حلقة المراجعة',
  alwah: 'حلقة تصحيح الألواح',
  ijaza: 'حلقة الإجازة',
  tajwid: 'حلقة تصحيح التلاوة',
};

export const GOAL_UNIT_LABELS: Record<GoalUnit, string> = {
  aya: 'آية',
  thumn: 'ثمن',
  rub: 'ربع',
  nisf: 'نصف',
  hizb: 'حزب',
};

const GOAL_UNIT_PLURALS: Record<GoalUnit, string> = {
  aya: 'آيات',
  thumn: 'أثمان',
  rub: 'أرباع',
  nisf: 'أنصاف',
  hizb: 'أحزاب',
};

const arabicPlural = new Intl.PluralRules('ar');

export function formatAchievementEntry({ amount, unit }: { amount: string; unit: GoalUnit }): string {
  const label = arabicPlural.select(Number(amount)) === 'few' ? GOAL_UNIT_PLURALS[unit] : GOAL_UNIT_LABELS[unit];
  return `${amount} ${label}`;
}

/** نفس الوحدات متاحة لكل أنواع الأهداف الثلاثة (حفظ / مراجعة / ألواح) */
const ALL_UNITS: GoalUnit[] = ['aya', 'thumn', 'rub', 'nisf', 'hizb'];
export const UNITS_FOR_TYPE: Record<GoalType, GoalUnit[]> = {
  hifz: ALL_UNITS,
  murajaa: ALL_UNITS,
  alwah: ALL_UNITS,
  ijaza: ALL_UNITS,
  tajwid: ALL_UNITS,
};

export const DEFAULT_UNIT_FOR_TYPE: Record<GoalType, GoalUnit> = {
  hifz: 'hizb',
  murajaa: 'hizb',
  alwah: 'rub',
  ijaza: 'hizb',
  tajwid: 'aya',
};

export const STUDENT_LEVELS = ['المستوى الأول', 'المستوى الثاني', 'المستوى الثالث'];

export const PERIOD_TYPE_LABELS: Record<PeriodType, string> = {
  week: 'أسبوع',
  month: 'شهر',
  custom: 'فترة مخصصة',
};

export function formatAmount(amount: number): string {
  // نعرض الأرقام العشرية بأقل عدد ممكن من الخانات (1 وليس 1.00 / 1.5 وليس 1.50)
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(/\.?0+$/, '');
}

export function formatAmountWithUnit(amount: number, unit: GoalUnit): string {
  const formatted = Number.isInteger(amount) ? String(amount) : amount.toFixed(8).replace(/\.?0+$/, '');
  return `${formatted} ${GOAL_UNIT_LABELS[unit]}`;
}

/** مبلغ الأداء بالدرهم المغربي */
export function formatMoney(amount: number): string {
  return `${formatAmount(amount)} درهم`;
}
