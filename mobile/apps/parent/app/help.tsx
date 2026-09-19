import { router } from 'expo-router';
import { GreenHeader, HelpView, Screen } from '@sua/mobile-core';

/**
 * Reachable BEFORE sign-in — that is the point. Every other way of telling Sua
 * something sits behind the auth guard, which left anyone who cannot get a
 * one-time code with nowhere to go.
 */
export default function HelpScreen() {
  return (
    <Screen header={<GreenHeader title="Help" onBack={() => router.back()} compact />}>
      <HelpView
        routes={{
          disputes: () => router.push('/disputes'),
          payments: () => router.push('/refunds'),
          privacy: () => router.push('/(tabs)/profile'),
          legal: () => router.push('/legal/terms'),
          myWelfareReports: () => router.push('/welfare-reports'),
          // Reporting a tutor requires naming one, which Help cannot do — the
          // Wallet lists the parent's arrangements, each of which identifies its
          // tutor and now carries the report control.
          tutorConcern: () => router.push('/(tabs)/wallet'),
        }}
      />
    </Screen>
  );
}
