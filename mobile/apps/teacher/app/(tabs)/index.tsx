import { useEffect } from 'react';
import { Link } from 'expo-router';
import {
  Button,
  Card,
  EmptyState,
  H2,
  Muted,
  Screen,
  StatusBadge,
  greeting,
  money,
  registerForPush,
  shortDateTime,
  titleCase,
  useApi,
  useSessions,
  useStatus,
  useWallet,
} from '@sua/mobile-core';

export default function Home() {
  const api = useApi();
  const status = useStatus();
  const sessions = useSessions();
  const wallet = useWallet();

  useEffect(() => {
    void registerForPush(api);
  }, [api]);

  const approved = status.data?.verificationStatus === 'approved';
  const next = sessions.data
    ?.filter((s) => ['scheduled', 'reminded', 'teacher_arrived', 'open'].includes(s.status))
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart))[0];

  return (
    <Screen>
      <H2>{greeting('teacher')}</H2>

      <Card>
        <Muted>Verification</Muted>
        {status.isLoading ? (
          <Muted>Loading…</Muted>
        ) : (
          <StatusBadge status={titleCase(status.data?.verificationStatus ?? 'unknown')} tone={approved ? 'approved' : 'pending'} />
        )}
        {!approved && (
          <Link href="/(onboarding)" asChild>
            <Button title="Continue onboarding" primary onPress={() => {}} />
          </Link>
        )}
      </Card>

      <Card>
        <Muted>Next session</Muted>
        {next ? (
          <Link href={`/session/${next.id}`} asChild>
            <Button title={`${shortDateTime(next.scheduledStart)} · ${next.status}`} onPress={() => {}} />
          </Link>
        ) : (
          <Muted>No upcoming sessions.</Muted>
        )}
      </Card>

      <Card>
        <Muted>Wallet balance</Muted>
        <H2>{wallet.data ? money(wallet.data.balanceMinor, wallet.data.currency) : '—'}</H2>
        <Link href="/(tabs)/wallet" asChild>
          <Button title="Go to wallet" onPress={() => {}} />
        </Link>
      </Card>

      {sessions.isError && <EmptyState text="Couldn’t load your sessions." />}
    </Screen>
  );
}
