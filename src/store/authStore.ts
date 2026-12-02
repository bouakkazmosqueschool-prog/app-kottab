import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AuthSession, Halqa } from '../types';
import { supabase } from '../lib/supabaseClient';
import { getAvailableHalqas, getTeacherRole, TEACHER_ACCOUNTS } from '../data/teachers';
import { useStudentsStore } from './studentsStore';
import { useGoalsStore } from './goalsStore';
import { useMemorizationStore } from './memorizationStore';
import { usePaymentsStore } from './paymentsStore';
import { useTeacherProfilesStore } from './teacherProfilesStore';
import { useAttendanceStore } from './attendanceStore';
import { useUiFilterStore } from './uiFilterStore';
import { resetPiiKey } from '../lib/pii';
import { disableAdminPush } from '../lib/adminPush';
import { CLOCK_ACCOUNT } from '../lib/teacherClock';

interface AuthState {
  session: AuthSession | null;
  kioskSession: boolean;
  pendingTeacher: { id: string; name: string } | null;
  loading: boolean;
  error: string | null;
  login: (name: string, password: string) => Promise<boolean>;
  chooseHalqa: (halqa: Halqa) => void;
  /** تبديل الحلقة مباشرة أثناء الجلسة الحالية، دون الحاجة لإعادة تسجيل الدخول */
  switchHalqa: (halqa: Halqa) => void;
  logout: () => Promise<void>;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      session: null,
      kioskSession: false,
      pendingTeacher: null,
      loading: false,
      error: null,

      login: async (name, password) => {
        set({ loading: true, error: null });
        const kiosk = name.trim() === CLOCK_ACCOUNT.name;
        const account = kiosk ? CLOCK_ACCOUNT : TEACHER_ACCOUNTS.find((t) => t.name === name.trim());
        if (!account) {
          set({ loading: false, error: 'اسم الأستاذ غير معروف' });
          return false;
        }
        try {
          const { data, error } = await supabase.auth.signInWithPassword({ email: account.email, password });
          if (error) {
            // نفرّق بين خطأ بيانات الدخول الفعلي وأي عطل آخر (شبكة/إعداد المشروع)
            const isInvalidCredentials = error.status === 400 || /invalid/i.test(error.message);
            set({
              loading: false,
              error: isInvalidCredentials ? 'اسم الأستاذ أو كلمة المرور غير صحيحة' : `تعذّر الاتصال بالخادم: ${error.message}`,
            });
            return false;
          }
          if (!data.user) {
            set({ loading: false, error: 'تعذّر تسجيل الدخول لسبب غير معروف' });
            return false;
          }
          if (kiosk) {
            const { error: kioskError } = await supabase.rpc('teacher_clock_roster');
            if (kioskError) {
              await supabase.auth.signOut({ scope: 'local' });
              set({ session: null, kioskSession: false, pendingTeacher: null, loading: false, error: 'تعذّر فتح حساب تسجيل الحضور.' });
              return false;
            }
            set({ session: null, kioskSession: true, pendingTeacher: null, loading: false, error: null });
            return true;
          }
          // المشرف المالي لا يتابع حلقة، لذا ندخله مباشرة دون اختيار حلقة.
          if (getTeacherRole(account.name) === 'supervisor') {
            set({
              session: { teacherId: data.user.id, teacherName: account.name, halqa: 'hifz', role: 'supervisor' },
              pendingTeacher: null,
              kioskSession: false,
              loading: false,
              error: null,
            });
            return true;
          }
          set({ kioskSession: false, pendingTeacher: { id: data.user.id, name: account.name }, loading: false, error: null });
          return true;
        } catch (e) {
          set({ loading: false, error: `تعذّر الاتصال بالخادم. تحقق من الاتصال بالإنترنت. (${(e as Error).message})` });
          return false;
        }
      },

      chooseHalqa: (halqa) => {
        const pending = get().pendingTeacher;
        if (!pending || !getAvailableHalqas(pending.name).includes(halqa)) return;
        set({
          session: { teacherId: pending.id, teacherName: pending.name, halqa, role: getTeacherRole(pending.name) },
          pendingTeacher: null,
        });
      },

      switchHalqa: (halqa) => {
        set((state) =>
          state.session && getAvailableHalqas(state.session.teacherName).includes(halqa)
            ? { session: { ...state.session, halqa } }
            : state,
        );
      },

      logout: async () => {
        if (get().session?.role === 'super_admin') {
          try { await disableAdminPush(); } catch { /* Local subscription is removed even offline. */ }
        }
        await supabase.auth.signOut(get().kioskSession ? { scope: 'local' } : undefined);
        set({ session: null, kioskSession: false, pendingTeacher: null });
        // تفريغ بيانات الأستاذ السابق حتى يُعاد تحميلها مفلترةً للأستاذ التالي على نفس المتصفح
        useStudentsStore.getState().reset();
        useGoalsStore.getState().reset();
        useMemorizationStore.getState().reset();
        usePaymentsStore.getState().reset();
        useTeacherProfilesStore.getState().reset();
        useAttendanceStore.getState().reset();
        useUiFilterStore.getState().reset();
        resetPiiKey();
      },
    }),
    { name: 'kottab-auth-v1' },
  ),
);
