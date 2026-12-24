import { whatsAppNumber } from './whatsApp.ts';

export function groupInvite(input: string) {
  return /^https:\/\/chat\.whatsapp\.com\/[\w-]{15,64}\/?(?:\?[\w=&%-]+)?$/.test(input.trim()) ? input.trim() : '';
}

type Recipient = { id: string; fullName: string; studentNumber: number; guardianPhone?: string; guardianWhatsApp?: string; active: boolean };

export function guardianContacts(students: Recipient[]) {
  const counts = new Map<string, number>();
  let invalid = 0;
  const rows = [...students].sort((a,b) => a.studentNumber - b.studentNumber).flatMap(student => {
    const source = student.guardianWhatsApp?.trim() || student.guardianPhone?.trim();
    if (!source) return [];
    const phone = whatsAppNumber(source);
    if (!phone) { invalid++; return []; }
    counts.set(phone, (counts.get(phone) ?? 0) + 1);
    return [{ id: student.id, name: student.fullName, active: student.active, phone }];
  });
  const contacts = rows.map((row,i) => ({ ...row, index: i + 1, shared: counts.get(row.phone)! > 1 }));
  return { contacts, invalid, unique: counts.size };
}

export function invitationText(name: string, link: string) {
  return [
    'السلام عليكم ورحمة الله وبركاته،',
    'مرحبًا بكم، وليّ أمر التلميذ *' + name.trim().replace(/\s+/g,' ') + '* 🌿',
    'ندعوكم للانضمام إلى مجموعة *أولياء أمور تلاميذ كُتّاب مسجد بوعكاز القديم* على واتساب، لتصلكم إعلانات الكُتّاب ومواعيد الأنشطة.',
    'اضغطوا هنا للانضمام إلى المجموعة\n' + link,
    'بارك الله فيكم.\n*إدارة كُتّاب مسجد بوعكاز القديم*',
  ].join('\n\n');
}

export function chatUrl(phone: string, name: string, link: string) {
  const invite = groupInvite(link);
  return invite && /^[1-9]\d{7,14}$/.test(phone) && name.trim()
    ? 'https://wa.me/' + phone + '?text=' + encodeURIComponent(invitationText(name,invite)) : '';
}
