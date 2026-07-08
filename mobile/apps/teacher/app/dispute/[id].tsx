import { router, useLocalSearchParams } from 'expo-router';
import { DisputeDetailView, GreenHeader, Screen } from '@sua/mobile-core';

export default function DisputeDetail() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  return (
    <Screen header={<GreenHeader title="Dispute" onBack={() => router.back()} compact />}>
      <DisputeDetailView id={id} />
    </Screen>
  );
}
