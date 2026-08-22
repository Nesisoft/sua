import { router, useLocalSearchParams } from 'expo-router';
import { POLICY_TYPES, type PolicyType } from '@sua/shared';
import { GreenHeader, PolicyDocument, Screen } from '@sua/mobile-core';

/** Reads a published legal document. Reachable before sign-in. */
export default function LegalScreen() {
  const { type } = useLocalSearchParams<{ type: string }>();
  const valid = (POLICY_TYPES as readonly string[]).includes(type ?? '');
  const title = type === 'privacy' ? 'Privacy Policy' : 'Terms of Service';

  return (
    <Screen header={<GreenHeader title={title} onBack={() => router.back()} compact />}>
      {valid ? <PolicyDocument type={type as PolicyType} /> : null}
    </Screen>
  );
}
