import { router, useLocalSearchParams } from 'expo-router';
import { AmendmentsPanel, GreenHeader, Screen } from '@sua/mobile-core';

export default function Amendments() {
  const contractId = String(useLocalSearchParams<{ contractId: string }>().contractId ?? '');
  return (
    <Screen header={<GreenHeader title="Contract changes" subtitle="Amendments" onBack={() => router.back()} compact />}>
      <AmendmentsPanel contractId={contractId} />
    </Screen>
  );
}
