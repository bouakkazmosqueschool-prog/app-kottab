import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuthStore } from '../store/authStore';

type Contacts = { phone: string | null; whatsApp: string | null; whatsAppOverride?: string | null; photo: string | null };

export function useAssignedStudentContacts(teacherId?: string, studentId?: string, revision = 0) {
  const [result, setResult] = useState<{ teacherId: string; studentId: string; contacts: Contacts }>();

  useEffect(() => {
    if (!teacherId || !studentId) return;
    const scope = { teacherId, studentId };
    let active = true;
    let authenticated = true;
    let pending: AbortController | undefined;
    let expiry: number | undefined;

    async function refresh() {
      if (!active || !authenticated || pending || document.hidden || !document.hasFocus()) return;
      const request = new AbortController();
      pending = request;
      try {
        const { data, error } = await supabase.functions.invoke<Contacts>('assigned-student-contacts', {
          body: { studentId }, signal: request.signal,
        });
        if (!active || !authenticated || request.signal.aborted
          || useAuthStore.getState().session?.teacherId !== teacherId) return;
        window.clearTimeout(expiry);
        setResult(!error && data ? { ...scope, contacts: data } : undefined);
        if (!error && data) expiry = window.setTimeout(() => setResult(undefined), 15_000);
      } catch {
        if (active && !request.signal.aborted) setResult(undefined);
      } finally {
        if (pending === request) pending = undefined;
      }
    }

    function clear() {
      pending?.abort();
      pending = undefined;
      window.clearTimeout(expiry);
      setResult(undefined);
    }

    function onVisibilityChange() {
      if (document.hidden || !document.hasFocus()) clear();
      else void refresh();
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      authenticated = session?.user.id === teacherId;
      if (!authenticated) clear();
    });
    window.addEventListener('focus', onVisibilityChange);
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = window.setInterval(() => void refresh(), 10_000);
    void refresh();
    return () => {
      active = false;
      pending?.abort();
      window.clearTimeout(expiry);
      subscription.unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener('focus', onVisibilityChange);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      setResult(undefined);
    };
  }, [studentId, teacherId, revision]);

  return studentId && teacherId && result?.studentId === studentId && result.teacherId === teacherId
    ? result.contacts : undefined;
}
