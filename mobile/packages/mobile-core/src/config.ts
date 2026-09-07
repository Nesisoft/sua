/** API base URL — override with EXPO_PUBLIC_API_URL (Expo public env var). */
export const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';

/**
 * Current Child Safety & Code of Conduct policy version. Must match the API's
 * POLICY_VERSION_CHILD_SAFETY; the server rejects a signature for any other
 * version and returns the correct one in the error message.
 */
export const CHILD_SAFETY_POLICY_VERSION =
  process.env.EXPO_PUBLIC_CHILD_SAFETY_VERSION ?? '2026-01-01';

