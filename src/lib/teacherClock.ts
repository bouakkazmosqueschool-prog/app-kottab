export const CLOCK_ACCOUNT = { name: 'تسجيل حضور', email: 'attendance-kiosk@kottab.local' };
export const CLOCK_PATH = '/teacher-clock';

export const CLOCK_ACTIONS = {
  arrive: 'تسجيل الوصول',
  break_start: 'بدء الاستراحة',
  break_end: 'العودة من الاستراحة',
  depart: 'تسجيل الانصراف',
} as const;
export type ClockAction = keyof typeof CLOCK_ACTIONS;

const zone = 'Africa/Casablanca';
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const clockDay = (now = new Date()) => dateFormat.format(now);
export const clockTime = (timestamp: string | null) => timestamp ? timeFormat.format(new Date(timestamp)) : '—';

export function normalizeClockPin(pin: string) {
  return pin.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16));
}
