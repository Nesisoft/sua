/**
 * Redact a phone number for logs. Keeps the country/prefix and the last three
 * digits so a support engineer can correlate a report to a log line without the
 * full MSISDN landing in log storage (Act 843 data minimisation).
 */
export function maskPhone(phone: string): string {
  return phone.length <= 4 ? '***' : `${phone.slice(0, 4)}****${phone.slice(-3)}`;
}
