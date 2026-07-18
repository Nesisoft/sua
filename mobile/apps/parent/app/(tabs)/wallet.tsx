import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  AlertNote,
  Card,
  EmptyState,
  GreenHeader,
  Icon,
  IconTile,
  ListRow,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  colors,
  money,
  styles,
  useBookings,
} from '@sua/mobile-core';
import type { BookingDto } from '@sua/shared';

export default function Wallet() {
  const router = useRouter();
  const bookings = useBookings();

  const all = bookings.data ?? [];
  const active = all.filter(isLive);
  const past = all.filter((b) => !isLive(b));

  return (
    <Screen header={<GreenHeader title="Wallet" subtitle="Escrow protected" />}>
      <AlertNote tone="info" icon="shield-check">
        Your money is held in escrow and released to the teacher only after each session is verified.
      </AlertNote>

      <Card onPress={() => router.push('/disputes')}>
        <ListRow icon="scale-balance" iconTone="brandSoft" title="Disputes & refunds" subtitle="Report or track a session issue" onPress={() => router.push('/disputes')} />
      </Card>

      {bookings.isLoading && <Loading />}
      {bookings.data && bookings.data.length === 0 && (
        <>
          <SectionTitle>Your bookings</SectionTitle>
          <EmptyState icon="receipt-text-outline" text="No bookings yet. Book a tutor and your escrow activity shows here." />
        </>
      )}

      {active.length > 0 && (
        <>
          <SectionTitle>Active bookings</SectionTitle>
          {active.map((b) => (
            <BookingCard key={b.id} b={b} onPress={() => router.push(`/booking/detail/${b.id}`)} />
          ))}
        </>
      )}

      {past.length > 0 && (
        <>
          <SectionTitle>Past &amp; cancelled</SectionTitle>
          {past.map((b) => (
            <BookingCard key={b.id} b={b} onPress={() => router.push(`/booking/detail/${b.id}`)} />
          ))}
        </>
      )}
    </Screen>
  );
}

const RESUMABLE = ['draft', 'payment_pending'];
/** A booking that is no longer in play — its own status or its contract has ended. */
const TERMINAL_BOOKING = ['cancelled', 'expired'];
const TERMINAL_CONTRACT = ['suspended', 'cancelled', 'completed'];

function isLive(b: BookingDto): boolean {
  if (TERMINAL_BOOKING.includes(b.status)) return false;
  if (b.contractStatus && TERMINAL_CONTRACT.includes(b.contractStatus)) return false;
  return true;
}

function BookingCard({ b, onPress }: { b: BookingDto; onPress: () => void }) {
  const needsPayment = RESUMABLE.includes(b.status);
  return (
    <Card onPress={onPress} tone={needsPayment ? 'accent' : 'plain'} style={{ gap: needsPayment ? 10 : 0 }}>
      <View style={styles.row}>
        <IconTile icon="receipt-text-outline" tone="brandSoft" />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.h3}>Booking · {money(b.estimatedTotalMinor, b.currency)}/mo est.</Text>
          <Muted>Booking fee {money(b.bookingFeeMinor, b.currency)} · {new Date(b.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</Muted>
        </View>
        <StatusBadge status={b.contractStatus ?? b.status} />
        <Icon name="chevron-right" size={20} color={colors.faint} />
      </View>
      {needsPayment && (
        <View style={styles.row}>
          <Icon name="progress-clock" size={16} color={colors.warn} />
          <Muted style={{ color: colors.warn, flex: 1 }}>Not finished — tap to complete payment.</Muted>
        </View>
      )}
    </Card>
  );
}
