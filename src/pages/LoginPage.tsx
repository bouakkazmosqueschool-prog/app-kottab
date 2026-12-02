import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Award, BookOpen, Repeat, PenLine, LogIn } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import type { Halqa } from '../types';
import { HALQA_LABELS } from '../lib/constants';
import { getAvailableHalqas, TEACHER_ACCOUNTS } from '../data/teachers';
import { Card, Button } from '../components/ui/Primitives';
import { FormField, TextInput, Select } from '../components/ui/Field';
import { CLOCK_ACCOUNT, CLOCK_PATH } from '../lib/teacherClock';

const HALQA_OPTIONS: { halqa: Halqa; icon: typeof BookOpen; description: string }[] = [
  { halqa: 'hifz', icon: BookOpen, description: 'متابعة حفظ الآيات الجديدة' },
  { halqa: 'murajaa', icon: Repeat, description: 'متابعة مراجعة وتثبيت المحفوظ' },
  { halqa: 'alwah', icon: PenLine, description: 'متابعة كتابة وتصحيح الألواح' },
  { halqa: 'ijaza', icon: Award, description: 'متابعة الإجازة والسند' },
  { halqa: 'tajwid', icon: BookOpen, description: 'متابعة تصحيح التلاوة وأحكام التجويد' },
];

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = location.state?.returnTo;
  const destination = typeof returnTo === 'string' && /^\/students\/[A-Za-z0-9_-]+$/.test(returnTo) ? returnTo : '/dashboard';
  const login = useAuthStore((s) => s.login);
  const chooseHalqa = useAuthStore((s) => s.chooseHalqa);
  const pendingTeacher = useAuthStore((s) => s.pendingTeacher);
  const loading = useAuthStore((s) => s.loading);
  const authError = useAuthStore((s) => s.error);
  const kioskSession = useAuthStore((s) => s.kioskSession);

  const [name, setName] = useState(TEACHER_ACCOUNTS[0]?.name ?? '');
  const [password, setPassword] = useState('');

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const ok = await login(name, password);
    // المشرف المالي تُنشأ جلسته مباشرة دون اختيار حلقة، فننتقل فوراً للوحة التحكم.
    // بقية الأساتذة تبقى لهم خطوة اختيار الحلقة (pendingTeacher) قبل الانتقال.
    if (ok && useAuthStore.getState().session) {
      navigate(destination, { replace: true });
    }
  }

  function handleChooseHalqa(halqa: Halqa) {
    chooseHalqa(halqa);
    navigate(destination, { replace: true });
  }

  if (kioskSession) return <Navigate to={CLOCK_PATH} replace />;

  return (
    <div className="min-h-screen bg-cream flex items-center justify-center p-4">
      <div className="w-full max-w-md flex flex-col items-center gap-6">
        <img src="/logo.png" alt="" className="w-20 h-20 object-contain" />
        <div className="text-center">
          <h1 className="font-display text-2xl font-bold text-ink">كُتّاب مسجد بوعكاز القديم</h1>
          <p className="text-sm text-ink-soft mt-1">منصة تتبع الحفظ والمراجعة والألواح</p>
        </div>

        {!pendingTeacher ? (
          <Card className="w-full p-6">
            <h2 className="font-display font-bold text-ink mb-4">تسجيل دخول الأستاذ</h2>
            <form onSubmit={handleLogin} className="flex flex-col gap-4">
              <FormField label="اسم الأستاذ" required>
                <Select value={name} onChange={(e) => setName(e.target.value)} autoFocus>
                  {TEACHER_ACCOUNTS.map((t) => (
                    <option key={t.email} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                  <option value={CLOCK_ACCOUNT.name}>{CLOCK_ACCOUNT.name}</option>
                </Select>
              </FormField>
              <FormField label="كلمة المرور" required error={authError ?? undefined}>
                <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••" />
              </FormField>
              <Button type="submit" icon={<LogIn className="w-4 h-4" />} fullWidth disabled={loading}>
                {loading ? 'جارٍ التحقق...' : 'دخول'}
              </Button>
            </form>
          </Card>
        ) : (
          <Card className="w-full p-6">
            <h2 className="font-display font-bold text-ink mb-1">مرحباً {pendingTeacher.name}</h2>
            <p className="text-sm text-ink-soft mb-5">اختر الحلقة التي ستتابعها في هذه الجلسة</p>
            <div className="flex flex-col gap-3">
              {HALQA_OPTIONS.filter(({ halqa }) => getAvailableHalqas(pendingTeacher.name).includes(halqa)).map(({ halqa, icon: Icon, description }) => (
                <button
                  key={halqa}
                  onClick={() => handleChooseHalqa(halqa)}
                  className="flex items-center gap-4 p-4 rounded-xl border border-line hover:border-bordeaux/50 hover:bg-bordeaux/4 transition-colors text-start"
                >
                  <div className="h-11 w-11 shrink-0 rounded-xl bg-bordeaux/8 text-bordeaux-dark flex items-center justify-center">
                    <Icon className="w-5 h-5" strokeWidth={2.25} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-ink">{HALQA_LABELS[halqa]}</p>
                    <p className="text-xs text-ink-soft">{description}</p>
                  </div>
                </button>
              ))}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
