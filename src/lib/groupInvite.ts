import { whatsAppNumber } from './whatsApp.ts';

export function groupInvite(input: string) {
  return /^https:\/\/chat\.whatsapp\.com\/[\w-]{15,64}\/?(?:\?[\w=&%-]+)?$/.test(input.trim()) ? input.trim() : '';
}

type Recipient = { id: string; fullName: string; studentNumber: number; guardianPhone?: string; guardianWhatsApp?: string; active: boolean };

export function guardianContacts(students: Recipient[]) {
  const groups = new Map<string, { phone: string; names: string[]; active: boolean }>();
  let invalid = 0;
  for (const student of [...students].sort((a,b) => a.studentNumber - b.studentNumber)) {
    const source = student.guardianWhatsApp?.trim() || student.guardianPhone?.trim();
    if (!source) continue;
    const phone = whatsAppNumber(source);
    if (!phone) { invalid++; continue; }
    const group = groups.get(phone) ?? { phone, names: [], active: false };
    group.names.push(student.fullName.trim().replace(/\s+/g,' '));
    group.active ||= student.active;
    groups.set(phone, group);
  }
  const contacts = [...groups.values()].map((row,i) => ({ ...row, index: i + 1 }));
  return { contacts, invalid, total: contacts.reduce((n,c) => n + c.names.length, 0) };
}

export function invitationText(names: string[], link: string) {
  const title = names.length === 1 ? 'التلميذ' : names.length === 2 ? 'التلميذين' : 'التلاميذ';
  const students = names.map(name => '*' + name + '*').join(' و');
  return [
    'السلام عليكم ورحمة الله وبركاته،',
    'مرحبًا بكم، وليّ أمر ' + title + ' ' + students + ' 🌿',
    'ندعوكم للانضمام إلى مجموعة *أولياء أمور تلاميذ كُتّاب مسجد بوعكاز القديم* على واتساب، لتصلكم إعلانات الكُتّاب ومواعيد الأنشطة.',
    'اضغطوا هنا للانضمام إلى المجموعة\n' + link,
    'بارك الله فيكم.\n*إدارة كُتّاب مسجد بوعكاز القديم*',
  ].join('\n\n');
}

export function chatUrl(phone: string, names: string[], link: string) {
  const invite = groupInvite(link);
  return invite && /^[1-9]\d{7,14}$/.test(phone) && names.length && names.every(n => n.trim())
    ? 'https://wa.me/' + phone + '?text=' + encodeURIComponent(invitationText(names,invite)) : '';
}
