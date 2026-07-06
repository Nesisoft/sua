import { formatMinor } from '@sua/shared';

/** Warm Ghanaian greeting used on the home screen. */
export function greeting(name: string): string {
  return `Akwaaba, ${name}`;
}

/** Money in major units, e.g. money(8500) === 'GH₵85.00'. Reuses shared money utils. */
export function money(amountMinor: number, currency = 'GHS'): string {
  return formatMinor(amountMinor, currency);
}

/** Short, human date/time for sessions, e.g. 'Wed 6 Jan, 16:00'. */
export function shortDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Relative-ish day label for lists. */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

export function titleCase(value: string): string {
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
