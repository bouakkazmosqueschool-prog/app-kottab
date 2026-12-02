export type ClockRow = {
  teacher_id: string;
  name: string;
  arrived_at: string | null;
  break_started_at: string | null;
  break_ended_at: string | null;
  departed_at: string | null;
  worked_seconds: number | null;
};

export function clockMonthDays(month: string) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) return [];
  const [year, monthNumber] = month.split('-').map(Number);
  const length = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
}

export function summarizeClockMonth(reports: { day: string; rows: ClockRow[] }[]) {
  const teachers = new Map<string, {
    id: string;
    name: string;
    days: { day: string; row: ClockRow }[];
    incomplete: number;
    seconds: number | null;
  }>();
  for (const { day, rows } of reports) {
    for (const row of rows) {
      const teacher = teachers.get(row.teacher_id) ?? {
        id: row.teacher_id, name: row.name, days: [], incomplete: 0, seconds: null,
      };
      teachers.set(row.teacher_id, teacher);
      if (!row.arrived_at && !row.break_started_at && !row.break_ended_at && !row.departed_at) continue;
      teacher.days.push({ day, row });
      if (row.worked_seconds === null) teacher.incomplete++;
      else teacher.seconds = (teacher.seconds ?? 0) + row.worked_seconds;
    }
  }
  return [...teachers.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}
