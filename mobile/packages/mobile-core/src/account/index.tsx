import { useState } from 'react';
import { View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useMutation } from '@tanstack/react-query';
import type { AccountDeletionBlocker } from '@sua/shared';
import { ApiError } from '../api/errors';
import { summariseExport } from '../compliance/data-export';
import { deliverDataExport } from '../compliance/deliver';
import { useApi, useAuth } from '../provider';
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
 * sits behind an explicit typed confirmation.
 *
 * Each blocker now says WHO can clear it (`resolution`), because not all of them
 * are the person's to clear: a dispute the other party raised cannot be
 * withdrawn by them and nothing times it out, so "please resolve the following"
 * was asking the impossible while the admin erase path that CAN finish it went
 * unmentioned. A support-only blocker gets a route to Help instead.
 *
 * `onDeleted`/`onGetHelp` let the host app navigate (mobile-core stays
 * router-free).
 */
export function DeleteAccountRow({
  onDeleted,
  onGetHelp,
}: {
  onDeleted: () => void;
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
      onDeleted();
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
            loading={check.isPending}
            onPress={() => check.mutate()}
          />
        }
      />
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
                {/*
                  Not every blocker is the person's to clear. Withdrawing a dispute
                  is raiser-only and nothing times one out, so a dispute the other
                  party opened blocks deletion indefinitely — telling them to
                  "resolve the following" was asking the impossible, and the admin
                  erase path that CAN finish it was never mentioned anywhere.
                */}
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
