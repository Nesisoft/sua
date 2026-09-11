import type { DataExportDto } from '@sua/shared';

/**
 * Naming and serialising a DSAR export. Kept free of React Native so the rules
 * that decide what the person actually receives can be unit-tested.
 */

/** The file a data subject gets, dated by the export itself rather than the device clock. */
export function exportFilename(generatedAt: string, now: Date = new Date()): string {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(generatedAt)?.[0] ?? now.toISOString().slice(0, 10);
  return `sua-data-export-${day}.json`;
}

/**
 * Pretty-printed, because the recipient is a person exercising a legal right,
 * not a machine — a wall of minified JSON is technically a disclosure and
 * practically not one.
 */
export function serializeExport(data: DataExportDto): string {
  return JSON.stringify(data, null, 2);
}

/** A one-line summary of the export, for the confirmation the user sees. */
export function summariseExport(data: DataExportDto): string {
  const parts = [
    countPhrase(data.consents.length, 'consent'),
    countPhrase(data.sessions.length, 'session'),
    countPhrase(data.payments.length, 'payment'),
  ];
  return parts.join(' · ');
}

function countPhrase(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}
