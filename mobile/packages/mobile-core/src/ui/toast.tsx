import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Portal, Snackbar } from 'react-native-paper';
import { colors } from '../theme';

/**
 * App-wide toast built on Paper's Snackbar. These are the prototype's flash
 * messages — "Session verified — funds released", "Log submitted — parent
 * notified", "Parent checked in — session open". Call `useToast().show(...)`.
 */
export type ToastTone = 'default' | 'success' | 'error';

interface ToastState {
  message: string;
  tone: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastApi {
  show: (message: string, opts?: { tone?: ToastTone; actionLabel?: string; onAction?: () => void }) => void;
  success: (message: string) => void;
  error: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const TONE_BG: Record<ToastTone, string> = {
  default: colors.ink,
  success: colors.brand,
  error: colors.danger,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [state, setState] = useState<ToastState>({ message: '', tone: 'default' });

  const show = useCallback<ToastApi['show']>((message, opts) => {
    setState({
      message,
      tone: opts?.tone ?? 'default',
      actionLabel: opts?.actionLabel,
      onAction: opts?.onAction,
    });
    setVisible(true);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (m) => show(m, { tone: 'success' }),
      error: (m) => show(m, { tone: 'error' }),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <Portal>
        <Snackbar
          visible={visible}
          onDismiss={() => setVisible(false)}
          duration={3200}
          style={[styles.snackbar, { backgroundColor: TONE_BG[state.tone] }]}
          action={
            state.actionLabel
              ? {
                  label: state.actionLabel,
                  textColor: colors.accentSoft,
                  onPress: () => state.onAction?.(),
                }
              : undefined
          }
        >
          {state.message}
        </Snackbar>
      </Portal>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within a ToastProvider (AppRoot)');
  return ctx;
}

const styles = StyleSheet.create({
  snackbar: {
    borderRadius: 14,
    marginBottom: 8,
  },
});
