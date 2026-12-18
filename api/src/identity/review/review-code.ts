/**
 * Why a configured store-review code would be refused, or null when it is usable.
 *
 * Refused codes are IGNORED (review sign-in stays off) with a warning at boot,
 * never fatal: taking the API down over a demo-account setting would stop every
 * real user signing in.
 */
export function reviewCodeIssue(code: string, otpLength: number): string | null {
  if (code === '') return null;
  if (!/^\d+$/.test(code)) return 'APP_REVIEW_CODE must be digits only.';
  if (code.length !== otpLength) {
    return `APP_REVIEW_CODE must be exactly ${otpLength} digits, the length of every other sign-in code.`;
  }
  if (/^(\d)\1+$/.test(code)) return 'APP_REVIEW_CODE must not repeat one digit.';
  const ascending = '01234567890123456789';
  const descending = '98765432109876543210';
  if (ascending.includes(code) || descending.includes(code)) {
    return 'APP_REVIEW_CODE must not be a run of consecutive digits.';
  }
  return null;
}
