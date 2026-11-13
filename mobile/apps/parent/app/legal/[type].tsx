import { router, useLocalSearchParams } from 'expo-router';
import { POLICY_TITLES, POLICY_TYPES, isPolicyVersion, type PolicyType } from '@sua/shared';
import { GreenHeader, PolicyDocument, Screen } from '@sua/mobile-core';

/**
 * Reads a published legal document. Reachable before sign-in.
 *
 * `?version=` opens an earlier version — the text a consent record says someone
 * accepted. Anything that is not a version date is ignored rather than sent.
 */
export default function LegalScreen() {
  const { type, version } = useLocalSearchParams<{ type: string; version?: string }>();
  const valid = (POLICY_TYPES as readonly string[]).includes(type ?? '');
  const title = valid ? POLICY_TITLES[type as PolicyType] : 'Legal';

  return (
    <Screen header={<GreenHeader title={title} onBack={() => router.back()} compact />}>
      {valid ? (
        <PolicyDocument
          type={type as PolicyType}
          version={isPolicyVersion(version) ? version : undefined}
          onOpenCurrent={() => router.setParams({ version: undefined })}
        />
      ) : null}
    </Screen>
  );
}
