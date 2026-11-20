import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertNote,
  Button,
  CheckCard,
  GreenHeader,
  Muted,
  PolicyDocument,
  Screen,
  colors,
  dayLabel,
  qk,
  useApi,
  usePolicy,
  useProfile,
  useToast,
} from '@sua/mobile-core';
import { messageOf } from '../src/errors';

/**
 * Re-signing a revised Child Safety policy (decision 6B).
 *
 * Onboarding signs the version in force at the time; this is where an APPROVED
 * tutor signs the next one. The text is the published document, fetched, and the
 * version signed is the one it declares — never a guess, because signing the
 * wrong version is refused and a tutor cannot sign text that failed to load.
 */
export default function ChildSafetyScreen() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const profile = useProfile();
  const policy = usePolicy('child_safety');
  const [agreed, setAgreed] = useState(false);

  const renewal = profile.data?.childSafetyRenewal ?? null;
  const version = policy.data?.version;

  const sign = useMutation({
    mutationFn: (v: string) => api.signSafetyDeclaration(v),
    onSuccess: async () => {
      toast.success('Thank you — the updated policy is signed');
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.profile }),
        qc.invalidateQueries({ queryKey: qk.status }),
      ]);
      router.back();
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  return (
    <Screen
      header={<GreenHeader subtitle="Child Safety" title="The updated policy" onBack={() => router.back()} />}
    >
      {renewal ? (
        <AlertNote tone={renewal.hidden ? 'warn' : 'info'} icon={renewal.hidden ? 'eye-off-outline' : 'calendar-clock'}>
          {renewal.hidden
            ? 'New families can’t find or book you until you sign. Lessons already booked carry on.'
            : `Please sign by ${dayLabel(renewal.deadline)}. After that, new families can’t find you until you do. Lessons already booked carry on.`}
        </AlertNote>
      ) : profile.data ? (
        <AlertNote tone="info" icon="check">
          You’ve signed the policy now in force. Nothing to do here.
        </AlertNote>
      ) : null}

      <View
        style={{
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 14,
          backgroundColor: colors.card,
          paddingHorizontal: 14,
          paddingVertical: 6,
        }}
      >
        <ScrollView style={{ maxHeight: 360 }} nestedScrollEnabled showsVerticalScrollIndicator>
          <View style={{ gap: 14, paddingVertical: 10 }}>
            <PolicyDocument type="child_safety" />
          </View>
        </ScrollView>
      </View>

      {renewal?.signedVersion ? (
        <Muted>You last signed version {renewal.signedVersion}.</Muted>
      ) : null}

      {renewal ? (
        <>
          <CheckCard
            title="I have read the updated policy and agree to it"
            description={version ? `Child Safety & Code of Conduct, version ${version}` : 'Child Safety & Code of Conduct'}
            value={agreed}
            onToggle={() => setAgreed((v) => !v)}
          />
          {!version && !policy.isLoading ? (
            <AlertNote tone="warn" icon="cloud-off-outline">
              We couldn’t load the policy. Check your connection and try again.
            </AlertNote>
          ) : null}
          <Button
            title="Sign"
            primary
            disabled={!agreed || !version || sign.isPending}
            loading={sign.isPending || policy.isLoading}
            onPress={() => version && sign.mutate(version)}
          />
        </>
      ) : null}
    </Screen>
  );
}
