import { Platform } from 'react-native';
import type { AuthApp } from '@sua/shared';
import type { SavedCacheStore } from './persist';

/**
 * Where the saved copy of the app's data lives (see `query/persist.ts`).
 *
 * On a phone it is a file in the app's CACHE directory, chosen on purpose:
 *  - neither Android's Auto Backup nor an iCloud backup copies that directory,
 *    so the copy never leaves the phone;
 *  - the system may delete it when storage runs low, which costs nothing but
 *    one slower launch.
 *
 * `expo-file-system` is imported lazily, like the uploader does, so nothing
 * native loads before the first launch actually reads the copy.
 *
 * On web (development only) it is a localStorage entry.
 */
export function deviceCacheStore(app: AuthApp): SavedCacheStore {
  const name = `sua-${app}-saved-queries.json`;

  if (Platform.OS === 'web') {
    const key = `sua.saved-queries.${app}`;
    return {
      async read() {
        return globalThis.localStorage?.getItem(key) ?? null;
      },
      async write(value) {
        globalThis.localStorage?.setItem(key, value);
      },
      async remove() {
        globalThis.localStorage?.removeItem(key);
      },
    };
  }

  const file = async () => {
    const { File, Paths } = await import('expo-file-system');
    return new File(Paths.cache, name);
  };
  return {
    async read() {
      const f = await file();
      return f.exists ? f.text() : null;
    },
    async write(value) {
      const f = await file();
      if (!f.exists) f.create();
      await f.write(value);
    },
    async remove() {
      const f = await file();
      if (f.exists) f.delete();
    },
  };
}
