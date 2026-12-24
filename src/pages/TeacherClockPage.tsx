import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { LogOut, ScanFace } from 'lucide-react';
import { Button, Card } from '../components/ui/Primitives';
import { FormField, Select } from '../components/ui/Field';
import { CLOCK_ACTIONS, CLOCK_PATH, clockTime, type ClockAction } from '../lib/teacherClock';
import { supabase } from '../lib/supabaseClient';
import type { FaceFrame } from '../lib/faceCamera';
import { useAuthStore } from '../store/authStore';

type Staff = { id: string; name: string };
const messages: Record<string,string> = {
  invalid: 'تحقّق من اختيار الأستاذ.',
  registered: 'سبق تسجيل وجه هذا الأستاذ. لتغييره، اطلب من المدير حذف المرجع السابق.',
  slow: 'محاولات كثيرة. انتظر دقيقة ثم أعد المحاولة.',
  transition: 'هذا التوقيت مسجّل بالفعل أو لا يوافق ترتيب التسجيل.',
  stalled: 'توقفت صورة الكاميرا. أغلق التطبيقات التي تستخدمها ثم أعد المحاولة.',
  slowCamera: 'تعذّرت معالجة الصورة في الوقت المحدد. أغلق التطبيقات الأخرى ثم أعد المحاولة.',
  step: 'لم يكتمل المسح. واجه الكاميرا في إضاءة متوازنة وأعد المحاولة.',
  presence: 'لم نتمكّن من تأكيد حضورك. تأكّد من وضوح وجهك واضغط على إعادة المحاولة.',
  expired: 'انتهت صلاحية المسح قبل تأكيد الهوية. اضغط على إعادة المحاولة.',
  turnTimeout: 'لم يكتمل التحقّق الإضافي. أدر رأسك في الاتجاه المطلوب ثم انظر إلى الكاميرا.',
  eyes: 'لم نرَ حركة العينين بوضوح. أغمضهما لثانية ثم افتحهما عند الطلب.',
  choiceTimeout: 'لم تختر عملية في الوقت المحدّد. لم يُسجَّل أي توقيت.',
  confirmTimeout: 'تعذّر تأكيد حضورك قبل الحفظ. أعد المسح وابقَ أمام الكاميرا.',
  model: 'تعذّر تحميل ملفات التعرّف. تحقّق من الاتصال.',
  camera: 'تعذّر فتح الكاميرا. اسمح باستخدامها وتأكد من اتصالها.',
  multiple: 'ظهر أكثر من وجه. قف وحدك أمام الكاميرا.',
  lost: 'تغيّر الوجه أو خرج من الإطار. أعد المحاولة.',
  framing: 'لم يعد الوجه واضحًا داخل الإطار. تأكّد من ظهور الوجه كاملًا وأعد المحاولة.',
  changed: 'لم تتطابق صور الوجه أثناء المسح. قف وحدك أمام الكاميرا وأعد المحاولة.',
  spoof: 'لم نتمكّن من التحقّق من حضورك. اجعل الضوء أمامك وتجنّب الانعكاسات ثم أعد المسح.',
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

function FaceGuide({ frame }: { frame: FaceFrame }) {
  const { width, height, box, valid } = frame;
  const unit = Math.min(width,height);
  const pad = unit*0.035;
  const x = box ? Math.max(6,box.x-pad) : width/2-unit*0.25;
  const y = box ? Math.max(6,box.y-pad*2) : height/2-unit*0.33;
  const right = box ? Math.min(width-6,box.x+box.width+pad) : width-x;
  const bottom = box ? Math.min(height-6,box.y+box.height+pad) : height-y;
  // Same intrinsic coordinates, letterboxing and mirror as the camera preview.
  return <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full"
    viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
    <rect x={x} y={y} width={Math.max(0,right-x)} height={Math.max(0,bottom-y)} rx={unit*0.07}
      fill="none" vectorEffect="non-scaling-stroke" strokeWidth={valid ? 3.5 : 2.5}
      stroke={valid ? '#4ade80' : box ? '#fbbf24' : '#ffffff'} strokeDasharray={valid ? undefined : '9 6'}
      style={{ filter:'drop-shadow(0 1px 2px #000a)' }} />
  </svg>;
}

export default function TeacherClockPage({ enroll = false }: { enroll?: boolean }) {
  const { kioskSession, session, logout } = useAuthStore();
  const [staff, setStaff] = useState<Staff[]>([]);
  const [reload, setReload] = useState(0);
  const [teacher, setTeacher] = useState('');
  const [consent, setConsent] = useState(false);
  const [actions, setActions] = useState<ClockAction[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [frame, setFrame] = useState<FaceFrame | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const current = useRef<AbortController | null>(null);
  const choice = useRef<ClockAction | null>(null);

  function reset(message = '', problem = '', keepError = false) {
    current.current?.abort();
    current.current = null;
    choice.current = null;
    setFrame(null);
    setTeacher(''); setConsent(false);
    setActions([]); setBusy(false); setName(''); setHint(message); if (!keepError) setError(problem);
  }

  useEffect(() => {
    if (!kioskSession) return;
    // Preload local weights only. The camera remains off until the user starts.
    void import('../lib/faceCamera').then(model => model.loadModels()).catch(() => {});
    const controller = new AbortController();
    function hide() { if (document.hidden) reset('', '', true); }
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
    if (busy || !teacher) return;
    const timer = setTimeout(() => reset(), 60000);
    return () => clearTimeout(timer);
  }, [busy, teacher, consent]);

  useEffect(() => {
    if (!frame?.box) return;
    const timer = setTimeout(() => setFrame({ width:frame.width, height:frame.height, valid:false }), 1500);
    return () => clearTimeout(timer);
  }, [frame]);

  async function start() {
    if (current.current || !video.current) return;
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    const screen = video.current;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = (ms: number, code: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (current.current === controller) reset('', messages[code]);
      }, ms);
    };
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      screen.srcObject = null;
    });
    setBusy(true); setError(''); setConsent(false); setTeacher('');
    setHint('جارٍ التحقّق…');
    deadline(45000,'camera');
    try {
      setHint('اسمح باستخدام الكاميرا وانتظر تحميل النموذج…');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:'user',width:{ideal:1280},height:{ideal:720} },audio:false });
        if (signal.aborted) { stream.getTracks().forEach(track => track.stop()); return; }
        stream.getVideoTracks()[0].onended = () => { if (!signal.aborted) reset('',messages.camera); };
        screen.srcObject = stream;
        await screen.play();
      } catch { throw new Error('camera'); }
      signal.throwIfAborted();
      deadline(90000,'model');
      setHint('جارٍ تحميل ملفات التحقّق… قد يستغرق ذلك بعض الوقت في المرة الأولى');
      const model = await import('../lib/faceCamera');
      await model.loadModels();
      signal.throwIfAborted();
      const guide = (text: string) => { if (!signal.aborted) setHint(text); };
      const read = model.camera(screen,signal,guide,setFrame,!enroll);
      // Keep initial permission, downloads and cold inference outside the scan ticket.
      deadline(20000,'slowCamera');
      setHint('جارٍ تحليل الصورة الأولى… ضع وجهك وسط الإطار');
      const warmup=performance.now();
      while (!await read()) {
        if (performance.now()-warmup>14000) throw new Error('step');
        await new Promise(resolve=>setTimeout(resolve,180));
      }
      signal.throwIfAborted();
      let match: { name?: string; actions?: ClockAction[]; token?: string; direction?: string; saved?: boolean; eyes?:boolean } = {};
      let verified: number[]|undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          deadline(12000,'network');
          const ticket = await request(enroll ? { op:'enroll', teacher, consent } : {op:'start'}, signal);
          if (!ticket.token) throw new Error('network');
          deadline(16000,'step');
          const proof = await model.passiveScan(read,guide,!enroll);
          if ('eyes' in proof) verified=proof.sample;
          deadline(12000,'network');
          guide('جارٍ التحقّق من الحضور… ابقَ أمام الكاميرا');
          match = await request({op:'scan',token:ticket.token,...proof},signal);
          if (match.direction) {
            if (!enroll) throw new Error('presence');
            deadline(22000,'turnTimeout');
            const additional = await model.enrollmentCheck(read,proof,match.direction,guide,match.eyes);
            if ('eyes' in additional) verified=additional.sample;
            deadline(12000,'network');
            guide('جارٍ تأكيد الهوية… ابقَ أمام الكاميرا');
            match = await request({op:'scan',token:match.token,...additional},signal);
          }
          break;
        } catch (cause) {
          // Only retry an explicitly expired, pre-identification ticket. A new
          // ticket needs all-new frames. Never retry an action or a lost response.
          if (signal.aborted || attempt || !(cause instanceof Error) || cause.message !== 'expired') throw cause;
          verified=undefined;
          guide('جارٍ تجديد المسح… ابقَ أمام الكاميرا');
        }
      }
      if (enroll && match.saved) return reset('تم حفظ مرجع الوجه بموافقة الأستاذ.');
      if (enroll || !match.name || !match.token) throw new Error('uncertain');
      deadline(6000,'slowCamera');
      if (!await read(true)) throw new Error('lost');
      const allowed = (Object.keys(CLOCK_ACTIONS) as ClockAction[]).filter(action =>
        match.actions === undefined || (Array.isArray(match.actions) && match.actions.includes(action)));
      if (!allowed.length) return reset('اكتمل تسجيل حضورك وانصرافك اليوم.');
      deadline(9000,'choiceTimeout');
      setActions(allowed);
      setName(match.name);
      setHint(allowed.length === 1 ? 'ابقَ أمام الكاميرا واضغط للتأكيد' : 'ابقَ أمام الكاميرا واختر العملية');
      while (!choice.current) await read();
      // Capture a fresh frame after the deliberate choice, even if a read was in flight.
      deadline(5000,'confirmTimeout');
      const final = await read(false,true);
      if (!final) throw new Error('lost');
      setName(''); setHint('جارٍ تسجيل التوقيت…');
      deadline(15000,'network');
      const result = await request({op:'punch',token:match.token,action:choice.current,sample:final.sample,live:final.scoreLive,verified},signal);
      if (!result.recorded_at) throw new Error('network');
      reset('تم التسجيل بنجاح على الساعة ' + clockTime(result.recorded_at));
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : '';
      const reason=!enroll && ['eyes','turnTimeout','spoof'].includes(code) ? 'presence' : code;
      if (!signal.aborted) reset('',messages[reason === 'expired' && choice.current ? 'confirmTimeout' : reason] ?? messages.network);
    }
  }

  if (!kioskSession) return <Navigate to={session ? '/dashboard' : '/login'} replace />;
  const ready = teacher && !busy;
  return (
    <main dir="rtl" lang="ar" className="min-h-screen bg-cream px-4 py-5">
      <div className="mx-auto flex max-w-xl flex-col gap-4">
        <header className="flex items-center justify-between gap-2">
          <img src="/logo.png" alt="الكُتّاب" className="size-11 object-contain" />
          <Link className="font-semibold text-bordeaux underline underline-offset-4" to={enroll ? CLOCK_PATH : CLOCK_PATH+'/enroll'}>
            {enroll ? 'العودة إلى تسجيل الحضور' : 'إضافة بصمة الوجه'}
          </Link>
          <Button variant="ghost" size="sm" icon={<LogOut className="size-4" />} onClick={() => { reset(); void logout(); }}>خروج</Button>
        </header>
        <Card className="flex flex-col gap-4 p-4 sm:p-6">
          <h1 className="flex items-center gap-2 font-display text-2xl font-bold text-ink">
            <ScanFace className="size-6 text-bordeaux" />{enroll ? 'إضافة بصمة الوجه' : 'تسجيل حضور الأساتذة'}
          </h1>
          <div hidden={!busy} className="relative overflow-hidden rounded-2xl bg-black">
            <div className="relative -scale-x-100">
              <video ref={video} muted playsInline onLoadedMetadata={e => {
                const v = e.currentTarget;
                if (current.current && v.videoWidth && v.videoHeight)
                  setFrame({ width:v.videoWidth, height:v.videoHeight, valid:false });
              }} className="block aspect-[4/3] max-h-[40dvh] w-full object-contain" />
              {frame && <FaceGuide frame={frame} />}
            </div>
            {frame && <div className="flex justify-center gap-2 bg-black py-1 text-sm font-semibold text-white">
              <span aria-hidden="true" className={frame.valid ? 'text-green-400' : 'text-amber-300'}>{frame.valid ? '✓' : '◎'}</span>
              {frame.valid ? 'الوجه واضح' : frame.box ? 'عدّل موضع وجهك' : 'ضع وجهك داخل الإطار'}
            </div>}
          </div>
          {!busy && <p className="text-sm leading-6 text-ink-soft">
            {enroll ? 'اختر اسمك ووافق على حفظ مرجع الوجه ثم ابدأ المسح.' :
              'المسح اختياري. قف وحدك وانظر إلى الكاميرا بشكل طبيعي. لا تُحفظ الصور ولا يُسجَّل الوقت إلا بعد اختيارك.'}
          </p>}
          {error && <p role="alert" className="rounded-xl bg-clay/10 px-4 py-3 text-center font-semibold text-clay">{error}</p>}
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
            <label className="flex items-start gap-3 text-sm leading-6 text-ink">
              <input className="mt-1 size-5 shrink-0 accent-bordeaux" type="checkbox" disabled={!teacher} checked={consent} onChange={e => setConsent(e.target.checked)} />
              أوافق بمحض إرادتي على حفظ مرجع رقمي لوجهي لتسجيل حضوري فقط. لا تُحفظ الصور ويمكنني طلب الحذف في أي وقت.
            </label>
            <Button size="lg" disabled={!ready || !consent} onClick={() => void start()}>مسح الوجه وحفظه</Button>
          </>}
          {!enroll && !busy && <Button size="lg" onClick={() => void start()}>{error ? 'إعادة المحاولة' : 'بدء مسح الوجه'}</Button>}
          {name && <div className="grid gap-2">
            {actions.map(key =>
              <Button size="lg" key={key} onClick={() => { choice.current ??= key; setName(''); setHint('ابقَ أمام الكاميرا…'); }}>{CLOCK_ACTIONS[key]}</Button>)}
          </div>}
          {busy && <Button variant="secondary" onClick={() => reset()}>{name ? 'لست أنا / إلغاء' : 'إلغاء'}</Button>}
        </Card>
      </div>
    </main>
  );
}
