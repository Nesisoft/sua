import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/** Persisted auth material. Abstracted so screens/tests don't touch the device. */
export interface TokenStorage {
  load(): Promise<PersistedSession | null>;
  save(session: PersistedSession): Promise<void>;
  clear(): Promise<void>;
  /** Lightweight boolean flags (e.g. the first-run welcome carousel). */
  getFlag(key: string): Promise<boolean>;
  setFlag(key: string): Promise<void>;
}

export interface PersistedSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  role: string;
}

const KEY = 'sua.session';
const FLAG_PREFIX = 'sua.flag.';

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
  async getFlag(key) {
    const k = FLAG_PREFIX + key;
    if (Platform.OS === 'web') return globalThis.localStorage?.getItem(k) === '1';
    return (await SecureStore.getItemAsync(k)) === '1';
  },
  async setFlag(key) {
    const k = FLAG_PREFIX + key;
    if (Platform.OS === 'web') {
      globalThis.localStorage?.setItem(k, '1');
      return;
    }
    await SecureStore.setItemAsync(k, '1');
  },
};

/** In-memory fallback (tests). */
export function memoryTokenStorage(): TokenStorage {
  let value: PersistedSession | null = null;
  const flags = new Set<string>();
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
    async getFlag(key) {
      return flags.has(key);
    },
    async setFlag(key) {
      flags.add(key);
    },
  };
}
