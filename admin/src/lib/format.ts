import { formatMinor, type TeacherVerifStatus } from '@sua/shared';

export function money(minor: number, currency = 'GHS'): string {
  return formatMinor(minor, currency);
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function humanize(value: string): string {
  return value.replace(/_/g, ' ');
}

/** Human-readable duration from a number of seconds (s / m / h / d). */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)}h`;
  return `${(seconds / 86400).toFixed(1)}d`;
}

/** A 0..1 ratio as a percentage string. */
export function percent(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

/** Percent string (e.g. "15" or "15.5") → basis points (1500 / 1550). */
export function pctToBps(pct: string): number {
  return Math.round(Number(pct || '0') * 100);
}

/** Basis points (1500) → percent string ("15"). */
export function bpsToPct(bps: number): string {
  return String(bps / 100);
}

/**
 * A cedi amount as typed ("1,250.50", "60", "0.5") → pesewas, or `null` when it is
 * not a plain amount. Strict on purpose: `parseFloat` reads "12abc" as 12 and
 * "1.2.3" as 1.2, and on a money field a misread is worse than a refusal.
 * Separators must be in the right places, and at most two decimals.
 */
export function ghsToMinor(text: string): number | null {
  const t = text.trim();
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ''] = t.replace(/,/g, '').split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}

type BadgeVariant = 'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'gold' | 'outline';

const VERIF_VARIANT: Record<TeacherVerifStatus, BadgeVariant> = {
  registered: 'secondary',
  documents_submitted: 'warning',
  under_review: 'warning',
  more_info_required: 'warning',
  approved: 'success',
  rejected: 'destructive',
};

export function verifVariant(status: TeacherVerifStatus): BadgeVariant {
  return VERIF_VARIANT[status] ?? 'secondary';
}

/** Safeguarding severity → badge variant. */
export function severityVariant(severity: string): BadgeVariant {
  return severity === 'senior_escalation' ? 'destructive' : 'warning';
}

/** Generic status → badge variant, for money/dispute/case statuses. */
export function statusVariant(status: string): BadgeVariant {
  if (/approved|paid|settled|resolved|success|active|trial|completed|contract_created|matched/.test(status)) return 'success';
  if (/pending|processing|matching|open|under_review|investigating|proposed|requested|documents_submitted|evidence_gathering/.test(status)) return 'warning';
  if (/rejected|failed|cancelled|refunded|reversed|disputed|suspended|deactivated/.test(status)) return 'destructive';
  return 'secondary';
}
