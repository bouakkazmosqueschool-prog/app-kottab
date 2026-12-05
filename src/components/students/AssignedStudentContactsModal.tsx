import { useState, type FormEvent } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { localWhatsAppNumber, whatsAppNumber } from '../../lib/whatsApp';
import { Button } from '../ui/Primitives';
import { FormField, TextInput } from '../ui/Field';
import { Modal } from '../ui/Modal';

export function AssignedStudentContactsModal({
  studentId, initialPhone, initialWhatsApp, onClose, onSaved,
}: {
  studentId: string;
  initialPhone: string | null;
  initialWhatsApp: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [original] = useState({
    phone: initialPhone ?? '',
    whatsApp: initialWhatsApp === null ? null : localWhatsAppNumber(initialWhatsApp),
  });
  const [phone, setPhone] = useState(original.phone);
  const [override, setOverride] = useState(original.whatsApp);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError('');
    const nextPhone = phone.trim();
    const nextOverride = override?.trim() ?? '';
    const phoneChanged = nextPhone !== original.phone;
    const whatsAppChanged = nextOverride !== (original.whatsApp ?? '');
    const number = whatsAppNumber(nextOverride);
    if (whatsAppChanged && nextOverride && nextOverride !== nextPhone && !number) {
      setError('أدخل رقم واتساب مغربيًا صالحًا أو رقمًا بصيغة دولية.');
      return;
    }
    if (!phoneChanged && !whatsAppChanged) { onClose(); return; }
    setSaving(true);
    try {
      const { data, error: saveError } = await supabase.functions.invoke<{ saved: boolean }>('assigned-student-contacts', {
        body: {
          action: 'update', studentId,
          ...(phoneChanged ? { phone: nextPhone } : {}),
          ...(whatsAppChanged ? {
            whatsApp: number && number !== whatsAppNumber(nextPhone) ? `+${number}` : '',
          } : {}),
        },
      });
      if (saveError || !data?.saved) setError('تعذّر حفظ الأرقام. تحقّق من الأرقام ومن أن الطالب لا يزال مسندًا إليك.');
      else onSaved();
    } catch {
      setError('تعذّر حفظ الأرقام. حاول مرة أخرى.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={saving ? () => {} : onClose} title="تعديل أرقام التواصل" size="sm">
      <form className="flex flex-col gap-4" onSubmit={save}>
        <FormField label="رقم الهاتف" htmlFor="assigned-contact-phone">
          <TextInput id="assigned-contact-phone" dir="ltr" type="tel" maxLength={48}
            value={phone} disabled={saving} onChange={(event) => setPhone(event.target.value)} />
        </FormField>
        <FormField label="رقم واتساب" htmlFor="assigned-contact-whatsapp" hint="اتركه فارغًا لاستخدام رقم الهاتف.">
          <TextInput id="assigned-contact-whatsapp" dir="ltr" type="tel" maxLength={48}
            value={override ?? localWhatsAppNumber(phone)} disabled={saving} onChange={(event) => setOverride(event.target.value)} />
        </FormField>
        {error && <p role="alert" className="text-sm text-clay">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>إلغاء</Button>
          <Button type="submit" disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ'}</Button>
        </div>
      </form>
    </Modal>
  );
}
