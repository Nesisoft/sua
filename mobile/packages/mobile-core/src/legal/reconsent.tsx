import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { OutdatedConsentDto, PolicyType } from '@sua/shared';
import { useApi } from '../provider';
import { useConsentStatus } from '../query/hooks';
import { qk } from '../query/keys';
import {
  AlertNote,
  Body,
  Button,
  Card,
  CheckCard,
  ErrorText,
  H1,
  Muted,
  Screen,
} from '../ui';
import { PolicyDocument } from './index';
import { HelpView } from '../support';

/**
 * The launch gate for a material change to a published legal document.
 *
 * The 2026-09-10 revision is why this exists: Sua now stores a lesson location
 * and shares phone numbers on a confirmed contract, and the text everyone
 * previously agreed to said the opposite. Under Act 843 a version bump alone
 * would leave every consent row pointing at wording that no longer describes
 * what happens to that person's data.
 *
 * TWO RULES, and the second is the one that is easy to get wrong:
 *
 *   1. Every outstanding document must be accepted together. Agreeing to
 *      revised Terms but not the revised Privacy Policy is not a state the
 *      product has, and the API refuses it.
 *   2. **The gate only closes on a KNOWN answer.** While the status is loading,
 *      or if the request failed, the app runs normally. Blocking a signed-in
 *      user behind a network call would turn a dropped connection into "the app
 *      is broken", and we would be withholding a service they have already paid
 *      for in order to ask a question we can ask again next launch.
 */
export function ReconsentGate({ children }: { children: React.ReactNode }) {
  const status = useConsentStatus();
  const outstanding = status.data && !status.data.upToDate ? status.data.outdated : null;

  if (!outstanding || outstanding.length === 0) return <>{children}</>;
  return <ReconsentScreen outdated={outstanding} />;
}

function ReconsentScreen({ outdated }: { outdated: OutdatedConsentDto[] }) {
  const api = useApi();
  const qc = useQueryClient();
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  // `version` set = the earlier text this person accepted, not the new one.
  const [reading, setReading] = useState<{ type: PolicyType; version?: string } | null>(null);
  const [helping, setHelping] = useState(false);

  const accept = useMutation({
    mutationFn: () => api.reacceptConsents(outdated.map((o) => o.type)),
    onSuccess: (next) => {
      // Seed the cache with the server's own answer rather than invalidating:
      // an invalidation would refetch and briefly re-render the gate over the
      // app the user just unlocked.
      qc.setQueryData(qk.consentStatus, next);
    },
  });

  const allTicked = outdated.every((o) => accepted[o.type]);

  // The gate replaces the ENTIRE app, so /help cannot be routed to from here.
  // Without this, its own "contact Sua support" line pointed at nothing and a
  // user who declined had exactly two options: accept terms they had refused,
  // or abandon an account holding their money.
  if (helping) {
    return (
      <Screen>
        <H1>Get help</H1>
        <HelpView routes={{}} />
        <Button title="Back" onPress={() => setHelping(false)} />
      </Screen>
    );
  }

  if (reading) {
    return (
      <Screen>
        <H1>{outdated.find((o) => o.type === reading.type)?.title ?? 'Document'}</H1>
        <PolicyDocument
          type={reading.type}
          version={reading.version}
          onOpenCurrent={() => setReading({ type: reading.type })}
        />
        <Button title="Back" onPress={() => setReading(null)} />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }}>
        <H1>We’ve updated our terms</H1>
        <Body>
          Sua has changed how in-person lessons work, so our Terms and Privacy
          Policy have been rewritten. Please read and accept them to carry on.
        </Body>

        <Card>
          <Muted>What changed</Muted>
          <Body>
            When Sua confirms an in-person arrangement, the family can pin where
            lessons happen and the tutor can see it — along with each other’s
            phone number, so they can call about directions or a late arrival.
            Access ends when the arrangement does. Nothing is ever shown in
            search, and every time a tutor views a family’s location it is
            recorded.
          </Body>
        </Card>

        {outdated.map((doc) => (
          <View key={doc.type} style={{ gap: 8 }}>
            <CheckCard
              value={!!accepted[doc.type]}
              onToggle={() =>
                setAccepted((prev) => ({ ...prev, [doc.type]: !prev[doc.type] }))
              }
              title={`I accept the updated ${doc.title}`}
              description={`Version ${doc.currentVersion}`}
            />
            <Button
              title={`Read the ${doc.title}`}
              icon="file-document-outline"
              onPress={() => setReading({ type: doc.type })}
            />
            {/* What changed is only answerable by putting the two side by side. */}
            {doc.acceptedVersion && doc.acceptedVersion !== doc.currentVersion ? (
              <Button
                title={`Read the version you agreed to (${doc.acceptedVersion})`}
                icon="history"
                onPress={() => setReading({ type: doc.type, version: doc.acceptedVersion ?? undefined })}
              />
            ) : null}
          </View>
        ))}

        {accept.isError ? (
          <ErrorText>
            {accept.error instanceof Error
              ? accept.error.message
              : 'Could not save your choice. Please try again.'}
          </ErrorText>
        ) : null}

        <Button
          title={accept.isPending ? 'Saving…' : 'Accept and continue'}
          primary
          disabled={!allTicked || accept.isPending}
          onPress={() => accept.mutate()}
        />

        <AlertNote tone="info" icon="information">
          If you would rather not accept, your existing arrangements and money are
          unaffected — get in touch and we will help.
        </AlertNote>
        <Button title="Get help" tone="ghost" onPress={() => setHelping(true)} />
      </ScrollView>
    </Screen>
  );
}
