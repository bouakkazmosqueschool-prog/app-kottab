import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2, Pencil } from 'lucide-react';
import { useStudentsStore } from '../store/studentsStore';
import { useGoalsStore } from '../store/goalsStore';
import { useAuthStore } from '../store/authStore';
import type { Goal, PeriodType } from '../types';
import { achievementEntry, computeGoal } from '../lib/goalCalculations';
import { formatAchievementEntry, formatAmountWithUnit, GOAL_TYPE_LABELS, HALQA_LABELS, PERIOD_TYPE_LABELS } from '../lib/constants';
import { SectionHeader, Card, Chip, Button, IconButton } from '../components/ui/Primitives';
import { MultiSelect } from '../components/ui/MultiSelect';
import { useStudentScope } from '../hooks/useStudentScope';
import { monthBucketKey, formatMonthPeriod } from '../lib/dates';
import { GoalStatusBadge, GoalTypeBadge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmDialog } from '../components/ui/Modal';
import { GoalFormModal } from '../components/goals/GoalFormModal';

interface GoalGroup {
  key: string;
  studentId: string;
  studentName: string;
  periodLabel: string;
  periodType: PeriodType;
  startDate: string;
  goals: Goal[];
}

export default function GoalsPage() {
  const students = useStudentsStore((s) => s.students);
  const allGoals = useGoalsStore((s) => s.goals);
  const removeGoal = useGoalsStore((s) => s.removeGoal);
  const session = useAuthStore((s) => s.session);
  const halqa = session?.halqa ?? 'hifz';

  // فلاتر متعددة: قائمة فارغة = الكل
  const [studentFilter, setStudentFilter] = useState<string[]>([]);
  const [monthFilter, setMonthFilter] = useState<string[]>([]);
  const [periodFilter, setPeriodFilter] = useState<'all' | PeriodType>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [toDelete, setToDelete] = useState<Goal | null>(null);

  const { scopeActive, studentIds } = useStudentScope();
  const scopedStudents = useMemo(() => (scopeActive ? students.filter((s) => studentIds.has(s.id)) : students), [students, scopeActive, studentIds]);

  const studentsById = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const studentFilterOptions = useMemo(
    () =>
      [...scopedStudents]
        .sort((a, b) => a.studentNumber - b.studentNumber)
        .map((s) => ({ value: s.id, label: `#${s.studentNumber} ${s.fullName}` })),
    [scopedStudents],
  );

  const goals = useMemo(
    () => allGoals.filter((g) => g.type === halqa && (!scopeActive || studentIds.has(g.studentId))),
    [allGoals, halqa, scopeActive, studentIds],
  );

  const monthFilterOptions = useMemo(() => {
    const months = Array.from(new Set(goals.map((g) => monthBucketKey(g.startDate)))).sort();
    return months.map((m) => ({ value: m, label: formatMonthPeriod(m) }));
  }, [goals]);

  const groups = useMemo(() => {
    const map = new Map<string, GoalGroup>();
    for (const g of goals) {
      if (studentFilter.length > 0 && !studentFilter.includes(g.studentId)) continue;
      if (monthFilter.length > 0 && !monthFilter.includes(monthBucketKey(g.startDate))) continue;
      if (periodFilter !== 'all' && g.periodType !== periodFilter) continue;
      const key = `${g.studentId}|${g.startDate}|${g.endDate}`;
      const student = studentsById.get(g.studentId);
      if (!map.has(key)) {
        map.set(key, {
          key,
          studentId: g.studentId,
          studentName: student?.fullName ?? 'طالب محذوف',
          periodLabel: g.periodLabel,
          periodType: g.periodType,
          startDate: g.startDate,
          goals: [],
        });
      }
      map.get(key)!.goals.push(g);
    }
    return Array.from(map.values()).sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
  }, [goals, studentFilter, monthFilter, periodFilter, studentsById]);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader
        title="الأهداف"
        subtitle={`${HALQA_LABELS[halqa]} — الأهداف المطلوبة من كل طالب حسب الفترة`}
        action={
          <Button icon={<Plus className="w-4 h-4" />} onClick={() => setFormOpen(true)}>
            إضافة هدف {GOAL_TYPE_LABELS[halqa]}
          </Button>
        }
      />

      <div className="flex flex-col gap-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <MultiSelect options={studentFilterOptions} selected={studentFilter} onChange={setStudentFilter} placeholder="كل الطلاب" searchable />
          <MultiSelect options={monthFilterOptions} selected={monthFilter} onChange={setMonthFilter} placeholder="كل الأشهر" />
        </div>
        <div className="flex gap-2 flex-wrap">
          <Chip active={periodFilter === 'all'} onClick={() => setPeriodFilter('all')}>
            الكل
          </Chip>
          {(['week', 'month', 'custom'] as PeriodType[]).map((pt) => (
            <Chip key={pt} active={periodFilter === pt} onClick={() => setPeriodFilter(pt)}>
              {PERIOD_TYPE_LABELS[pt]}
            </Chip>
          ))}
        </div>
      </div>

      {groups.length === 0 ? (
        <Card>
          <EmptyState
            title="لا توجد أهداف"
            description="لم يتم العثور على أهداف مطابقة للفلاتر الحالية."
            action={
              <Button variant="secondary" icon={<Plus className="w-4 h-4" />} onClick={() => setFormOpen(true)}>
                إضافة هدف {GOAL_TYPE_LABELS[halqa]}
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <Card key={group.key} className="p-4 md:p-5">
              <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
                <div>
                  <Link to={`/students/${group.studentId}`} className="font-display font-bold text-ink hover:text-bordeaux transition-colors">
                    {group.studentName}
                  </Link>
                  <p className="text-xs text-ink-soft mt-0.5">{group.periodLabel}</p>
                </div>
                <span className="text-[11px] font-semibold bg-bordeaux/8 text-bordeaux-dark px-2.5 py-1 rounded-full">
                  {PERIOD_TYPE_LABELS[group.periodType]}
                </span>
              </div>
              <div className="flex flex-col divide-y divide-line">
                {group.goals.map((g) => {
                  const { status, percentage } = computeGoal(g);
                  return (
                    <div key={g.id} className="py-2.5 flex flex-wrap items-center gap-3">
                      <GoalTypeBadge type={g.type} />
                      <span className="text-sm text-ink-soft">
                        المطلوب: <b className="text-ink font-semibold">{formatAmountWithUnit(g.targetAmount, g.unit)}</b>
                        {g.achievedAmount !== null && (
                          <>
                            {' '}
                            — المنجز: <b className="text-ink font-semibold">{formatAchievementEntry(achievementEntry(g))}</b>
                          </>
                        )}
                        {percentage !== null && ` (${percentage}%)`}
                      </span>
                      <GoalStatusBadge status={status} />
                      <div className="flex items-center gap-1 ms-auto">
                        <IconButton label="تعديل" onClick={() => setEditingGoal(g)}>
                          <Pencil className="w-4 h-4" />
                        </IconButton>
                        <IconButton label="حذف" onClick={() => setToDelete(g)} className="hover:text-clay">
                          <Trash2 className="w-4 h-4" />
                        </IconButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          ))}
        </div>
      )}

      <GoalFormModal open={formOpen} onClose={() => setFormOpen(false)} />
      <GoalFormModal open={!!editingGoal} onClose={() => setEditingGoal(null)} goal={editingGoal} />

      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={() => toDelete && removeGoal(toDelete.id)}
        title="حذف الهدف"
        message="هل أنت متأكد من حذف هذا الهدف؟ لا يمكن التراجع عن هذا الإجراء."
        confirmLabel="حذف"
        danger
      />
    </div>
  );
}
