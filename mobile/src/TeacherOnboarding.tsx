import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import type { TeacherVerificationStatusDto, TeachingCapability } from '@sua/shared';
import { ApiError, type CatalogSubject, type SuaApi } from './api';
import { CHILD_SAFETY_POLICY_VERSION } from './config';
import {
  MIN_TEACHER_REFERENCES,
  ONBOARDING_STEPS,
  TEACHING_CAPABILITIES,
  humanize,
  isValidGhanaPhone,
  stepTitle,
  validateGhanaCard,
  type OnboardingStep,
} from './onboarding';
import { placeholderUploader, type DocumentUploader } from './uploader';
import { colors, styles } from './theme';

function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Something went wrong';
}

function Btn(props: { title: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      style={[styles.btn, props.primary && styles.btnPrimary, props.disabled && styles.btnDisabled]}
    >
      <Text style={props.primary ? styles.btnTextPrimary : styles.btnText}>{props.title}</Text>
    </Pressable>
  );
}

function Chip(props: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={props.onPress} style={[styles.chip, props.active && styles.chipActive]}>
      <Text style={props.active ? styles.chipTextActive : styles.chipText}>{props.label}</Text>
    </Pressable>
  );
}

export function TeacherOnboarding({
  api,
  onSignOut,
  uploader = placeholderUploader,
}: {
  api: SuaApi;
  onSignOut: () => void;
  uploader?: DocumentUploader;
}) {
  const [status, setStatus] = useState<TeacherVerificationStatusDto | null>(null);
  const [subjects, setSubjects] = useState<CatalogSubject[]>([]);
  const [step, setStep] = useState<OnboardingStep>('profile');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const [capability, setCapability] = useState<TeachingCapability>('in_person');
  const [languages, setLanguages] = useState('English');
  const [bio, setBio] = useState('');
  const [years, setYears] = useState('');
  const [geohash, setGeohash] = useState('');
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [mode, setMode] = useState<TeachingCapability>('in_person');
  const [rate, setRate] = useState('');
  const [card, setCard] = useState('');
  const [refName, setRefName] = useState('');
  const [refPhone, setRefPhone] = useState('');
  const [refRel, setRefRel] = useState('');

  const refresh = useCallback(async () => {
    setStatus(await api.getStatus());
  }, [api]);

  useEffect(() => {
    let live = true;
    Promise.all([api.getStatus(), api.listSubjects().catch(() => [] as CatalogSubject[])])
      .then(([s, subs]) => {
        if (!live) return;
        setStatus(s);
        setSubjects(subs);
      })
      .catch((err) => live && setError(messageOf(err)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [api]);

  const run = useCallback(
    async (fn: () => Promise<unknown>, nextStep?: OnboardingStep) => {
      setBusy(true);
      setError(null);
      try {
        await fn();
        await refresh();
        if (nextStep) setStep(nextStep);
      } catch (err) {
        setError(messageOf(err));
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  if (loading) {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );
  }

  const editable =
    status?.verificationStatus === 'registered' ||
    status?.verificationStatus === 'more_info_required';

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Become a Sua tutor</Text>
        <Pressable onPress={onSignOut}>
          <Text style={{ color: colors.brandInk }}>Sign out</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>
        {error && (
          <View style={styles.card}>
            <Text style={styles.error}>{error}</Text>
          </View>
        )}
        {status && <StatusBanner status={status} onRefresh={refresh} />}
        {status && editable ? (
          <Wizard
            status={status}
            step={step}
            setStep={setStep}
            busy={busy}
            run={run}
            uploader={uploader}
            api={api}
            subjects={subjects}
            form={{
              capability,
              setCapability,
              languages,
              setLanguages,
              bio,
              setBio,
              years,
              setYears,
              geohash,
              setGeohash,
              subjectId,
              setSubjectId,
              mode,
              setMode,
              rate,
              setRate,
              card,
              setCard,
              refName,
              setRefName,
              refPhone,
              setRefPhone,
              refRel,
              setRefRel,
            }}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

function StatusBanner({
  status,
  onRefresh,
}: {
  status: TeacherVerificationStatusDto;
  onRefresh: () => void;
}) {
  const messages: Record<string, string> = {
    registered: 'Complete every step below, then submit for review.',
    documents_submitted: 'Submitted! Our team will review your application shortly.',
    under_review: 'Your application is being reviewed.',
    more_info_required: 'We need a bit more — see the notes and resubmit.',
    approved: 'You are verified! Your profile is now live.',
    rejected: 'Your application was not approved.',
  };
  return (
    <View style={styles.card}>
      <Text style={styles.h2}>{humanize(status.verificationStatus)}</Text>
      <Text style={styles.muted}>{messages[status.verificationStatus]}</Text>
      {status.rejectedReason && <Text style={styles.error}>Reason: {status.rejectedReason}</Text>}
      {status.documentNotes.map((n) => (
        <Text key={n.docType} style={styles.error}>
          {humanize(n.docType)}: {n.reviewNote ?? 'rejected'}
        </Text>
      ))}
      <Btn title="Refresh status" onPress={onRefresh} />
    </View>
  );
}

interface FormState {
  capability: TeachingCapability;
  setCapability: (v: TeachingCapability) => void;
  languages: string;
  setLanguages: (v: string) => void;
  bio: string;
  setBio: (v: string) => void;
  years: string;
  setYears: (v: string) => void;
  geohash: string;
  setGeohash: (v: string) => void;
  subjectId: string | null;
  setSubjectId: (v: string) => void;
  mode: TeachingCapability;
  setMode: (v: TeachingCapability) => void;
  rate: string;
  setRate: (v: string) => void;
  card: string;
  setCard: (v: string) => void;
  refName: string;
  setRefName: (v: string) => void;
  refPhone: string;
  setRefPhone: (v: string) => void;
  refRel: string;
  setRefRel: (v: string) => void;
}

function Wizard({
  status,
  step,
  setStep,
  busy,
  run,
  uploader,
  api,
  subjects,
  form,
}: {
  status: TeacherVerificationStatusDto;
  step: OnboardingStep;
  setStep: (s: OnboardingStep) => void;
  busy: boolean;
  run: (fn: () => Promise<unknown>, nextStep?: OnboardingStep) => Promise<void>;
  uploader: DocumentUploader;
  api: SuaApi;
  subjects: CatalogSubject[];
  form: FormState;
}) {
  const checklist = status.checklist;
  const index = ONBOARDING_STEPS.indexOf(step);
  const next = ONBOARDING_STEPS[index + 1];
  const prev = ONBOARDING_STEPS[index - 1];

  return (
    <View style={styles.card}>
      <Text style={styles.muted}>
        Step {index + 1} of {ONBOARDING_STEPS.length}
      </Text>
      <Text style={styles.h2}>{stepTitle(step)}</Text>

      {step === 'profile' && (
        <View style={{ gap: 10 }}>
          <Text style={styles.label}>I can teach</Text>
          <View style={styles.row}>
            {TEACHING_CAPABILITIES.map((c) => (
              <Chip
                key={c}
                label={humanize(c)}
                active={form.capability === c}
                onPress={() => form.setCapability(c)}
              />
            ))}
          </View>
          <Text style={styles.label}>Languages (comma separated)</Text>
          <TextInput style={styles.input} value={form.languages} onChangeText={form.setLanguages} />
          <Text style={styles.label}>Short bio</Text>
          <TextInput style={styles.input} value={form.bio} onChangeText={form.setBio} multiline />
          <Text style={styles.label}>Years of experience</Text>
          <TextInput
            style={styles.input}
            value={form.years}
            onChangeText={form.setYears}
            keyboardType="number-pad"
          />
          <Text style={styles.label}>Service area (geohash, ~5km)</Text>
          <TextInput style={styles.input} value={form.geohash} onChangeText={form.setGeohash} />
          <Btn
            title="Save & continue"
            primary
            disabled={busy}
            onPress={() =>
              run(
                () =>
                  api.updateProfile({
                    capability: form.capability,
                    languages: form.languages
                      .split(',')
                      .map((l) => l.trim())
                      .filter(Boolean),
                    bio: form.bio || undefined,
                    yearsExperience: form.years ? Number(form.years) : undefined,
                    serviceGeohash5: form.geohash || undefined,
                  }),
                'subjects',
              )
            }
          />
        </View>
      )}

      {step === 'subjects' && (
        <View style={{ gap: 10 }}>
          <Text style={styles.muted}>Pick a subject and set your hourly rate (within the band).</Text>
          {subjects.length === 0 ? (
            <Text style={styles.muted}>No subjects available yet — check back soon.</Text>
          ) : (
            <View style={styles.row}>
              {subjects.map((s) => (
                <Chip
                  key={s.id}
                  label={s.name}
                  active={form.subjectId === s.id}
                  onPress={() => form.setSubjectId(s.id)}
                />
              ))}
            </View>
          )}
          <Text style={styles.label}>Delivery</Text>
          <View style={styles.row}>
            {TEACHING_CAPABILITIES.map((c) => (
              <Chip key={c} label={humanize(c)} active={form.mode === c} onPress={() => form.setMode(c)} />
            ))}
          </View>
          <Text style={styles.label}>Hourly rate (GH₵)</Text>
          <TextInput
            style={styles.input}
            value={form.rate}
            onChangeText={form.setRate}
            keyboardType="decimal-pad"
          />
          <Btn
            title="Add subject"
            disabled={busy || !form.subjectId || !form.rate}
            onPress={() =>
              run(() =>
                api.addSubject({
                  subjectId: form.subjectId as string,
                  mode: form.mode,
                  hourlyRateMinor: Math.round(Number(form.rate) * 100),
                }),
              )
            }
          />
          {checklist.hasSubjects && <Text style={styles.muted}>✓ At least one subject added.</Text>}
          <NavButtons
            prev={prev}
            next={next}
            setStep={setStep}
            canNext={checklist.hasSubjects}
          />
        </View>
      )}

      {step === 'ghana_card' && (
        <View style={{ gap: 10 }}>
          <Text style={styles.label}>Ghana Card PIN</Text>
          <TextInput
            style={styles.input}
            value={form.card}
            onChangeText={form.setCard}
            autoCapitalize="characters"
            placeholder="GHA-123456789-0"
          />
          <Text style={styles.muted}>
            By saving, you consent to Sua processing your Ghana Card for KYC (Data Protection Act,
            Act 843). It is encrypted and never shared.
          </Text>
          <Btn
            title="Save & consent"
            primary
            disabled={busy || !validateGhanaCard(form.card)}
            onPress={() => run(() => api.setGhanaCard(form.card.trim().toUpperCase()), 'documents')}
          />
          <NavButtons prev={prev} next={next} setStep={setStep} canNext={checklist.hasGhanaCard} />
        </View>
      )}

      {step === 'documents' && (
        <View style={{ gap: 10 }}>
          <Text style={styles.muted}>Upload each required document.</Text>
          {checklist.requiredDocuments.map((d) => (
            <View key={d.docType} style={[styles.row, { justifyContent: 'space-between' }]}>
              <Text>
                {d.uploaded ? '✓ ' : '• '}
                {humanize(d.docType)}
                {d.status ? ` (${d.status})` : ''}
              </Text>
              <Btn
                title={d.uploaded ? 'Re-upload' : 'Upload'}
                disabled={busy}
                onPress={() =>
                  run(async () => {
                    const key = await uploader.upload(api, d.docType);
                    await api.addDocument(d.docType, key);
                  })
                }
              />
            </View>
          ))}
          <NavButtons
            prev={prev}
            next={next}
            setStep={setStep}
            canNext={checklist.requiredDocuments.every((d) => d.uploaded)}
          />
        </View>
      )}

      {step === 'references' && (
        <View style={{ gap: 10 }}>
          <Text style={styles.muted}>
            Add at least {MIN_TEACHER_REFERENCES} referees ({checklist.referencesProvided} added).
          </Text>
          <Text style={styles.label}>Name</Text>
          <TextInput style={styles.input} value={form.refName} onChangeText={form.setRefName} />
          <Text style={styles.label}>Phone</Text>
          <TextInput
            style={styles.input}
            value={form.refPhone}
            onChangeText={form.setRefPhone}
            keyboardType="phone-pad"
          />
          <Text style={styles.label}>Relationship</Text>
          <TextInput style={styles.input} value={form.refRel} onChangeText={form.setRefRel} />
          <Btn
            title="Add referee"
            disabled={busy || !form.refName || !form.refRel || !isValidGhanaPhone(form.refPhone)}
            onPress={() =>
              run(async () => {
                await api.addReference({
                  refName: form.refName,
                  refPhone: form.refPhone,
                  relationship: form.refRel,
                });
                form.setRefName('');
                form.setRefPhone('');
                form.setRefRel('');
              })
            }
          />
          <NavButtons
            prev={prev}
            next={next}
            setStep={setStep}
            canNext={checklist.referencesProvided >= MIN_TEACHER_REFERENCES}
          />
        </View>
      )}

      {step === 'safety' && (
        <View style={{ gap: 10 }}>
          <Text style={styles.muted}>
            I agree to Sua&apos;s Child Safety &amp; Code of Conduct (version {CHILD_SAFETY_POLICY_VERSION}):
            I will safeguard every child, never be alone inappropriately, and report any concern.
          </Text>
          {checklist.safetyDeclarationSigned ? (
            <Text style={styles.muted}>✓ Signed.</Text>
          ) : (
            <Btn
              title="I agree & sign"
              primary
              disabled={busy}
              onPress={() =>
                run(() => api.signSafetyDeclaration(CHILD_SAFETY_POLICY_VERSION), 'review')
              }
            />
          )}
          <NavButtons
            prev={prev}
            next={next}
            setStep={setStep}
            canNext={checklist.safetyDeclarationSigned}
          />
        </View>
      )}

      {step === 'review' && (
        <View style={{ gap: 8 }}>
          <Check ok={checklist.hasSubjects} label="Subjects added" />
          <Check ok={checklist.hasGhanaCard} label="Ghana Card saved" />
          <Check ok={checklist.kycConsentGranted} label="KYC consent granted" />
          <Check
            ok={checklist.requiredDocuments.every((d) => d.uploaded)}
            label="Required documents uploaded"
          />
          <Check
            ok={checklist.referencesProvided >= MIN_TEACHER_REFERENCES}
            label={`${MIN_TEACHER_REFERENCES} referees added`}
          />
          <Check ok={checklist.safetyDeclarationSigned} label="Child Safety declaration signed" />
          <Btn
            title="Submit for review"
            primary
            disabled={busy || !checklist.canSubmit}
            onPress={() => run(() => api.submit())}
          />
          <Btn title="Back" onPress={() => setStep(prev)} />
        </View>
      )}
    </View>
  );
}

function NavButtons({
  prev,
  next,
  setStep,
  canNext,
}: {
  prev: OnboardingStep | undefined;
  next: OnboardingStep | undefined;
  setStep: (s: OnboardingStep) => void;
  canNext: boolean;
}) {
  return (
    <View style={[styles.row, { justifyContent: 'space-between' }]}>
      {prev ? <Btn title="Back" onPress={() => setStep(prev)} /> : <View />}
      {next ? <Btn title="Next" primary disabled={!canNext} onPress={() => setStep(next)} /> : <View />}
    </View>
  );
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <View style={styles.checkItem}>
      <Text style={{ color: ok ? colors.brand : colors.muted }}>{ok ? '✓' : '○'}</Text>
      <Text style={ok ? undefined : styles.muted}>{label}</Text>
    </View>
  );
}
