import { router } from 'expo-router';
import { GreenHeader, MyWelfareReportsView, Screen } from '@sua/mobile-core';

/**
 * The concerns this user has raised about a child, and where each one got to.
 *
 * The view itself is shared and role-agnostic — a tutor and a parent can both
 * raise one, and both need to see it was received.
 */
export default function WelfareReports() {
  return (
    <Screen header={<GreenHeader title="Concerns you reported" onBack={() => router.back()} compact />}>
      <MyWelfareReportsView />
    </Screen>
  );
}
