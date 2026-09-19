/** API base URL — override with EXPO_PUBLIC_API_URL (Expo public env var). */
export const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';

// CHILD_SAFETY_POLICY_VERSION used to live here, baked into the bundle from an
// EXPO_PUBLIC_* var. It is gone deliberately: the version to sign now comes from
// GET /policies/child_safety, so bumping POLICY_VERSION_CHILD_SAFETY no longer
// needs a store release before any tutor can re-sign.

