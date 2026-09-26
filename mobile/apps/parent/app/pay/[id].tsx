import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  AlertNote,
  Button,
  Card,
  GreenHeader,
  IconTile,
  Muted,
  Screen,
  SkeletonCard,
  humanize,
  money,
  qk,
  styles,
  useApi,
  useAuth,
  useToast,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

/**
 * Where the parent lands after paying on the gateway's hosted page.
 *
 * The gateway returns their browser to `<PAYMENT_RETURN_BASE>/pay/<paymentId>`,
 * which hands off to `suaparent://pay/<paymentId>` — this screen. It re-verifies
 * the charge with the parent's OWN token (`POST /me/payments/:id/reconcile`),
 * which is the same call "I've paid — re-check" has always made; the difference
 * is that nobody has to find it.
 *
 * Arriving here is NOT evidence of payment — a browser can be pointed anywhere,
 * and the gateway redirects on abandon too. The verify is what decides, so
 * "not confirmed" is an ordinary outcome here, not an error.
 */
export default function PaymentReturn() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  // A deep link can open the app cold, before the stored session is read. Acting
  // on `session` while it is still null would bounce a signed-in parent to the
  // login screen and lose the return entirely.
  const hydrated = useAuth((s) => s.hydrated);
  const session = useAuth((s) => s.session);
  const [done, setDone] = useState<{ settled: boolean; status: string } | null>(null);
  const ran = useRef(false);

  const check = useMutation({
    mutationFn: () => api.reconcilePayment(id),
    onSuccess: async (res) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.payments }),
        qc.invalidateQueries({ queryKey: qk.bookings }),
        qc.invalidateQueries({ queryKey: qk.wallet }),
        qc.invalidateQueries({ queryKey: qk.parentProfile }),
        qc.invalidateQueries({ queryKey: qk.sessions }),
      ]);
      setDone({ settled: res.settled, status: res.status });
      if (res.status === 'success') {
        toast.success(`Payment of ${money(res.amountMinor)} confirmed — thank you!`);
        // Escrow funding has no booking to return to, so the wallet (where the
        // arrangements and what they owe live) is the right home for it.
        router.replace(res.bookingId ? `/booking/detail/${res.bookingId}` : '/(tabs)/wallet');
      }
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const { mutate } = check;
  useEffect(() => {
    if (!hydrated || !session || !id || ran.current) return;
    ran.current = true;
    mutate();
  }, [hydrated, session, id, mutate]);

  const header = <GreenHeader title="Confirming payment" onBack={() => router.replace('/(tabs)')} compact />;

  if (!hydrated) {
    return (
      <Screen header={header}>
        <SkeletonCard />
      </Screen>
    );
  }

  if (!session) {
    return (
      <Screen header={header}>
        <AlertNote tone="info" icon="information-outline">
          Sign in to confirm your payment. Nothing is lost — we check every charge with the payment
          provider, and your booking will be waiting.
        </AlertNote>
        <Button title="Sign in" primary onPress={() => router.replace('/(auth)/login')} />
      </Screen>
    );
  }

  return (
    <Screen header={header}>
      <Card tone="brand" style={{ gap: 12 }}>
        <View style={styles.row}>
          <IconTile icon={done?.settled ? 'check-circle-outline' : 'lock'} tone="brand" />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.h3}>
              {check.isPending ? 'Checking with the payment provider…' : done ? 'Checked' : 'Payment'}
            </Text>
            <Muted>
              {check.isPending
                ? 'This takes a moment.'
                : done
                  ? `The payment provider reports this payment as ${humanize(done.status)}.`
                  : 'We could not check this payment.'}
            </Muted>
          </View>
        </View>
        {!check.isPending && (
          <Button
            title="Check again"
            primary
            icon="refresh"
            loading={check.isPending}
            onPress={() => mutate()}
          />
        )}
      </Card>

      {!check.isPending && done && done.status !== 'success' && (
        <AlertNote tone="warn" icon="alert-outline">
          If you completed the payment, give it a moment and check again. If you didn’t, you can
          finish it from the booking — nothing has been taken.
        </AlertNote>
      )}

      <Button title="Go to my bookings" tone="ghost" icon="chevron-right" onPress={() => router.replace('/(tabs)/wallet')} />
    </Screen>
  );
}
