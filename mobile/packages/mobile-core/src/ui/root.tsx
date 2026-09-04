import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PaperProvider } from 'react-native-paper';
import { SuaProvider } from '../provider';
import type { Runtime } from '../runtime';
import { getPaperTheme, suaPaperIcon } from '../theme/paper';
import { ToastProvider } from './toast';
import { DialogProvider } from './dialog';

/**
 * Single root wrapper for both apps. Composes, outside-in:
 *   SafeAreaProvider → PaperProvider (Sua MD3 theme + icon) → SuaProvider
 *   (API client, auth store, query cache) → Toast (Snackbar) → Dialog (modal).
 * Paper sits above SuaProvider so its Portal host backs our toasts + dialogs.
 */
export function AppRoot({ runtime, children }: { runtime: Runtime; children: ReactNode }) {
  return (
    <SafeAreaProvider>
      <PaperProvider theme={getPaperTheme()} settings={{ icon: suaPaperIcon }}>
        <SuaProvider runtime={runtime}>
          <ToastProvider>
            <DialogProvider>{children}</DialogProvider>
          </ToastProvider>
        </SuaProvider>
      </PaperProvider>
    </SafeAreaProvider>
  );
}
