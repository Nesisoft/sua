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

/** Real device storage — Keychain/Keystore via expo-secure-store. */
export const secureTokenStorage: TokenStorage = {
  async load() {
    const raw = await SecureStore.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as PersistedSession) : null;
  },
  async save(session) {
    await SecureStore.setItemAsync(KEY, JSON.stringify(session));
  },
  async clear() {
    await SecureStore.deleteItemAsync(KEY);
  },
};

/** In-memory fallback (web/preview/tests). */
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
