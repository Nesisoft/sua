import { API_BASE_URL, createRuntime, secureTokenStorage } from '@sua/mobile-core';

/**
 * Single app-wide client runtime (API client + auth store + query cache).
 *
 * The 'teacher' app identity is passed to the shared core so sign-in is restricted to
 * tutor accounts — a parent's number is rejected here and told to use the Sua
 * Parent app instead (and the server enforces the same rule).
 */
export const runtime = createRuntime(API_BASE_URL, secureTokenStorage, 'teacher');
