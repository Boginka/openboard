// Dates are local calendar days as `YYYY-MM-DD`, like the core's.

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function toDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function iso(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function todayIso(): string {
  return iso(new Date());
}

export function addDays(value: string, days: number): string {
  const d = toDate(value);
  d.setDate(d.getDate() + days);
  return iso(d);
}

/// Whole days from `a` to `b`.
export function daysBetween(a: string, b: string): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
}

export function isWeekend(value: string): boolean {
  const day = toDate(value).getDay();
  return day === 0 || day === 6;
}

/// Working days from `start` to `end`, both included.
export function workingDaysBetween(start: string, end: string): number {
  let count = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) if (!isWeekend(d)) count++;
  return count;
}

/// "Mon 11 Jan"
export function short(value: string): string {
  const d = toDate(value);
  return `${DOW[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/// "Monday, 11 January"
export function long(value: string): string {
  const d = toDate(value);
  return `${LONG_DOW[d.getDay()]}, ${d.getDate()} ${LONG_MONTHS[d.getMonth()]}`;
}

export function dow(value: string): string {
  return DOW[toDate(value).getDay()];
}

export function dayNum(value: string): number {
  return toDate(value).getDate();
}

export function monthShort(value: string): string {
  return MONTHS[toDate(value).getMonth()];
}

/// "Today", "Tomorrow", "Yesterday", "in 3 days", or a short date.
export function relative(value: string, today: string): string {
  const diff = daysBetween(today, value);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return `in ${diff} days`;
  if (diff < -1 && diff > -7) return `${-diff} days ago`;
  return short(value);
}

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export const DAY_MINUTES = 480;

/// 960 → "2d", 90 → "1h 30m"
export function formatEstimate(minutes: number | null | undefined): string {
  if (!minutes) return '';
  if (minutes >= DAY_MINUTES && minutes % (DAY_MINUTES / 2) === 0) return `${minutes / DAY_MINUTES}d`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/// "2d", "3h", "45m", "1.5d", "1h30m" → minutes; null when it doesn't read.
export function parseEstimate(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  const re = /(\d+(?:[.,]\d+)?)(w|d|h|min|m)/g;
  let total = 0;
  let consumed = 0;
  for (const match of t.matchAll(re)) {
    const n = parseFloat(match[1].replace(',', '.'));
    const unit = { w: 5 * DAY_MINUTES, d: DAY_MINUTES, h: 60, min: 1, m: 1 }[match[2]] ?? 0;
    total += n * unit;
    consumed += match[0].length;
  }
  return consumed === t.length && total > 0 ? Math.round(total) : null;
}
