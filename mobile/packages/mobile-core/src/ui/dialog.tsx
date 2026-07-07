import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog, Portal, Text } from 'react-native-paper';
import { colors, fonts } from '../theme';

/**
 * Promise-based confirmation modal on Paper's Dialog. `const ok = await
 * confirm({ title, message, danger })`. Used for destructive/attention actions
 * (withdraw to MoMo, report no-access, sign out).
 */
export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function DialogProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [opts, setOpts] = useState<ConfirmOptions>({ title: '' });
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const settle = useCallback((value: boolean) => {
    setVisible(false);
    resolver.current?.(value);
    resolver.current = null;
  }, []);

  const confirm = useCallback<ConfirmFn>((next) => {
    setOpts(next);
    setVisible(true);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const value = useMemo(() => confirm, [confirm]);

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <Portal>
        <Dialog visible={visible} onDismiss={() => settle(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>{opts.title}</Dialog.Title>
          {opts.message ? (
            <Dialog.Content>
              <Text style={{ fontFamily: fonts.body, color: colors.inkSoft, fontSize: 15, lineHeight: 22 }}>
                {opts.message}
              </Text>
            </Dialog.Content>
          ) : null}
          <Dialog.Actions>
            <Button onPress={() => settle(false)} textColor={colors.muted} labelStyle={{ fontFamily: fonts.semibold }}>
              {opts.cancelLabel ?? 'Cancel'}
            </Button>
            <Button
              onPress={() => settle(true)}
              textColor={opts.danger ? colors.danger : colors.brand}
              labelStyle={{ fontFamily: fonts.semibold }}
            >
              {opts.confirmLabel ?? 'Confirm'}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used within a DialogProvider (AppRoot)');
  return ctx;
}
