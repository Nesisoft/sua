import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { OutdatedConsentDto, PolicyType } from '@sua/shared';
import { useApi } from '../provider';
import { useConsentStatus } from '../query/hooks';
import { qk } from '../query/keys';
import {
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
import { useAccountClosure } from '../account';
import { useToast } from '../ui/toast';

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

/**
 * What changed in a given revision, keyed `type@version`. Version-specific on
 * purpose: this card used to be one hardcoded paragraph about the 2026-09-10
 * revision, which would have described the wrong change the first time any
 * other document was revised. A revision with no entry here gets the generic
 * line and the side-by-side "read the version you agreed to" buttons.
 */
const CHANGE_SUMMARIES: Record<string, string> = {
  'terms@2026-09-10':
    'When Sua confirms an in-person arrangement, the family can pin where lessons happen and the tutor can see it — along with each other’s phone number, so they can call about directions or a late arrival. Access ends when the arrangement does. Nothing is ever shown in search, and every time a tutor views a family’s location it is recorded.',
  'privacy@2026-09-10':
    'When Sua confirms an in-person arrangement, the family can pin where lessons happen and the tutor can see it — along with each other’s phone number, so they can call about directions or a late arrival. Access ends when the arrangement does. Nothing is ever shown in search, and every time a tutor views a family’s location it is recorded.',
};

/** "Ama", "Ama and Kojo", "Ama, Kojo and Esi". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function ReconsentScreen({ outdated }: { outdated: OutdatedConsentDto[] }) {
  const api = useApi();
  const qc = useQueryClient();
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  // `version` set = the earlier text this person accepted, not the new one.
  const [reading, setReading] = useState<{ type: PolicyType; version?: string } | null>(null);
  const [helping, setHelping] = useState(false);
  const [declining, setDeclining] = useState(false);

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
  const onlyChildren = outdated.every((o) => o.type === 'child_data');
  const summaries = [
    ...new Set(
      outdated
        .map((o) => CHANGE_SUMMARIES[`${o.type}@${o.currentVersion}`])
        .filter((t): t is string => !!t),
    ),
  ];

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

  if (declining) {
    return (
      <DeclineScreen
        outdated={outdated}
        onBack={() => setDeclining(false)}
        onGetHelp={() => setHelping(true)}
      />
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }}>
        <H1>{onlyChildren ? 'We’ve updated how we look after your children’s details' : 'We’ve updated our terms'}</H1>
        <Body>
          {onlyChildren
            ? 'Our Children’s Data Notice has changed. Please read it and accept it again for your children to carry on.'
            : 'Please read the updated documents below and accept them to carry on.'}
        </Body>

        <Card>
          <Muted>What changed</Muted>
          {summaries.length > 0 ? (
            summaries.map((text) => <Body key={text}>{text}</Body>)
          ) : (
            <Body>
              Read the updated document below. You can also open the version you agreed to before
              and compare the two.
            </Body>
          )}
        </Card>

        {outdated.map((doc) => (
          <View key={doc.type} style={{ gap: 8 }}>
            <CheckCard
              value={!!accepted[doc.type]}
              onToggle={() =>
                setAccepted((prev) => ({ ...prev, [doc.type]: !prev[doc.type] }))
              }
              title={
                doc.type === 'child_data' && doc.wards?.length
                  ? `I accept the updated ${doc.title} for ${joinNames(doc.wards.map((w) => w.firstName))}`
                  : `I accept the updated ${doc.title}`
              }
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

        <Button title="I don’t agree" tone="ghost" onPress={() => setDeclining(true)} />
        <Button title="Get help" tone="ghost" onPress={() => setHelping(true)} />
      </ScrollView>
    </Screen>
  );
}

/**
 * What declining actually means, said plainly (decisions 3B and 4B).
 *
 * Sua cannot run an account without the Terms and Privacy Policy, and cannot
 * keep a child's details without the Children's Data Notice. So the honest
 * choices are: close the account, or — for a child — remove that child. The
 * gate replaces the whole app, so both are offered here rather than routed to.
 */
function DeclineScreen({
  outdated,
  onBack,
  onGetHelp,
}: {
  outdated: OutdatedConsentDto[];
  onBack: () => void;
  onGetHelp: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const closure = useAccountClosure({ onGetHelp });
  const terms = outdated.filter((o) => o.type !== 'child_data');
  const children = outdated.find((o) => o.type === 'child_data')?.wards ?? [];

  const removeChild = useMutation({
    mutationFn: (wardId: string) => api.deleteWard(wardId),
    onSuccess: async () => {
      toast.success('Removed');
      // The gate re-reads its answer: once no child is left outstanding (and
      // nothing else is), it opens the app.
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.consentStatus }),
        qc.invalidateQueries({ queryKey: qk.wards }),
      ]);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Could not remove this child'),
  });

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }}>
        <H1>If you don’t agree</H1>

        {terms.length > 0 ? (
          <Card>
            <Body>
              Sua can’t run your account without your agreement to the{' '}
              {joinNames(terms.map((t) => t.title))}. If you don’t agree, the way to stop is to close
              your account.
            </Body>
            <Muted>
              Your personal details are removed. Records of past payments and lessons are kept with
              your details taken out, because the law requires them.
            </Muted>
          </Card>
        ) : null}

        {children.length > 0 ? (
          <Card>
            <Body>
              Sua can’t keep a child’s details without your agreement. If you don’t agree for a child,
              their details have to go, and any lessons for them end.
            </Body>
            <Muted>
              A child with no bookings or lessons on record can be removed now. A child who has had
              lessons stays on record until you close your account, or until Sua helps you end their
              arrangements.
            </Muted>
            <View style={{ gap: 8 }}>
              {children.map((w) => (
                <Button
                  key={w.wardId}
                  title={`Remove ${w.firstName}`}
                  tone="danger"
                  loading={removeChild.isPending && removeChild.variables === w.wardId}
                  onPress={() => removeChild.mutate(w.wardId)}
                />
              ))}
            </View>
          </Card>
        ) : null}

        <Button
          title="Close my account"
          tone="danger"
          loading={closure.checking}
          onPress={closure.begin}
        />
        <Button title="Get help" tone="ghost" onPress={onGetHelp} />
        <Button title="Back" onPress={onBack} />
      </ScrollView>
      {closure.dialog}
    </Screen>
  );
}
