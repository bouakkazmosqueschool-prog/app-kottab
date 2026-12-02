import { useEffect, useState } from 'react';
import { Card, SectionHeader } from '../components/ui/Primitives';
import { DateInput, FormField } from '../components/ui/Field';
import { clockDay, clockTime } from '../lib/teacherClock';
import { supabase } from '../lib/supabaseClient';

type ClockRow = {
  teacher_id: string;
  name: string;
  arrived_at: string | null;
  break_started_at: string | null;
  break_ended_at: string | null;
  departed_at: string | null;
  worked_seconds: number | null;
};

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)} س ${minutes % 60} د`;
}

export default function TeacherClockReportPage() {
  const [day, setDay] = useState(clockDay);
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
  return (
    <div className="flex flex-col gap-5">
      <SectionHeader title="حضور الأساتذة" />
      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <FormField label="اليوم" className="max-w-64">
          <DateInput value={day} onChange={(event) => { if (event.target.value) setDay(event.target.value); }} />
        </FormField>
        {!current ? <p role="status" className="text-sm text-ink-soft">جارٍ تحميل السجل…</p>
          : current.error ? <p role="alert" className="text-sm text-clay">تعذّر تحميل سجل حضور الأساتذة.</p>
          : <>
            <p role="status" className="text-sm text-ink-soft">عدد التسجيلات غير المكتملة: {incomplete}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm whitespace-nowrap">
                <thead className="bg-cream text-ink-soft"><tr>
                  {['الأستاذ', 'الوصول', 'الاستراحة', 'العودة', 'الانصراف', 'مدة العمل'].map((label) =>
                    <th key={label} scope="col" className="px-3 py-2 text-start">{label}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {current.rows.map((row) => (
                    <tr key={row.teacher_id}>
                      <th scope="row" className="px-3 py-3 text-start font-semibold">{row.name}</th>
                      {[row.arrived_at, row.break_started_at, row.break_ended_at, row.departed_at].map((value, index) =>
                        <td key={index} className="px-3 py-3 tabular-nums">{clockTime(value)}</td>)}
                      <td className="px-3 py-3">
                        {row.worked_seconds !== null ? duration(row.worked_seconds)
                          : row.arrived_at ? <span className="font-semibold text-clay">غير مكتمل</span> : 'لا تسجيل'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>}
      </Card>
    </div>
  );
}
