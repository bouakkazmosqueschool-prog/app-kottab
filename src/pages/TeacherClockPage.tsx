import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { LogOut, ScanFace } from 'lucide-react';
import { Button, Card } from '../components/ui/Primitives';
import { FormField, Select, TextInput } from '../components/ui/Field';
import { CLOCK_ACTIONS, CLOCK_PATH, clockTime, type ClockAction } from '../lib/teacherClock';
import { supabase } from '../lib/supabaseClient';
import { useAuthStore } from '../store/authStore';

type Staff = { id: string; name: string };
const messages: Record<string,string> = {
  invalid: 'تحقّق من بيانات الإدارة والأستاذ.',
  slow: 'محاولات كثيرة. انتظر دقيقة ثم أعد المحاولة.',
  transition: 'هذا التوقيت مسجّل بالفعل أو لا يوافق ترتيب التسجيل.',
  expired: 'انتهت المهلة. أعد المسح من البداية.',
  model: 'تعذّر تحميل ملفات التعرّف. تحقّق من الاتصال.',
  camera: 'تعذّر فتح الكاميرا. اسمح باستخدامها وتأكد من اتصالها.',
  multiple: 'ظهر أكثر من وجه. قف وحدك أمام الكاميرا.',
  lost: 'تغيّر الوجه أو خرج من الإطار. أعد المحاولة.',
  uncertain: 'تعذّر التأكد من الهوية. حسّن الإضاءة وأعد المسح.',
  network: 'تعذّر تأكيد العملية. تحقّق من الاتصال وأعد المحاولة.',
};

async function request(req: object, signal: AbortSignal) {
  signal.throwIfAborted();
  const { data, error } = await supabase.rpc('teacher_clock_face', { req }).abortSignal(signal);
  signal.throwIfAborted();
  if (error || !data) throw new Error('network');
  if (data.error) throw new Error(data.error);
  return data;
}

export default function TeacherClockPage({ enroll = false }: { enroll?: boolean }) {
  const { kioskSession, session, logout } = useAuthStore();
  const [staff, setStaff] = useState<Staff[]>([]);
  const [reload, setReload] = useState(0);
  const [teacher, setTeacher] = useState('');
  const [manager, setManager] = useState('');
  const [consent, setConsent] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const current = useRef<AbortController | null>(null);
  const choice = useRef<ClockAction | null>(null);

  function reset(message = '', problem = '') {
    current.current?.abort();
    current.current = null;
    choice.current = null;
    setTeacher(''); setManager(''); setConsent(false);
    setBusy(false); setName(''); setHint(message); setError(problem);
  }

  useEffect(() => {
    if (!kioskSession) return;
    const controller = new AbortController();
    function hide() { if (document.hidden) reset(); }
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    if (enroll) void supabase.rpc('teacher_clock_roster').abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !data?.length) setError('تعذّر تحميل قائمة الأساتذة.');
      else setStaff(data);
    });
    return () => {
      controller.abort();
      current.current?.abort();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', hide);
    };
  }, [kioskSession, enroll, reload]);

  useEffect(() => {
    if (busy || (!teacher && !manager)) return;
    const timer = setTimeout(() => reset(), 60000);
    return () => clearTimeout(timer);
  }, [busy, teacher, manager, consent]);

  async function start(remove = false) {
    if (current.current || !video.current) return;
    if (remove && !window.confirm('هل تريد حذف مرجع الوجه لهذا الأستاذ؟ لن تُحذف سجلات الحضور.')) return;
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    const screen = video.current;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = (ms: number, code = 'expired') => {
      clearTimeout(timer);
      timer = setTimeout(() => reset('', messages[code]), ms);
    };
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      screen.srcObject = null;
    });
    setBusy(true); setError(''); setManager(''); setConsent(false); setTeacher('');
    setHint('جارٍ التحقّق…');
    deadline(45000);
    try {
      const ticket = await request(enroll ? { op:remove?'remove':'enroll', teacher, manager, consent } : {op:'start'}, signal);
      if (remove && ticket.removed) return reset('تم حذف مرجع الوجه.');
      if (!ticket.token) throw new Error('network');
      deadline(34000);
      setHint('اسمح باستخدام الكاميرا وانتظر تحميل النموذج…');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:'user',width:{ideal:640},height:{ideal:480} },audio:false });
        if (signal.aborted) { stream.getTracks().forEach(track => track.stop()); return; }
        stream.getVideoTracks()[0].onended = () => { if (!signal.aborted) reset('',messages.camera); };
        screen.srcObject = stream;
        await screen.play();
      } catch { throw new Error('camera'); }
      const model = await import('../lib/faceCamera');
      await model.loadModels();
      signal.throwIfAborted();
      const read = model.camera(screen,signal);
      const proof = await model.challenge(read,ticket.gesture,text => { if (!signal.aborted) setHint(text); });
      setHint('ابقَ أمام الكاميرا…');
      const match = await request({op:'scan',token:ticket.token,...proof},signal);
      if (enroll && match.saved) return reset('تم حفظ مرجع الوجه بموافقة الأستاذ.');
      if (enroll || !match.name || !match.token) throw new Error('uncertain');
      deadline(9000);
      await read();
      setName(match.name);
      setHint('ابقَ أمام الكاميرا واختر العملية خلال ثوانٍ');
      while (!choice.current) await read();
      // Capture a fresh frame after the deliberate choice, even if a read was in flight.
      const final = await read();
      if (!final) throw new Error('lost');
      setName(''); setHint('جارٍ تسجيل التوقيت…');
      deadline(15000,'network');
      const result = await request({op:'punch',token:match.token,action:choice.current,sample:final.sample},signal);
      if (!result.recorded_at) throw new Error('network');
      reset('تم التسجيل بنجاح على الساعة ' + clockTime(result.recorded_at));
    } catch (cause) {
      if (!signal.aborted) reset('',messages[cause instanceof Error ? cause.message : ''] ?? messages.network);
    }
  }

  if (!kioskSession) return <Navigate to={session ? '/dashboard' : '/login'} replace />;
  const ready = teacher && manager && !busy;
  return (
    <main dir="rtl" lang="ar" className="min-h-screen bg-cream px-4 py-5">
      <div className="mx-auto flex max-w-xl flex-col gap-4">
        <header className="flex items-center justify-between gap-2">
          <img src="/logo.png" alt="الكُتّاب" className="size-11 object-contain" />
          <Link className="font-semibold text-bordeaux underline underline-offset-4" to={enroll ? CLOCK_PATH : CLOCK_PATH+'/enroll'}>
            {enroll ? 'العودة إلى تسجيل الحضور' : 'إدارة بصمة الوجه'}
          </Link>
          <Button variant="ghost" size="sm" icon={<LogOut className="size-4" />} onClick={() => { reset(); void logout(); }}>خروج</Button>
        </header>
        <Card className="flex flex-col gap-4 p-4 sm:p-6">
          <h1 className="flex items-center gap-2 font-display text-2xl font-bold text-ink">
            <ScanFace className="size-6 text-bordeaux" />{enroll ? 'إدارة بصمة الوجه' : 'تسجيل حضور الأساتذة'}
          </h1>
          <div hidden={!busy} className="relative overflow-hidden rounded-2xl bg-black">
            <video ref={video} muted playsInline className="aspect-video max-h-[36dvh] w-full -scale-x-100 object-contain" />
          </div>
          {!busy && <p className="text-sm leading-6 text-ink-soft">
            {enroll ? 'يتحقق المسؤول من هوية الأستاذ قبل الإضافة أو الاستبدال أو الحذف.' :
              'المسح اختياري. قف وحدك أمام الكاميرا واتبع التعليمات. لا تُحفظ الصور ولا يُسجَّل الوقت إلا بعد اختيارك.'}
          </p>}
          {error && <p role="alert" className="text-clay">{error}</p>}
          <div role="status" className="text-center font-semibold text-teal">
            {name && <p className="text-xl">{name}</p>}{hint}
          </div>
          {enroll && !busy && <>
            <FormField label="الأستاذ" htmlFor="profile">
              <Select id="profile" value={teacher} onChange={e => { reset(); setTeacher(e.target.value); }}>
                <option value="">اختر الأستاذ</option>
                {staff.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </FormField>
            {!staff.length && error && <Button onClick={() => { reset(); setReload(n => n+1); }}>إعادة المحاولة</Button>}
            <FormField label="كلمة مرور مسؤول التسجيل" htmlFor="manager">
              <TextInput id="manager" autoComplete="off" type="password" disabled={!teacher} value={manager} onChange={e => setManager(e.target.value)} />
            </FormField>
            <label className="flex items-start gap-3 text-sm leading-6 text-ink">
              <input className="mt-1 size-5 shrink-0 accent-bordeaux" type="checkbox" disabled={!teacher} checked={consent} onChange={e => setConsent(e.target.checked)} />
              أوافق بمحض إرادتي على حفظ مرجع رقمي لوجهي أو استبدال المرجع السابق لتسجيل حضوري فقط. لا تُحفظ الصور ويمكنني طلب الحذف في أي وقت.
            </label>
            <Button size="lg" disabled={!ready || !consent} onClick={() => void start()}>مسح الوجه وحفظه أو استبداله</Button>
            <Button variant="danger" disabled={!ready} onClick={() => void start(true)}>حذف مرجع الوجه</Button>
          </>}
          {!enroll && !busy && <Button size="lg" onClick={() => void start()}>{error ? 'إعادة المحاولة' : 'بدء مسح الوجه'}</Button>}
          {name && <div className="grid grid-cols-2 gap-2">
            {(Object.entries(CLOCK_ACTIONS) as [ClockAction,string][]).map(([key,label]) =>
              <Button size="lg" key={key} onClick={() => { choice.current ??= key; setName(''); setHint('ابقَ أمام الكاميرا…'); }}>{label}</Button>)}
          </div>}
          {busy && <Button variant="secondary" onClick={() => reset()}>{name ? 'لست أنا / إلغاء' : 'إلغاء'}</Button>}
        </Card>
      </div>
    </main>
  );
}
