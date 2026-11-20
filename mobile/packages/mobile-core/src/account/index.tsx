import { useState } from 'react';
import { View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useMutation } from '@tanstack/react-query';
import type { AccountDeletionBlocker } from '@sua/shared';
import { ApiError } from '../api/errors';
import { summariseExport } from '../compliance/data-export';
import { deliverDataExport } from '../compliance/deliver';
import { useApi, useAppKind, useAuth } from '../provider';
import { useToast } from '../ui/toast';
import { AlertNote, Button, ListRow, Muted } from '../ui';
import { colors, fonts } from '../theme';
import { money } from '../utils/format';

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

/**
 * Self-serve account deletion — required by Apple (5.1.1(v)) and Google Play.
 *
 * Two-step by design: a pre-flight explains any outstanding obligation (live
 * contract, unwithdrawn earnings, in-flight payout, open dispute) instead of
 * failing at the point of confirmation. Deletion itself is irreversible, so it
 * sits behind an explicit confirmation.
 *
 * Each blocker says WHO can clear it (`resolution`), because not all of them
 * are the person's to clear: a dispute the other party raised cannot be
 * withdrawn by them and nothing times it out, so "please resolve the following"
 * was asking the impossible while the admin erase path that CAN finish it went
 * unmentioned. A support-only blocker gets a route to Help instead.
 *
 * A hook rather than only a row, because three places start it: the Delete row,
 * withdrawing consent (decision 4B — withdrawing the Terms or Privacy Policy IS
 * closing the account) and the re-consent gate's "I don't agree" path, which
 * replaces the whole app and so cannot route anywhere.
 *
 * `onDeleted`/`onGetHelp` let the host navigate (mobile-core stays router-free).
 */
export function useAccountClosure({
  onDeleted,
  onGetHelp,
}: {
  onDeleted?: () => void;
  /** Route to the help screen. Without it a support-only blocker is a dead end. */
  onGetHelp?: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const logout = useAuth((s) => s.logout);
  const [open, setOpen] = useState(false);
  const [blockers, setBlockers] = useState<AccountDeletionBlocker[]>([]);

  const check = useMutation({
    mutationFn: () => api.checkAccountDeletion(),
    onSuccess: (res) => {
      setBlockers(res.blockers);
      setOpen(true);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteAccount(),
    onSuccess: async () => {
      setOpen(false);
      toast.success('Your account has been deleted');
      await logout();
      onDeleted?.();
    },
    onError: async (err) => {
      // A 409 means an obligation appeared between the pre-flight and confirming
      // (the server is the authority). Re-run the check so the dialog says why.
      if (err instanceof ApiError && err.status === 409) {
        try {
          setBlockers((await api.checkAccountDeletion()).blockers);
          toast.error('Your account can’t be deleted yet');
          return;
        } catch {
          // fall through to the generic message
        }
      }
      toast.error(messageOf(err));
    },
  });

  const canDelete = blockers.length === 0;
  const needsSupport = blockers.some((b) => b.resolution === 'support');
  const yoursToFix = blockers.some((b) => b.resolution === 'you');

  const dialog = (
    <Portal>
      <Dialog
        visible={open}
        onDismiss={() => setOpen(false)}
        style={{ borderRadius: 20, backgroundColor: colors.card }}
      >
        <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>
          {canDelete ? 'Delete your account?' : 'Not just yet'}
        </Dialog.Title>
        <Dialog.Content style={{ gap: 12 }}>
          {canDelete ? (
            <>
              <Muted>
                This permanently removes your personal details from Sua and signs you out. It can’t
                be undone.
              </Muted>
              <AlertNote tone="warn">
                For legal and financial reasons we keep a record of past payments and sessions, with
                your personal details removed.
              </AlertNote>
            </>
          ) : (
            <>
              <Muted>
                {needsSupport
                  ? 'We can’t delete your account automatically yet — but we can finish it for you.'
                  : yoursToFix
                    ? 'Please sort these out first, then come back:'
                    : 'Almost — this just needs a little more time:'}
              </Muted>
              <View style={{ gap: 8 }}>
                {blockers.map((b) => (
                  <AlertNote key={b.code} tone={b.resolution === 'you' ? 'warn' : 'info'}>
                    {b.code === 'wallet_balance' && b.amountMinor
                      ? `${b.message} (${money(b.amountMinor)})`
                      : b.message}
                  </AlertNote>
                ))}
              </View>
              {needsSupport ? (
                <Muted style={{ fontSize: 12 }}>
                  Your right to have your data deleted still stands — this only affects how it
                  happens.
                </Muted>
              ) : null}
            </>
          )}
        </Dialog.Content>
        <Dialog.Actions>
          <Button title="Cancel" tone="ghost" full={false} onPress={() => setOpen(false)} />
          {canDelete ? (
            <Button
              title="Delete forever"
              tone="danger"
              full={false}
              loading={remove.isPending}
              onPress={() => remove.mutate()}
            />
          ) : needsSupport && onGetHelp ? (
            <Button
              title="Get help"
              primary
              full={false}
              onPress={() => {
                setOpen(false);
                onGetHelp();
              }}
            />
          ) : null}
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );

  return { begin: () => check.mutate(), checking: check.isPending, dialog };
}

export function DeleteAccountRow({
  onDeleted,
  onGetHelp,
}: {
  onDeleted: () => void;
  onGetHelp?: () => void;
}) {
  const closure = useAccountClosure({ onDeleted, onGetHelp });
  return (
    <>
      <ListRow
        icon="delete-outline"
        iconTone="danger"
        title="Delete my account"
        subtitle="Permanently remove your personal data"
        right={
          <Button
            title="Delete"
            tone="danger"
            compact
            full={false}
            loading={closure.checking}
            onPress={closure.begin}
          />
        }
      />
      {closure.dialog}
    </>
  );
}

/**
 * Withdrawing consent to the Terms or Privacy Policy (decision 4B).
 *
 * Sua cannot run an account without them, so this explains that first and then
 * leads into closing the account — the same pre-flight and blockers as Delete.
 * A bare withdrawal used to lock the app behind the re-consent gate, whose only
 * exit was to accept again, so "withdraw" meant "lock yourself out"; the API now
 * refuses it and names this route.
 */
export function WithdrawConsentRow({
  onDeleted,
  onGetHelp,
}: {
  onDeleted: () => void;
  onGetHelp?: () => void;
}) {
  const app = useAppKind();
  const closure = useAccountClosure({ onDeleted, onGetHelp });
  const [explaining, setExplaining] = useState(false);

  return (
    <>
      <ListRow
        icon="hand-back-left-outline"
        iconTone="danger"
        title="Withdraw my consent"
        subtitle="To the Terms of Service and Privacy Policy"
        right={
          <Button
            title="Withdraw"
            tone="ghost"
            compact
            full={false}
            loading={closure.checking}
            onPress={() => setExplaining(true)}
          />
        }
      />
      <Portal>
        <Dialog
          visible={explaining}
          onDismiss={() => setExplaining(false)}
          style={{ borderRadius: 20, backgroundColor: colors.card }}
        >
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>
            Withdraw your consent?
          </Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <Muted>
              Sua can’t run your account without your agreement to the Terms of Service and Privacy
              Policy, so withdrawing it means closing your account.
            </Muted>
            <Muted>
              Your personal details are removed. Records of past payments and lessons are kept with
              your details taken out, because the law requires them.
            </Muted>
            {app === 'parent' ? (
              <AlertNote tone="info">
                To stop Sua holding one child’s details, remove that child on the Children screen
                instead.
              </AlertNote>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" full={false} onPress={() => setExplaining(false)} />
            <Button
              title="Continue to close my account"
              tone="danger"
              full={false}
              onPress={() => {
                setExplaining(false);
                closure.begin();
              }}
            />
          </Dialog.Actions>
        </Dialog>
      </Portal>
      {closure.dialog}
    </>
  );
}

/**
 * "Export my data" — the Act 843 right of access, actually delivered.
 *
 * Shared by both apps because the obligation is identical and the previous
 * per-app copies both fetched the export and then discarded it, reporting only
 * a count. The bytes go to the system share sheet so the person keeps them.
 */
export function DataExportRow() {
  const api = useApi();
  const toast = useToast();

  const run = useMutation({
    mutationFn: async () => {
      const data = await api.exportMyData();
      const delivery = await deliverDataExport(data);
      return { data, delivery };
    },
    onSuccess: ({ data, delivery }) => {
      const where =
        delivery.delivered === 'saved'
          ? `Saved as ${delivery.filename}`
          : `${delivery.filename} · ${summariseExport(data)}`;
      toast.success(where);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  return (
    <ListRow
      icon="download"
      iconTone="brandSoft"
      title="Export my data"
      subtitle="Save everything Sua holds about you as a file"
      right={
        <Button
          title="Export"
          tone="ghost"
          compact
          full={false}
          loading={run.isPending}
          onPress={() => run.mutate()}
        />
      }
    />
  );
}
