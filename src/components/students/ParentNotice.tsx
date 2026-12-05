import { useEffect, useState, type FormEvent } from 'react';
import { CircleAlert, Info, MessageCircle, TriangleAlert } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { parentWhatsAppLink } from '../../lib/whatsApp';
import { FormField, Select, Textarea } from '../ui/Field';
import { Button, Card } from '../ui/Primitives';

const PRIORITIES = {
  info: { label: 'معلومة', icon: Info, color: 'border-blue-300 bg-blue-50 text-blue-950' },
  warning: { label: 'تنبيه', icon: TriangleAlert, color: 'border-orange-300 bg-orange-50 text-orange-950' },
  error: { label: 'تنبيه عاجل', icon: CircleAlert, color: 'border-red-300 bg-red-50 text-red-950' },
} as const;

type Priority = keyof typeof PRIORITIES;
export type ParentNotice = { message: string; priority: Priority };
const MAX_LENGTH = 2000;

export function ParentNoticeBanner({ notice }: { notice: ParentNotice }) {
  const { label, icon: Icon, color } = PRIORITIES[notice.priority];
  return (
    <section className={`flex items-start gap-3 rounded-2xl border border-s-4 px-4 py-3.5 ${color}`}
      aria-label={`رسالة إلى وليّ الأمر: ${label}`}>
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <h2 className="text-sm font-bold">{label} لوليّ الأمر</h2>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{notice.message}</p>
      </div>
    </section>
  );
}

export function ParentNoticeEditor({ studentId, studentName, publicUrl, whatsApp }: {
  studentId: string;
  studentName: string;
  publicUrl: string;
  whatsApp?: string;
}) {
  const [notice, setNotice] = useState<ParentNotice | null>();
  const [message, setMessage] = useState('');
  const [priority, setPriority] = useState<Priority>('info');
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data, error } = await supabase.rpc('get_student_parent_notice', { p_student_id: studentId });
        if (error) throw error;
        if (!active) return;
        const current = data as ParentNotice | null;
        setNotice(current);
        setMessage(current?.message ?? '');
        setPriority(current?.priority ?? 'info');
      } catch {
        if (active) setLoadFailed(true);
      }
    }
    void load();
    return () => { active = false; };
  }, [studentId, retry]);

  async function save(next: ParentNotice | null) {
    if (saving) return;
    setSaving(true);
    setStatus('');
    try {
      const { error } = await supabase.rpc('set_student_parent_notice', {
        p_student_id: studentId, p_message: next?.message ?? null, p_priority: next?.priority ?? null,
      });
      if (error) throw error;
      setNotice(next);
      setMessage(next?.message ?? '');
      setPriority(next?.priority ?? 'info');
      setStatus(next ? 'تم نشر الرسالة لوليّ الأمر.' : 'تمت إزالة الرسالة من صفحة المتابعة.');
    } catch {
      setStatus('تعذّر حفظ الرسالة. تحقّق من صلاحياتك وحاول مرة أخرى.');
    } finally {
      setSaving(false);
    }
  }

  function publish(event: FormEvent) {
    event.preventDefault();
    const trimmed = message.trim();
    if (trimmed && trimmed.length <= MAX_LENGTH) void save({ message: trimmed, priority });
  }

  const shareUrl = notice && !saving ? parentWhatsAppLink(whatsApp, publicUrl, { message: notice.message, studentName }) : undefined;

  return (
    <Card className="p-4 sm:p-5">
      <h3 className="font-display text-lg font-bold text-ink">رسالة إلى وليّ الأمر</h3>
      <p className="mt-1 text-sm text-ink-soft">تظهر الرسالة المنشورة أعلى صفحة متابعة هذا الطالب.</p>
      {loadFailed ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="text-sm text-clay" role="alert">تعذّر تحميل الرسالة.</p>
          <Button size="sm" variant="secondary" onClick={() => { setLoadFailed(false); setRetry((value) => value + 1); }}>
            إعادة المحاولة
          </Button>
        </div>
      ) : notice === undefined ? (
        <p className="mt-3 text-sm text-ink-soft" role="status">جارٍ تحميل الرسالة…</p>
      ) : (
        <form className="mt-4 flex flex-col gap-4" onSubmit={publish}>
          <FormField label="الأولوية" htmlFor="parent-notice-priority" className="max-w-56">
            <Select id="parent-notice-priority" value={priority} disabled={saving}
              onChange={(event) => setPriority(event.target.value as Priority)}>
              {Object.entries(PRIORITIES).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </FormField>
          <FormField label="نص الرسالة" htmlFor="parent-notice-message">
            <Textarea id="parent-notice-message" value={message} maxLength={MAX_LENGTH} disabled={saving}
              onChange={(event) => setMessage(event.target.value)} />
          </FormField>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={saving || !message.trim()}>نشر الرسالة</Button>
            {notice && (
              <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => void save(null)}>
                إزالة الرسالة
              </Button>
            )}
            {shareUrl && (
              <a href={shareUrl} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal/10 px-3 py-1.5 text-xs font-semibold text-teal hover:bg-teal/20">
                <MessageCircle className="size-3.5" aria-hidden="true" /> مشاركة الرسالة المنشورة عبر واتساب
              </a>
            )}
          </div>
          {status && <p className="text-sm text-ink-soft" role="status">{status}</p>}
        </form>
      )}
    </Card>
  );
}
