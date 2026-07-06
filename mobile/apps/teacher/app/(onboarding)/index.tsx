import { useCallback, useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { TeacherVerificationStatusDto, TeachingCapability } from '@sua/shared';
import {
  Button,
  Card,
  Chip,
  ErrorText,
  H2,
  Muted,
  Screen,
  CHILD_SAFETY_POLICY_VERSION,
  MIN_TEACHER_REFERENCES,
  ONBOARDING_STEPS,
  TEACHING_CAPABILITIES,
  colors,
  humanize,
  isValidGhanaPhone,
  placeholderUploader,
  qk,
  stepTitle,
  styles,
  useApi,
  validateGhanaCard,
  type CatalogSubject,
  type OnboardingStep,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

// A real device build swaps placeholderUploader → imagePickerUploader.
const uploader = placeholderUploader;

export default function Onboarding() {
  const api = useApi();
  const qc = useQueryClient();

  const [status, setStatus] = useState<TeacherVerificationStatusDto | null>(null);
  const [subjects, setSubjects] = useState<CatalogSubject[]>([]);
  const [step, setStep] = useState<OnboardingStep>('profile');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    const s = await api.getStatus();
    setStatus(s);
    await qc.invalidateQueries({ queryKey: qk.status });
  }, [api, qc]);

  useEffect(() => {
    Promise.all([api.getStatus(), api.listSubjects().catch(() => [] as CatalogSubject[])])
      .then(([s, subs]) => {
        setStatus(s);
        setSubjects(subs);
      })
      .catch((err) => setError(messageOf(err)));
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

  if (!status) return <Screen><Muted>Loading…</Muted></Screen>;

  const checklist = status.checklist;
  const index = ONBOARDING_STEPS.indexOf(step);
  const next = ONBOARDING_STEPS[index + 1];
  const prev = ONBOARDING_STEPS[index - 1];
  const editable =
    status.verificationStatus === 'registered' || status.verificationStatus === 'more_info_required';

  return (
    <Screen>
      <Card>
        <H2>{humanize(status.verificationStatus)}</H2>
        <Muted>
          {editable
            ? 'Complete every step, then submit for review.'
            : 'Your application is in review — nothing more to do for now.'}
        </Muted>
        {status.rejectedReason && <ErrorText>Reason: {status.rejectedReason}</ErrorText>}
        <Button title="Back to app" onPress={() => router.replace('/(tabs)')} />
      </Card>

      {editable && (
        <Card>
          <Muted>
            Step {index + 1} of {ONBOARDING_STEPS.length}
          </Muted>
          <H2>{stepTitle(step)}</H2>
          <ErrorText>{error}</ErrorText>

          {step === 'profile' && (
            <View style={{ gap: 10 }}>
              <Text style={styles.label}>I can teach</Text>
              <View style={styles.row}>
                {TEACHING_CAPABILITIES.map((c) => (
                  <Chip key={c} label={humanize(c)} active={capability === c} onPress={() => setCapability(c)} />
                ))}
              </View>
              <Text style={styles.label}>Languages (comma separated)</Text>
              <TextInput style={styles.input} value={languages} onChangeText={setLanguages} />
              <Text style={styles.label}>Short bio</Text>
              <TextInput style={styles.input} value={bio} onChangeText={setBio} multiline />
              <Text style={styles.label}>Years of experience</Text>
              <TextInput style={styles.input} value={years} onChangeText={setYears} keyboardType="number-pad" />
              <Text style={styles.label}>Service area (geohash, ~5km)</Text>
              <TextInput style={styles.input} value={geohash} onChangeText={setGeohash} />
              <Button
                title="Save & continue"
                primary
                loading={busy}
                onPress={() =>
                  run(
                    () =>
                      api.updateProfile({
                        capability,
                        languages: languages.split(',').map((l) => l.trim()).filter(Boolean),
                        bio: bio || undefined,
                        yearsExperience: years ? Number(years) : undefined,
                        serviceGeohash5: geohash || undefined,
                      }),
                    'subjects',
                  )
                }
              />
            </View>
          )}

          {step === 'subjects' && (
            <View style={{ gap: 10 }}>
              <Muted>Pick a subject and set your hourly rate (within the band).</Muted>
              <View style={styles.row}>
                {subjects.map((s) => (
                  <Chip key={s.id} label={s.name} active={subjectId === s.id} onPress={() => setSubjectId(s.id)} />
                ))}
              </View>
              <Text style={styles.label}>Delivery</Text>
              <View style={styles.row}>
                {TEACHING_CAPABILITIES.map((c) => (
                  <Chip key={c} label={humanize(c)} active={mode === c} onPress={() => setMode(c)} />
                ))}
              </View>
              <Text style={styles.label}>Hourly rate (GH₵)</Text>
              <TextInput style={styles.input} value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
              <Button
                title="Add subject"
                disabled={busy || !subjectId || !rate}
                onPress={() =>
                  run(() =>
                    api.addSubject({
                      subjectId: subjectId as string,
                      mode,
                      hourlyRateMinor: Math.round(Number(rate) * 100),
                    }),
                  )
                }
              />
              {checklist.hasSubjects && <Muted>✓ At least one subject added.</Muted>}
              <Nav prev={prev} next={next} setStep={setStep} canNext={checklist.hasSubjects} />
            </View>
          )}

          {step === 'ghana_card' && (
            <View style={{ gap: 10 }}>
              <Text style={styles.label}>Ghana Card PIN</Text>
              <TextInput
                style={styles.input}
                value={card}
                onChangeText={setCard}
                autoCapitalize="characters"
                placeholder="GHA-123456789-0"
              />
              <Muted>
                By saving, you consent to Sua processing your Ghana Card for KYC (Act 843). It is
                encrypted and never shared.
              </Muted>
              <Button
                title="Save & consent"
                primary
                disabled={busy || !validateGhanaCard(card)}
                onPress={() => run(() => api.setGhanaCard(card.trim().toUpperCase()), 'documents')}
              />
              <Nav prev={prev} next={next} setStep={setStep} canNext={checklist.hasGhanaCard} />
            </View>
          )}

          {step === 'documents' && (
            <View style={{ gap: 10 }}>
              <Muted>Upload each required document.</Muted>
              {checklist.requiredDocuments.map((d) => (
                <View key={d.docType} style={styles.rowBetween}>
                  <Text style={styles.body}>
                    {d.uploaded ? '✓ ' : '• '}
                    {humanize(d.docType)}
                  </Text>
                  <Button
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
              <Nav
                prev={prev}
                next={next}
                setStep={setStep}
                canNext={checklist.requiredDocuments.every((d) => d.uploaded)}
              />
            </View>
          )}

          {step === 'references' && (
            <View style={{ gap: 10 }}>
              <Muted>
                Add at least {MIN_TEACHER_REFERENCES} referees ({checklist.referencesProvided} added).
              </Muted>
              <Text style={styles.label}>Name</Text>
              <TextInput style={styles.input} value={refName} onChangeText={setRefName} />
              <Text style={styles.label}>Phone</Text>
              <TextInput style={styles.input} value={refPhone} onChangeText={setRefPhone} keyboardType="phone-pad" />
              <Text style={styles.label}>Relationship</Text>
              <TextInput style={styles.input} value={refRel} onChangeText={setRefRel} />
              <Button
                title="Add referee"
                disabled={busy || !refName || !refRel || !isValidGhanaPhone(refPhone)}
                onPress={() =>
                  run(async () => {
                    await api.addReference({ refName, refPhone, relationship: refRel });
                    setRefName('');
                    setRefPhone('');
                    setRefRel('');
                  })
                }
              />
              <Nav
                prev={prev}
                next={next}
                setStep={setStep}
                canNext={checklist.referencesProvided >= MIN_TEACHER_REFERENCES}
              />
            </View>
          )}

          {step === 'safety' && (
            <View style={{ gap: 10 }}>
              <Muted>
                I agree to Sua&apos;s Child Safety &amp; Code of Conduct (v{CHILD_SAFETY_POLICY_VERSION}): I
                will safeguard every child, never be alone inappropriately, and report any concern.
              </Muted>
              {checklist.safetyDeclarationSigned ? (
                <Muted>✓ Signed.</Muted>
              ) : (
                <Button
                  title="I agree & sign"
                  primary
                  disabled={busy}
                  onPress={() => run(() => api.signSafetyDeclaration(CHILD_SAFETY_POLICY_VERSION), 'review')}
                />
              )}
              <Nav prev={prev} next={next} setStep={setStep} canNext={checklist.safetyDeclarationSigned} />
            </View>
          )}

          {step === 'review' && (
            <View style={{ gap: 8 }}>
              <Check ok={checklist.hasSubjects} label="Subjects added" />
              <Check ok={checklist.hasGhanaCard} label="Ghana Card saved" />
              <Check ok={checklist.kycConsentGranted} label="KYC consent granted" />
              <Check ok={checklist.requiredDocuments.every((d) => d.uploaded)} label="Required documents uploaded" />
              <Check ok={checklist.referencesProvided >= MIN_TEACHER_REFERENCES} label={`${MIN_TEACHER_REFERENCES} referees added`} />
              <Check ok={checklist.safetyDeclarationSigned} label="Child Safety declaration signed" />
              <Button
                title="Submit for review"
                primary
                disabled={busy || !checklist.canSubmit}
                onPress={() => run(() => api.submitVerification())}
              />
              <Button title="Back" onPress={() => setStep(prev)} />
            </View>
          )}
        </Card>
      )}
    </Screen>
  );
}

function Nav({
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
    <View style={styles.rowBetween}>
      {prev ? <Button title="Back" onPress={() => setStep(prev)} /> : <View />}
      {next ? <Button title="Next" primary disabled={!canNext} onPress={() => setStep(next)} /> : <View />}
    </View>
  );
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <View style={styles.checkItem}>
      <Text style={{ color: ok ? colors.brand : colors.muted }}>{ok ? '✓' : '○'}</Text>
      <Text style={ok ? styles.body : styles.muted}>{label}</Text>
    </View>
  );
}
