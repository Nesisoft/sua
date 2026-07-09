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
  if (/approved|paid|settled|resolved|success|active|contract_created|matched/.test(status)) return 'success';
  if (/pending|processing|matching|open|under_review|investigating|proposed|requested|documents_submitted|evidence_gathering/.test(status)) return 'warning';
  if (/rejected|failed|cancelled|refunded|reversed|disputed|suspended|deactivated/.test(status)) return 'destructive';
  return 'secondary';
}
