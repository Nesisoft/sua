import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Button,
  Card,
  EmptyState,
  H1,
  Hero,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  money,
  registerForPush,
  shortDateTime,
  styles,
  titleCase,
  useApi,
  useProfile,
  useSessions,
  useStatus,
  useWallet,
} from '@sua/mobile-core';

export default function Home() {
  const api = useApi();
  const router = useRouter();
  const profile = useProfile();
  const status = useStatus();
  const sessions = useSessions();
  const wallet = useWallet();

  useEffect(() => {
    void registerForPush(api);
  }, [api]);

  const approved = status.data?.verificationStatus === 'approved';
  const firstName = profile.data?.fullName?.split(' ')[0];
  const next = sessions.data
    ?.filter((s) => ['scheduled', 'reminded', 'teacher_arrived', 'open'].includes(s.status))
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart))[0];

  return (
    <Screen>
      <H1>Akwaaba{firstName ? `, ${firstName}` : ''} 👋</H1>

      <SectionTitle>Your status</SectionTitle>
      <Card>
        <View style={styles.rowBetween}>
          <Muted>Verification</Muted>
          {status.data && (
            <StatusBadge
              status={titleCase(status.data.verificationStatus)}
              tone={approved ? 'approved' : 'pending'}
            />
          )}
        </View>
        {approved ? (
          <Muted>Your profile is live and discoverable to parents.</Muted>
        ) : (
          <Button title="Continue onboarding" primary onPress={() => router.push('/(onboarding)')} />
        )}
      </Card>

      <SectionTitle>Earnings</SectionTitle>
      <Pressable onPress={() => router.push('/(tabs)/wallet')}>
        <Hero
          label="Wallet balance"
          value={wallet.data ? money(wallet.data.balanceMinor, wallet.data.currency) : '—'}
          caption="Tap to withdraw to MoMo"
        />
      </Pressable>

      <SectionTitle>Next session</SectionTitle>
      {next ? (
        <Card onPress={() => router.push(`/session/${next.id}`)}>
          <View style={styles.rowBetween}>
            <Text style={styles.body}>{shortDateTime(next.scheduledStart)}</Text>
            <StatusBadge status={next.status} />
          </View>
          <Muted>{next.mode === 'virtual' ? 'Virtual session' : 'In-person session'}</Muted>
        </Card>
      ) : (
        <EmptyState text={sessions.isError ? 'Couldn’t load your sessions.' : 'No upcoming sessions.'} />
      )}
    </Screen>
  );
}
