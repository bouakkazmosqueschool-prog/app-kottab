import { useEffect, useState } from 'react';
import type { Goal, GoalUnit } from '../../types';
import { useGoalsStore } from '../../store/goalsStore';
import { useAuthStore } from '../../store/authStore';
import { achievementEntry, canConvertGoalUnit, computeGoal, convertGoalAmount } from '../../lib/goalCalculations';
import { formatAmountWithUnit, GOAL_TYPE_LABELS, GOAL_UNIT_LABELS, UNITS_FOR_TYPE } from '../../lib/constants';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Primitives';
import { FormField, NumberInput, Select, Textarea } from '../ui/Field';
import { GoalStatusBadge } from '../ui/Badge';

export function AchievementFormModal({
  goal,
  studentName,
  onClose,
}: {
  goal: Goal | null;
  studentName?: string;
  onClose: () => void;
}) {
  const updateGoal = useGoalsStore((s) => s.updateGoal);
  const session = useAuthStore((s) => s.session);
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<GoalUnit | null>(null);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!goal) return;
    const entry = achievementEntry(goal);
    setAmount(entry.amount);
    setUnit(entry.unit);
    setNotes(goal.notes ?? '');
  }, [goal]);

  if (!goal) return null;

  const selectedUnit = unit && canConvertGoalUnit(unit, goal.unit) ? unit : goal.unit;
  const availableUnits = UNITS_FOR_TYPE[goal.type].filter((option) => canConvertGoalUnit(option, goal.unit));
  const numeric = amount === '' ? null : convertGoalAmount(Number(amount), selectedUnit, goal.unit);
  const invalidAmount = amount !== '' && numeric === null;
  const preview = computeGoal({ targetAmount: goal.targetAmount, achievedAmount: numeric });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!goal || invalidAmount || saving) return;
    setSaving(true);
    try {
      const saved = await updateGoal(
        goal.id,
        {
          achievedAmount: numeric,
          achievedUnit: numeric === null ? null : selectedUnit,
          notes: notes.trim() || undefined,
          teacherName: session?.teacherName ?? goal.teacherName,
        },
        'تم تسجيل الإنجاز بنجاح',
      );
      if (saved) onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={!!goal}
      onClose={() => { if (!saving) onClose(); }}
      title="تسجيل الإنجاز"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            إلغاء
          </Button>
          <Button type="submit" form="achievement-form" disabled={invalidAmount || saving}>
            {saving ? 'جارٍ الحفظ…' : 'تسجيل الإنجاز'}
          </Button>
        </>
      }
    >
      <form id="achievement-form" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="bg-cream rounded-xl p-3.5">
          <p className="text-sm font-bold text-ink">{studentName}</p>
          <p className="text-xs text-ink-soft mt-0.5">
            {GOAL_TYPE_LABELS[goal.type]} — {goal.periodLabel}
          </p>
          <p className="text-xs text-ink-soft mt-1">المطلوب: {formatAmountWithUnit(goal.targetAmount, goal.unit)}</p>
        </div>

        <FormField label="وحدة الإنجاز" htmlFor="achievement-unit"
          hint={goal.unit === 'aya' ? 'عدد الآيات في الحزب يختلف بحسب المقطع.' : undefined}>
          <Select id="achievement-unit" value={selectedUnit} onChange={(event) => {
            const nextUnit = event.target.value as GoalUnit;
            if (amount !== '') {
              const converted = convertGoalAmount(Number(amount), selectedUnit, nextUnit);
              if (converted !== null) setAmount(String(converted));
            }
            setUnit(nextUnit);
          }}>
            {availableUnits.map((option) => <option key={option} value={option}>{GOAL_UNIT_LABELS[option]}</option>)}
          </Select>
        </FormField>

        <FormField label="الكمية المنجزة" htmlFor="achievement-amount"
          error={invalidAmount ? 'أدخل كمية صالحة.' : undefined}>
          <NumberInput id="achievement-amount" min={0} step="any" autoFocus placeholder="0"
            value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormField>

        {numeric !== null && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-ink-soft">المعاينة:</span>
            <GoalStatusBadge status={preview.status} />
            {selectedUnit !== goal.unit && (
              <span className="text-xs text-ink-soft">يعادل {formatAmountWithUnit(numeric, goal.unit)}</span>
            )}
            {preview.percentage !== null && <span className="text-sm font-bold text-ink tabular-nums">{preview.percentage}%</span>}
          </div>
        )}

        <FormField label="ملاحظات (اختياري)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ملاحظات حول أداء الطالب..." />
        </FormField>
      </form>
    </Modal>
  );
}
