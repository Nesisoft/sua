import { router, useLocalSearchParams } from 'expo-router';
import { POLICY_TITLES, POLICY_TYPES, type PolicyType } from '@sua/shared';
import { GreenHeader, PolicyDocument, Screen } from '@sua/mobile-core';

/** Reads a published legal document. Reachable before sign-in. */
export default function LegalScreen() {
  const { type } = useLocalSearchParams<{ type: string }>();
  const valid = (POLICY_TYPES as readonly string[]).includes(type ?? '');
  const title = valid ? POLICY_TITLES[type as PolicyType] : 'Legal';

  return (
    <Screen header={<GreenHeader title={title} onBack={() => router.back()} compact />}>
      {valid ? <PolicyDocument type={type as PolicyType} /> : null}
    </Screen>
  );
}
