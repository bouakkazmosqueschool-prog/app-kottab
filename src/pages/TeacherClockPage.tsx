import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Clock, LogOut } from 'lucide-react';
import { Button, Card } from '../components/ui/Primitives';
import { FormField, Select, TextInput } from '../components/ui/Field';
import { CLOCK_ACTIONS, clockTime, normalizeClockPin, type ClockAction } from '../lib/teacherClock';
import { supabase } from '../lib/supabaseClient';
import { useAuthStore } from '../store/authStore';

type Staff = { id: string; name: string };
const messages = {
  invalid: 'تحقّق من اسم الأستاذ والرمز الشخصي.',
  limited: 'تجاوزت عدد المحاولات المسموح به. أعد المحاولة بعد 15 دقيقة.',
  transition: 'هذا التوقيت مسجّل بالفعل أو لا يوافق ترتيب التسجيل.',
};

export default function TeacherClockPage() {
  const kioskSession = useAuthStore((state) => state.kioskSession);
  const session = useAuthStore((state) => state.session);
  const logout = useAuthStore((state) => state.logout);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [teacherId, setTeacherId] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!kioskSession) return;
    let active = true;
    void supabase.rpc('teacher_clock_roster').then(({ data, error: requestError }) => {
      if (!active) return;
      setLoading(false);
      if (requestError) setError('تعذّر تحميل قائمة الأساتذة. أعد المحاولة أو سجّل الدخول من جديد.');
      else setStaff(data ?? []);
    });
    return () => { active = false; };
  }, [attempt, kioskSession]);

  async function punch(action: ClockAction) {
    if (busy || !teacherId || !/^[0-9]{6,12}$/.test(pin)) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setPin('');
    try {
      const { data, error: requestError } = await supabase.rpc('teacher_clock_punch', {
        p_teacher: teacherId, p_pin: pin, p_action: action,
      });
      if (requestError) throw requestError;
      if (data?.recorded_at) {
        setFeedback(`تم التسجيل بنجاح على الساعة ${clockTime(data.recorded_at)}.`);
        setTeacherId('');
      } else {
        const code = data?.error as keyof typeof messages;
        setError(messages[code] ?? 'تعذّر تسجيل التوقيت.');
      }
    } catch {
      setError('تعذّر الاتصال بالخادم. أعد المحاولة للتحقّق من التسجيل.');
    } finally {
      setBusy(false);
    }
  }

  if (!kioskSession) return <Navigate to={session ? '/dashboard' : '/login'} replace />;

  const valid = !!teacherId && /^[0-9]{6,12}$/.test(pin);
  return (
    <main dir="rtl" className="min-h-screen bg-cream px-4 py-8">
      <div className="mx-auto flex max-w-lg flex-col gap-5">
        <header className="flex items-center justify-between gap-3">
          <img src="/logo.png" alt="الكُتّاب" className="size-12 object-contain" />
          <Button variant="ghost" size="sm" icon={<LogOut className="size-4" />} disabled={busy} onClick={() => void logout()}>
            تسجيل الخروج
          </Button>
        </header>
        <Card className="flex flex-col gap-5 p-5 sm:p-7">
          <h1 className="flex items-center gap-2 font-display text-xl font-bold text-ink">
            <Clock className="size-5 text-bordeaux" aria-hidden="true" /> تسجيل حضور الأساتذة
          </h1>
          <FormField label="الأستاذ" htmlFor="clock-teacher" required>
            <Select id="clock-teacher" value={teacherId} disabled={loading || busy || !staff.length}
              onChange={(event) => { setTeacherId(event.target.value); setPin(''); setFeedback(''); setError(''); }}>
              <option value="">{loading ? 'جارٍ تحميل القائمة…' : 'اختر الأستاذ'}</option>
              {staff.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}
            </Select>
          </FormField>
          <FormField label="الرمز الشخصي للأستاذ" htmlFor="clock-pin" required>
            <TextInput id="clock-pin" type="password" autoComplete="off" inputMode="numeric" dir="ltr"
              value={pin} maxLength={12} disabled={busy || !teacherId}
              onChange={(event) => setPin(normalizeClockPin(event.target.value).replace(/[^0-9]/g, ''))} />
          </FormField>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(Object.entries(CLOCK_ACTIONS) as [ClockAction, string][]).map(([action, label]) => (
              <Button key={action} variant={action === 'arrive' ? 'primary' : 'secondary'}
                disabled={!valid || busy} onClick={() => void punch(action)}>{label}</Button>
            ))}
          </div>
          <p className="text-xs text-ink-soft">إذا لم تأخذ استراحة، سجّل الانصراف مباشرة بعد الوصول.</p>
          {busy && <p role="status" className="text-sm text-ink-soft">جارٍ تسجيل التوقيت…</p>}
          {error && <p role="alert" className="text-sm text-clay">{error}</p>}
          {feedback && <p role="status" className="text-sm font-semibold text-teal">{feedback}</p>}
          {!loading && !staff.length && !error && <p className="text-sm text-ink-soft">لم تُجهّز رموز الأساتذة بعد.</p>}
          {!loading && !staff.length && error && <Button variant="secondary" onClick={() => {
            setError(''); setLoading(true); setAttempt((value) => value + 1);
          }}>إعادة المحاولة</Button>}
        </Card>
      </div>
    </main>
  );
}
