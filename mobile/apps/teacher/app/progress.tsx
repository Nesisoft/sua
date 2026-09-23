import { router } from 'expo-router';
import { GreenHeader, ProgressSummariesView, Screen } from '@sua/mobile-core';

export default function Progress() {
  return (
    <Screen
      header={
        <GreenHeader
          title="Progress reports"
          subtitle="What each family reads"
          onBack={() => router.back()}
          compact
        />
      }
    >
      <ProgressSummariesView audience="teacher" />
    </Screen>
  );
}
