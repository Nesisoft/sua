import { Text, View } from 'react-native';
import {
  AlertNote,
  Card,
  EmptyState,
  GreenHeader,
  IconTile,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  money,
  styles,
  useBookings,
} from '@sua/mobile-core';
import type { BookingDto } from '@sua/shared';

export default function Wallet() {
  const bookings = useBookings();

  return (
    <Screen header={<GreenHeader title="Wallet" subtitle="Escrow protected" />}>
      <AlertNote tone="info" icon="shield-check">
        Your money is held in escrow and released to the teacher only after each session is verified.
      </AlertNote>

      <SectionTitle>Your bookings</SectionTitle>
      {bookings.isLoading && <Loading />}
      {bookings.data && bookings.data.length === 0 && (
        <EmptyState icon="receipt-text-outline" text="No bookings yet. Book a tutor and your escrow activity shows here." />
      )}
      {bookings.data?.map((b) => (
        <BookingCard key={b.id} b={b} />
      ))}
    </Screen>
  );
}

function BookingCard({ b }: { b: BookingDto }) {
  return (
    <Card>
      <View style={styles.row}>
        <IconTile icon="receipt-text-outline" tone="brandSoft" />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.h3}>Booking · {money(b.estimatedTotalMinor, b.currency)}/mo est.</Text>
          <Muted>Booking fee {money(b.bookingFeeMinor, b.currency)} · {new Date(b.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</Muted>
        </View>
        <StatusBadge status={b.contractStatus ?? b.status} />
      </View>
    </Card>
  );
}
