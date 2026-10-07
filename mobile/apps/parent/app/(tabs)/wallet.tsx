import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  AlertNote,
  Avatar,
  Card,
  ChildPill,
  EmptyState,
  GreenHeader,
  Icon,
  ListRow,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  colors,
  fonts,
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
  const cancelled = all.filter((b) => !isLive(b) && isCancelled(b));
  const past = all.filter((b) => !isLive(b) && !isCancelled(b));

  const section = (title: string, list: BookingDto[]) =>
    list.length > 0 ? (
      <>
        <SectionTitle>{title}</SectionTitle>
        {list.map((b) => (
          <BookingCard key={b.id} b={b} onPress={() => router.push(`/booking/detail/${b.id}`)} />
        ))}
      </>
    ) : null;

  return (
    <Screen header={<GreenHeader title="Wallet" subtitle="Escrow protected" />}>
      <AlertNote tone="info" icon="shield-check">
        Your money is held in escrow and released to the teacher only after each session is verified.
      </AlertNote>

      <Card onPress={() => router.push('/refunds')}>
        <ListRow icon="cash-refund" iconTone="brandSoft" title="Money owed back to you" subtitle="Refunds Sua is sending to your mobile money" onPress={() => router.push('/refunds')} />
      </Card>

      <Card onPress={() => router.push('/disputes')}>
        <ListRow icon="scale-balance" iconTone="brandSoft" title="Disputes" subtitle="Report or track a session issue" onPress={() => router.push('/disputes')} />
      </Card>

      {bookings.isLoading && <Loading />}
      {bookings.data && bookings.data.length === 0 && (
        <>
          <SectionTitle>Your bookings</SectionTitle>
          <EmptyState icon="receipt-text-outline" text="No bookings yet. Book a tutor and your escrow activity shows here." />
        </>
      )}

      {section('Active bookings', active)}
      {section('Past', past)}
      {section('Cancelled', cancelled)}
    </Screen>
  );
}

const RESUMABLE = ['draft', 'payment_pending'];
const TERMINAL_BOOKING = ['cancelled', 'expired'];
const CANCELLED_CONTRACT = ['cancelled'];
const TERMINAL_CONTRACT = ['cancelled', 'completed'];
/**
 * Frozen by Sua, NOT ended. It was filed under "Cancelled", which was plainly
 * wrong: the arrangement still exists, still holds the family's prepayment, and
 * still needs a decision from them. It belongs with the live ones, marked.
 */
const PAUSED_CONTRACT = 'suspended';

/** A booking still in play — its own status and its contract are both non-terminal. */
function isLive(b: BookingDto): boolean {
  if (TERMINAL_BOOKING.includes(b.status)) return false;
  if (b.contractStatus && TERMINAL_CONTRACT.includes(b.contractStatus)) return false;
  return true;
}
/** A booking that ended by cancellation/suspension (vs. simply completing). */
function isCancelled(b: BookingDto): boolean {
  if (TERMINAL_BOOKING.includes(b.status)) return true;
  return !!b.contractStatus && CANCELLED_CONTRACT.includes(b.contractStatus);
}

function BookingCard({ b, onPress }: { b: BookingDto; onPress: () => void }) {
  const needsPayment = RESUMABLE.includes(b.status);
  const paused = b.contractStatus === PAUSED_CONTRACT;
  const tutor = b.teacherName || 'Your tutor';
  const subjects = (b.subjectNames ?? []).join(', ');
  const date = new Date(b.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return (
    <Card onPress={onPress} tone={needsPayment || paused ? 'accent' : 'plain'} style={{ gap: 10 }}>
      <View style={styles.row}>
        <Avatar name={b.teacherName} uri={b.teacherPhotoUrl} size={44} />
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={styles.h3} numberOfLines={1}>{tutor}</Text>
            {(b.wardNames ?? []).map((w) => (
              <ChildPill key={w} name={w} />
            ))}
          </View>
          <Muted>{subjects || 'Tutoring'}</Muted>
          <Muted style={{ fontSize: 12.5 }}>
            {/* estimatedTotalMinor is the WHOLE-TERM total, not a monthly figure —
                labelling it "/mo" made a 3-month plan read as three times its cost. */}
            Plan total {money(b.estimatedTotalMinor, b.currency)} · fee {money(b.bookingFeeMinor, b.currency)} · {date}
          </Muted>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <StatusBadge status={b.contractStatus ?? b.status} />
          <Icon name="chevron-right" size={20} color={colors.faint} />
        </View>
      </View>
      {needsPayment && (
        <View style={styles.row}>
          <Icon name="progress-clock" size={16} color={colors.warn} />
          <Text style={{ color: colors.warn, flex: 1, fontFamily: fonts.medium, fontSize: 13 }}>Not finished — tap to complete payment.</Text>
        </View>
      )}
      {paused && (
        <View style={styles.row}>
          <Icon name="pause-circle-outline" size={16} color={colors.warn} />
          <Text style={{ color: colors.warn, flex: 1, fontFamily: fonts.medium, fontSize: 13 }}>
            Lessons are paused — tap to see your options.
          </Text>
        </View>
      )}
    </Card>
  );
}
