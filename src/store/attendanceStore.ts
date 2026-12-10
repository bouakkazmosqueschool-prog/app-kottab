import { create } from 'zustand';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { Attendance, AttendanceStatus } from '../types';
import { supabase } from '../lib/supabaseClient';
import { useAuthStore } from './authStore';

type AttendanceRow = {
  id: string;
  student_id: string;
  date: string;
  status: AttendanceStatus;
  recorded_by: string | null;
  created_at: string;
  updated_at: string;
};

function rowToAttendance(row: AttendanceRow): Attendance {
  return {
    id: row.id,
    studentId: row.student_id,
    date: row.date,
    status: row.status,
    recordedBy: row.recorded_by ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function generateId(): string {
  return `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

interface AttendanceState {
  records: Attendance[];
  loading: boolean;
  error: string | null;
  writeError: string | null;
  initialized: boolean;
  init: () => Promise<void>;
  /** يسجّل/يُحدّث حالة حضور تلميذ في يوم (حاضر/غائب). الأستاذ ومدير النظام فقط عبر RLS. */
  setStatus: (studentId: string, date: string, status: AttendanceStatus) => Promise<boolean>;
  /** يمسح تسجيل حضور تلميذ في يوم (يرجعه إلى "غير مسجَّل"). */
  clear: (studentId: string, date: string) => Promise<void>;
  reset: () => void;
}

let channel: RealtimeChannel | null = null;
let loadVersion = 0;
const changesDuringLoad = new Map<string, Attendance | null>();

export const useAttendanceStore = create<AttendanceState>()((set, get) => ({
  records: [],
  loading: false,
  error: null,
  writeError: null,
  initialized: false,

  init: async () => {
    if (get().loading || get().initialized) return;
    const version = ++loadVersion;
    changesDuringLoad.clear();
    set({ loading: true, error: null });

    channel ??= supabase
      .channel('attendance-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, (payload) => {
        const updated = payload.eventType === 'DELETE' ? null : rowToAttendance(payload.new as AttendanceRow);
        const id = updated?.id ?? (payload.old as AttendanceRow).id;
        if (!get().initialized) {
          if (get().loading) changesDuringLoad.set(id, updated);
          return;
        }
        set(({ records }) => ({
          records: updated
            ? records.some((r) => r.id === id)
              ? records.map((r) => (r.id === id ? updated : r))
              : [...records, updated]
            : records.filter((r) => r.id !== id),
        }));
      })
      .subscribe();

    // RLS scopes every page. The primary key cursor is unaffected by deletions on earlier pages.
    const records = new Map<string, Attendance>();
    let cursor: string | undefined;
    while (true) {
      const query = supabase.from('attendance').select('*').order('id').limit(1000);
      const { data, error } = await (cursor === undefined ? query : query.gt('id', cursor));
      if (version !== loadVersion) return;
      if (error) {
        changesDuringLoad.clear();
        set({ loading: false, error: error.message });
        return;
      }
      const rows = data as AttendanceRow[];
      const last = rows.at(-1);
      // A server-side row cap can produce a short page before the end.
      if (!last) break;
      for (const row of rows) records.set(row.id, rowToAttendance(row));
      cursor = last.id;
    }

    for (const [id, updated] of changesDuringLoad) {
      if (updated) records.set(id, updated);
      else records.delete(id);
    }
    changesDuringLoad.clear();
    set({ records: [...records.values()], loading: false, initialized: true });
  },

  setStatus: async (studentId, date, status) => {
    set({ writeError: null });
    const existing = get().records.find((r) => r.studentId === studentId && r.date === date);
    const now = new Date().toISOString();
    const { error } = await supabase.from('attendance').upsert(
      {
        id: existing?.id ?? generateId(),
        student_id: studentId,
        date,
        status,
        recorded_by: useAuthStore.getState().session?.teacherId ?? null,
        created_at: existing?.createdAt ?? now,
        updated_at: now,
      },
      { onConflict: 'student_id,date' },
    );
    if (error) {
      set({ writeError: error.message });
      return false;
    }
    return true;
  },

  clear: async (studentId, date) => {
    const existing = get().records.find((r) => r.studentId === studentId && r.date === date);
    if (!existing) return;
    set({ writeError: null });
    const { error } = await supabase.from('attendance').delete().eq('id', existing.id);
    if (error) set({ writeError: error.message });
  },

  reset: () => {
    if (channel) {
      supabase.removeChannel(channel);
      channel = null;
    }
    loadVersion += 1;
    changesDuringLoad.clear();
    set({ records: [], loading: false, error: null, writeError: null, initialized: false });
  },
}));
