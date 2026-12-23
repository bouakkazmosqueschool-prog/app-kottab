import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Printer } from 'lucide-react';
import { Button, Card, SectionHeader } from '../components/ui/Primitives';
import { DateInput, FormField, Select, TextInput } from '../components/ui/Field';
import { clockDay, clockTime } from '../lib/teacherClock';
import { clockMonthDays, summarizeClockMonth, type ClockRow } from '../lib/teacherClockMonthly';
import { supabase } from '../lib/supabaseClient';

import { useAuthStore } from '../store/authStore';

function RevokeFace({ rows }: { rows: ClockRow[] }) {
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const teacher = rows.find(row => row.teacher_id === selected);
  async function revoke() {
    if (!teacher || busy || !window.confirm('حذف مرجع الوجه للأستاذ ' + teacher.name + '؟ سيبقى سجل الحضور محفوظًا.')) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('teacher_clock_revoke_face', { p_teacher: teacher.teacher_id });
      if (error) throw error;
      setSelected('');
      setStatus(data ? 'تم حذف المرجع. يمكن الآن التسجيل من جديد بموافقة الأستاذ.' : 'لا يوجد مرجع مسجّل لهذا الأستاذ.');
    } catch {
      setStatus('تعذّر تأكيد الحذف. تحقّق من الاتصال وصلاحيات الحساب.');
    } finally { setBusy(false); }
  }
  return <details className="no-print text-sm text-ink-soft">
    <summary className="cursor-pointer">حذف بصمة الوجه</summary>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Select aria-label="الأستاذ" value={selected} disabled={busy} onChange={e => { setStatus(''); setSelected(e.target.value); }}>
        <option value="">اختر الأستاذ</option>
        {rows.map(row => <option key={row.teacher_id} value={row.teacher_id}>{row.name}</option>)}
      </Select>
      <Button variant="danger" disabled={!teacher || busy} onClick={() => void revoke()}>حذف مرجع الوجه</Button>
      <p role="status">{status}</p>
    </div>
  </details>;
}

const monthNames = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'ماي', 'يونيو',
  'يوليوز', 'غشت', 'شتنبر', 'أكتوبر', 'نونبر', 'دجنبر',
];

function duration(seconds: number, exact = false) {
  const minutes = Math.floor(seconds / 60);
  const base = `${Math.floor(minutes / 60)} س ${minutes % 60} د`;
  return exact ? `${base} ${seconds % 60} ث` : base;
}

function ReportTable({ labels, children }: { labels: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full text-start text-sm whitespace-nowrap print:whitespace-normal print:text-xs">
        <thead className="bg-cream text-ink-soft"><tr>
          {labels.map((label) => <th key={label} scope="col" className="px-3 py-2 text-start print:px-1">{label}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

function PunchCells({ row }: { row: ClockRow }) {
  return <>
    {[row.arrived_at, row.break_started_at, row.break_ended_at, row.departed_at].map((value, index) =>
      <td key={index} className="px-3 py-2 tabular-nums print:px-1">{clockTime(value)}</td>)}
    <td className="px-3 py-2 print:px-1">
      {row.worked_seconds !== null ? duration(row.worked_seconds)
        : row.arrived_at ? <span className="font-semibold text-clay">غير مكتمل</span> : 'لا تسجيل'}
    </td>
  </>;
}

const punchHeaders = ['الوصول', 'الاستراحة', 'العودة', 'الانصراف', 'مدة العمل'];

function MonthlyReport() {
  const [initialMonth] = useState(() => clockDay().slice(0, 7));
  const [year, setYear] = useState(initialMonth.slice(0, 4));
  const [monthNumber, setMonthNumber] = useState(initialMonth.slice(5));
  const month = `${year}-${monthNumber}`;
  const [request, setRequest] = useState({ month: initialMonth });
  const [result, setResult] = useState<{
    request: { month: string };
    teachers: ReturnType<typeof summarizeClockMonth> | null;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const days = clockMonthDays(request.month);
      const rows: ClockRow[] = [];
      try {
        // Reuse the authorized daily report with bounded concurrency.
        for (let start = 0; start < days.length && !controller.signal.aborted; start += 5) {
          const batch = await Promise.all(days.slice(start, start + 5).map(async (day) => {
            const { data, error } = await supabase.rpc('teacher_clock_report', { p_day: day })
              .abortSignal(controller.signal);
            if (error) throw error;
            return data ?? [];
          }));
          rows.push(...batch.flat());
        }
        if (!controller.signal.aborted) setResult({ request, teachers: summarizeClockMonth(rows) });
      } catch {
        if (!controller.signal.aborted) setResult({ request, teachers: null });
      }
    };
    void load();
    return () => controller.abort();
  }, [request]);

  const current = result?.request === request && request.month === month ? result : null;
  const teachers = current?.teachers;
  const loading = result?.request !== request && request.month === month;
  const reportTitle = `${monthNames[Number(monthNumber) - 1]} ${year}`;
  return <>
    <form className="no-print flex flex-wrap items-end gap-3" onSubmit={(event) => {
      event.preventDefault();
      if (clockMonthDays(month).length) setRequest({ month });
    }}>
      <FormField label="الشهر" htmlFor="clock-report-month">
        <Select id="clock-report-month" value={monthNumber} onChange={(event) => setMonthNumber(event.target.value)}>
          {monthNames.map((name, index) => <option key={name} value={String(index + 1).padStart(2, '0')}>{name}</option>)}
        </Select>
      </FormField>
      <FormField label="السنة" htmlFor="clock-report-year" className="w-28">
        <TextInput id="clock-report-year" inputMode="numeric" maxLength={4} value={year}
          onChange={(event) => setYear(event.target.value)} />
      </FormField>
      <Button type="submit" disabled={loading || !clockMonthDays(month).length}>إنشاء التقرير</Button>
      {teachers && <Button type="button" variant="secondary" icon={<Printer className="size-4" />}
        onClick={() => window.print()}>طباعة التقرير</Button>}
    </form>
    {loading && <p role="status" className="text-sm text-ink-soft">جارٍ تحميل التقرير الشهري…</p>}
    {current?.teachers === null && <p role="alert" className="text-sm text-clay">تعذّر تحميل التقرير الشهري. حاول مرة أخرى.</p>}
    {teachers && <div dir="rtl" className="flex flex-col gap-5">
      <h3 className="text-lg font-bold text-ink">التقرير الشهري لحضور الأساتذة · {reportTitle}</h3>
      {!teachers.some((teacher) => teacher.days) &&
        <p role="status" className="text-sm text-ink-soft">لا توجد تسجيلات حضور لهذا الشهر.</p>}
      {teachers.length > 0 && <ReportTable labels={['الأستاذ', 'أيام التسجيل', 'أيام غير مكتملة', 'إجمالي مدة العمل']}>
        {teachers.map((teacher) => <tr key={teacher.id} className="print:break-inside-avoid">
          <th scope="row" className="px-3 py-2 text-start print:px-1">{teacher.name}</th>
          <td className="px-3 py-2 print:px-1">{teacher.days}</td>
          <td className="px-3 py-2 print:px-1">{teacher.incomplete}</td>
          <td className="px-3 py-2 print:px-1">{teacher.seconds === null ? '—' : duration(teacher.seconds, true)}</td>
        </tr>)}
      </ReportTable>}
    </div>}
  </>;
}

function DailyReport({ day, setDay }: { day: string; setDay: (day: string) => void }) {
  const director = useAuthStore(state => state.session?.role === 'super_admin');
  const [report, setReport] = useState<{ day: string; rows: ClockRow[]; error: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    void supabase.rpc('teacher_clock_report', { p_day: day }).then(({ data, error }) => {
      if (active) setReport({ day, rows: data ?? [], error: !!error });
    });
    return () => { active = false; };
  }, [day]);

  const current = report?.day === day ? report : null;
  const incomplete = current?.rows.filter((row) => row.arrived_at && !row.departed_at).length ?? 0;
  return <>
    <FormField label="اليوم" className="max-w-64">
      <DateInput value={day} onChange={(event) => { if (event.target.value) setDay(event.target.value); }} />
    </FormField>
    {!current ? <p role="status" className="text-sm text-ink-soft">جارٍ تحميل السجل…</p>
      : current.error ? <p role="alert" className="text-sm text-clay">تعذّر تحميل سجل حضور الأساتذة.</p>
      : <>
        <p role="status" className="text-sm text-ink-soft">عدد التسجيلات غير المكتملة: {incomplete}</p>
        <ReportTable labels={['الأستاذ', ...punchHeaders]}>
          {current.rows.map((row) => <tr key={row.teacher_id}>
            <th scope="row" className="px-3 py-3 text-start font-semibold">{row.name}</th>
            <PunchCells row={row} />
          </tr>)}
        </ReportTable>
        {director && <RevokeFace rows={current.rows} />}
      </>}
  </>;
}

export default function TeacherClockReportPage() {
  const [day, setDay] = useState(clockDay);
  const [view, setView] = useState<'daily' | 'monthly'>('daily');
  return (
    <div className="flex flex-col gap-5">
      <div className="no-print"><SectionHeader title="حضور الأساتذة" /></div>
      <div role="group" aria-label="نوع تقرير الحضور" className="no-print flex gap-2">
        <Button size="sm" aria-pressed={view === 'daily'} variant={view === 'daily' ? 'primary' : 'secondary'}
          onClick={() => setView('daily')}>السجل اليومي</Button>
        <Button size="sm" aria-pressed={view === 'monthly'} variant={view === 'monthly' ? 'primary' : 'secondary'}
          onClick={() => setView('monthly')}>التقرير الشهري</Button>
      </div>
      <Card className="flex flex-col gap-4 p-4 sm:p-5 print:border-0 print:p-0 print:shadow-none">
        {view === 'daily' ? <DailyReport day={day} setDay={setDay} /> : <MonthlyReport />}
      </Card>
    </div>
  );
}
