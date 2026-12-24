import { useEffect, useMemo, useState } from 'react';
import { Send, Link2 } from 'lucide-react';
import { useStudentsStore } from '../store/studentsStore';
import { Button, Card, SectionHeader } from '../components/ui/Primitives';
import { TextInput } from '../components/ui/Field';
import { chatUrl, invitationText, groupInvite, guardianContacts } from '../lib/groupInvite';
import { supabase } from '../lib/supabaseClient';

const progressKey = 'kottab.invites.lastRow';
export default function InvitationsPage() {
  const students = useStudentsStore(s => s.students);
  const { contacts, invalid, total } = useMemo(() => guardianContacts(students), [students]);
  const [link, setLink] = useState('');
  const [search, setSearch] = useState('');
  const [opened, setOpened] = useState(new Set<string>());
  const [pending, setPending] = useState(false);
  const [last, setLast] = useState(() => Number(localStorage.getItem(progressKey)) || 0);
  useEffect(() => {
    let live = true;
    void supabase.auth.getUser().then(({data}) => {
      const url = data.user?.user_metadata?.kottab_group_invite;
      if (live && typeof url === 'string') setLink(current => current || groupInvite(url));
    });
    return () => {live = false;};
  }, []);
  const invite = groupInvite(link);
  const query = search.trim().replace(/[\s+]/g, '');
  const visible = contacts.filter(c => (!pending || !opened.has(c.phone)) &&
    (c.names.join("").replace(/\s/g, '').includes(query) || String(c.index) === query ||
      c.phone.includes(query) || ('0' + c.phone.slice(3)).includes(query)));
  return <div className="flex flex-col gap-5">
    <SectionHeader title="دعوات أولياء الأمور" subtitle="إرسال رابط الانضمام إلى مجموعة الكُتّاب عبر واتساب" />
    <Card className="p-5 space-y-3">
      <label className="flex items-center gap-2 font-bold text-bordeaux" htmlFor="invite"><Link2 size={18}/>رابط المجموعة</label>
      <TextInput id="invite" type="url" dir="ltr" autoComplete="off" placeholder="https://chat.whatsapp.com/…"
        value={link} onChange={e => {
          if (groupInvite(e.target.value) !== invite) { setOpened(new Set()); setLast(0); localStorage.removeItem(progressKey); }
          setLink(e.target.value);
        }}/>
      {link && !invite && <p role="alert" className="text-red-600">ألصق رابط الدعوة المنسوخ من معلومات مجموعة واتساب.</p>}
      <p className="text-sm text-ink-soft">يفتح الزر رسالة باسم التلميذ. راجع الرقم ثم اضغط على إرسال في واتساب. اختر فقط من وافق على تلقي الدعوة.</p>
    </Card>
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <h2 className="font-bold">{total} تلميذًا · {contacts.length} رقمًا مختلفًا</h2>
        {last > 0 && <span role="status" className="font-bold text-bordeaux">آخر سطر فتحته على هذا الجهاز: {last}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-3 pb-3">
        <div className="flex-1 min-w-44"><TextInput type="search" aria-label="بحث" placeholder="اسم التلميذ أو الهاتف أو رقم السطر" value={search} onChange={e=>setSearch(e.target.value)}/></div>
        <label className="text-sm flex gap-2"><input type="checkbox" checked={pending} onChange={e=>setPending(e.target.checked)}/>لم أفتحها بعد في هذه الصفحة</label>
      </div>
      {invalid > 0 && <p role="alert">أرقام تحتاج مراجعة قبل الإرسال: {invalid}</p>}
      {!visible.length && <p className="py-5 text-ink-soft">لا توجد أرقام مطابقة.</p>}
      <ol className="divide-y divide-current/10">{visible.map(c =>
        <li key={c.phone} className={last===c.index ? 'bg-gold/10 py-3' : 'py-3'}>
          <div className="flex items-center gap-2 sm:gap-4">
            <span className="text-center w-8 font-bold text-bordeaux tabular-nums">{c.index}</span>
            <div className="flex-1 min-w-0"><p className="font-semibold">{c.names.join('، ')}</p>
              <bdi dir="ltr" className="text-sm text-ink-soft">+{c.phone}</bdi>
              {c.names.length > 1 && <span className="text-xs mx-2 text-bordeaux">رقم مشترك</span>}
              {!c.active && <span className="text-xs mx-2">غير نشيط</span>}
            </div>
            <Button size="sm" className="shrink-0" disabled={!invite || c.names.some(n => !n.trim())} variant={opened.has(c.phone)?'secondary':'primary'}
              icon={<Send size={15}/>} onClick={()=>{
                const url = chatUrl(c.phone, c.names, invite);
                if (!url) return;
                window.open(url, '_blank', 'noopener,noreferrer');
                setOpened(prev=>new Set(prev).add(c.phone));
                setLast(c.index);
                localStorage.setItem(progressKey,String(c.index));
              }}>{opened.has(c.phone)?'فتح مجددًا':'إرسال دعوة'}</Button>
          </div>
          <details className="mt-1 ms-10 text-sm">
            <summary className="cursor-pointer text-ink-soft">معاينة الرسالة</summary>
            <p className="mt-2 rounded-xl bg-gold/10 p-4 leading-7 whitespace-pre-line break-words">{invitationText(c.names,invite || 'رابط المجموعة')}</p>
          </details>
        </li>)}</ol>
    </Card>
  </div>;
}
