import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/** Persisted auth material. Abstracted so screens/tests don't touch the device. */
export interface TokenStorage {
  load(): Promise<PersistedSession | null>;
  save(session: PersistedSession): Promise<void>;
  clear(): Promise<void>;
}

export interface PersistedSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  role: string;
}

const KEY = 'sua.session';

/**
 * Device token storage. Uses the Keychain/Keystore via expo-secure-store on
 * native; falls back to localStorage on web (expo-secure-store is unavailable
 * there) so the same store works across platforms without hanging on launch.
 */
export const secureTokenStorage: TokenStorage = {
  async load() {
    if (Platform.OS === 'web') {
      const raw = globalThis.localStorage?.getItem(KEY) ?? null;
      return raw ? (JSON.parse(raw) as PersistedSession) : null;
    }
    const raw = await SecureStore.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as PersistedSession) : null;
  },
  async save(session) {
    const value = JSON.stringify(session);
    if (Platform.OS === 'web') {
      globalThis.localStorage?.setItem(KEY, value);
      return;
    }
    await SecureStore.setItemAsync(KEY, value);
  },
  async clear() {
    if (Platform.OS === 'web') {
      globalThis.localStorage?.removeItem(KEY);
      return;
    }
    await SecureStore.deleteItemAsync(KEY);
  },
};

/** In-memory fallback (tests). */
export function memoryTokenStorage(): TokenStorage {
  let value: PersistedSession | null = null;
  return {
    async load() {
      return value;
    },
    async save(s) {
      value = s;
    },
    async clear() {
      value = null;
    },
  };
}
