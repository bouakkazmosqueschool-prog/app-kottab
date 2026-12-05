function compactNumber(input?: string) {
  return input?.trim()
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16))
    .replace(/[\s().-]/g, '');
}

export function whatsAppNumber(input?: string): string | undefined {
  const compact = compactNumber(input);
  if (!compact) return;
  if (/^0[567]\d{8}$/.test(compact)) return `212${compact.slice(1)}`;
  const international = compact.replace(/^(?:\+|00)/, '');
  if (international.startsWith('212')) return /^212[567]\d{8}$/.test(international) ? international : undefined;
  if (international !== compact && /^[1-9]\d{7,14}$/.test(international)) return international;
}

export function displayWhatsAppNumber(phone?: string | null, whatsApp?: string | null): string | undefined {
  const number = whatsApp?.trim();
  if (!number) return;
  const international = whatsAppNumber(number);
  if (phone?.trim()
    && (whatsAppNumber(phone) ?? compactNumber(phone)) === (international ?? compactNumber(number))) return;
  return localWhatsAppNumber(number);
}

export function localWhatsAppNumber(value: string): string {
  const international = whatsAppNumber(value);
  return international && /^212[67]\d{8}$/.test(international) ? `0${international.slice(3)}` : value;
}

export function parentWhatsAppLink(
  number: string | undefined,
  publicUrl: string,
  notice?: { message: string; studentName: string },
): string | undefined {
  const recipient = whatsAppNumber(number);
  if (!recipient || !publicUrl) return;
  const tracking = `يمكنكم متابعة تقدّم التلميذ عبر هذا الرابط: ${publicUrl}`;
  const remark = notice?.message.trim();
  const name = notice?.studentName.trim().replace(/\s+/g, ' ');
  const message = remark
    ? ['السلام عليكم،', name && `الطالب: ${name}`, `رسالة من الكُتّاب:\n${remark}`, tracking].filter(Boolean).join('\n\n')
    : `السلام عليكم، ${tracking}`;
  return `https://wa.me/${recipient}?text=${encodeURIComponent(message)}`;
}
