import { router } from 'expo-router';
import { View } from 'react-native';
import { refundReasonLabel } from '@sua/shared';
import {
  AlertNote,
  Badge,
  Button,
  Card,
  EmptyState,
  GreenHeader,
  Muted,
  Screen,
  SkeletonCard,
  loadState,
  money,
  useMyRefunds,
} from '@sua/mobile-core';

/**
 * Money Sua owes this family back.
 *
 * The `refund_owed` notification says "open the app to see the amount" — it
 * shipped with the refunds worklist and there was no screen behind it, so the
 * only thing a parent could do was take our word for it.
 */
export default function Refunds() {
  const refunds = useMyRefunds();
  const state = loadState(refunds);
  const rows = refunds.data ?? [];
  const inFlight = rows.filter((r) => r.status !== 'success' && r.status !== 'failed');
  const stuck = rows.filter((r) => r.status === 'failed');

  return (
    <Screen header={<GreenHeader title="Refunds" onBack={() => router.back()} compact />}>
      {state === 'loading' ? (
        <SkeletonCard />
      ) : state === 'error' ? (
        <Card>
          <Muted>We couldn’t load your refunds just now.</Muted>
          <Button title="Try again" tone="ghost" onPress={() => void refunds.refetch()} />
        </Card>
      ) : rows.length === 0 ? (
        <EmptyState text="No refunds are owed to you." />
      ) : (
        <View style={{ gap: 12 }}>
          {/* A refund ops could not send is NOT "on its way" — telling the family
              to sit tight would leave real money stranded with nobody chasing it. */}
          {stuck.length > 0 ? (
            <AlertNote tone="warn" icon="alert-circle">
              We couldn’t send {stuck.length === 1 ? 'a refund' : 'some refunds'} to your
              mobile money. Check the number on your profile, then get in touch so we can
              retry it.
            </AlertNote>
          ) : null}
          {inFlight.length > 0 ? (
            <Muted>
              Our team sends refunds to your mobile money by hand, so they can take a
              day or two. You do not need to do anything.
            </Muted>
          ) : null}
          {rows.map((r) => (
            <Card key={r.id} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Muted style={{ flex: 1 }}>{refundReasonLabel(r.reason)}</Muted>
                <Badge label={statusLabel(r.status)} tone={statusTone(r.status)} />
              </View>
              <Muted style={{ fontSize: 22 }}>{money(r.amountMinor)}</Muted>
              {r.paidRef ? <Muted>Reference {r.paidRef}</Muted> : null}
            </Card>
          ))}
          <Button title="Get help with a refund" tone="ghost" onPress={() => router.push('/help')} />
        </View>
      )}
    </Screen>
  );
}

function statusLabel(status: string): string {
  if (status === 'success') return 'Sent';
  if (status === 'failed') return 'Couldn’t send';
  return 'On its way';
}

function statusTone(status: string): 'brand' | 'accent' | 'neutral' {
  if (status === 'success') return 'brand';
  if (status === 'failed') return 'neutral';
  return 'accent';
}
