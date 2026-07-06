import { API_BASE_URL, createRuntime, secureTokenStorage } from '@sua/mobile-core';

/** Single app-wide client runtime (API client + auth store + query cache). */
export const runtime = createRuntime(API_BASE_URL, secureTokenStorage);
