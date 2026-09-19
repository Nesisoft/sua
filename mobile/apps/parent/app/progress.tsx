import { router } from 'expo-router';
import { GreenHeader, ProgressSummariesView, Screen } from '@sua/mobile-core';

export default function Progress() {
  return (
    <Screen
      header={
        <GreenHeader title="Progress" subtitle="Monthly reports" onBack={() => router.back()} compact />
      }
    >
      <ProgressSummariesView audience="parent" />
    </Screen>
  );
}
