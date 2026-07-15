import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { activePricingBand } from '@sua/shared';
import type { TeacherSubjectDto, TeacherVerificationStatusDto, TeachingCapability } from '@sua/shared';
import {
  AlertNote,
  Badge,
  Button,
  Card,
  CheckCard,
  Chip,
  Field,
  GreenHeader,
  H1,
  InfoCard,
  Label,
  ListRow,
  Loading,
  Muted,
  ProgressSteps,
  Screen,
  UploadRow,
  CHILD_SAFETY_POLICY_VERSION,
  MIN_TEACHER_REFERENCES,
  ONBOARDING_STEPS,
  TEACHING_CAPABILITIES,
  colors,
  fonts,
  humanize,
  imagePickerUploader,
  isValidGhanaPhone,
  money,
  qk,
  stepTitle,
  styles,
  useApi,
  useToast,
  validateGhanaCard,
  type CatalogPricingBand,
  type CatalogSubject,
  type OnboardingStep,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

const uploader = imagePickerUploader;

/** Onboarding lets a teacher add up to this many subjects (each with its own rate). */
const MAX_SUBJECTS = 3;
/** Rates are set in Cedis; the pricing band is looked up in this currency. */
const RATE_CURRENCY = 'GHS';

const STEP_KICKER: Record<OnboardingStep, string> = {
  profile: 'Your profile',
  subjects: 'Subjects & rates',
  ghana_card: 'Identity',
  documents: 'Verification',
  references: 'Referees',
  safety: 'Child safety',
  review: 'Review',
};

export default function Onboarding() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();

  const [status, setStatus] = useState<TeacherVerificationStatusDto | null>(null);
  const [subjects, setSubjects] = useState<CatalogSubject[]>([]);
  const [bands, setBands] = useState<CatalogPricingBand[]>([]);
  const [step, setStep] = useState<OnboardingStep>('profile');
  const [busy, setBusy] = useState(false);

  const [fullName, setFullName] = useState('');
  const [capability, setCapability] = useState<TeachingCapability>('both');
  const [languages, setLanguages] = useState('English');
  const [bio, setBio] = useState('');
  const [years, setYears] = useState('');
  const [geohash, setGeohash] = useState('');
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [rate, setRate] = useState('');
  const [mySubjects, setMySubjects] = useState<TeacherSubjectDto[]>([]);
  const [card, setCard] = useState('');
  const [refName, setRefName] = useState('');
  const [refPhone, setRefPhone] = useState('');
  const [refRel, setRefRel] = useState('');
  const [safetyChecked, setSafetyChecked] = useState(false);

  const refresh = useCallback(async () => {
    const s = await api.getStatus();
    setStatus(s);
    await qc.invalidateQueries({ queryKey: qk.status });
  }, [api, qc]);

  useEffect(() => {
    Promise.all([
      api.getStatus(),
      api.getProfile().catch(() => null),
      api.listSubjects().catch(() => [] as CatalogSubject[]),
      api.listPricingBands().catch(() => [] as CatalogPricingBand[]),
    ])
      .then(([s, profile, subs, bnds]) => {
        setStatus(s);
        setSubjects(subs);
        setBands(bnds);
        if (profile) {
          setFullName(profile.fullName ?? '');
          setCapability(profile.capability ?? 'both');
          setLanguages((profile.languages ?? ['English']).join(', '));
          setBio(profile.bio ?? '');
          setYears(profile.yearsExperience ? String(profile.yearsExperience) : '');
          setGeohash(profile.serviceGeohash5 ?? '');
          setMySubjects(profile.subjects ?? []);
        }
      })
      .catch((err) => toast.error(messageOf(err)));
  }, [api, toast]);

  const run = useCallback(
    async (fn: () => Promise<unknown>, opts?: { next?: OnboardingStep; done?: string }) => {
      setBusy(true);
      try {
        await fn();
        await refresh();
        if (opts?.done) toast.success(opts.done);
        if (opts?.next) setStep(opts.next);
      } catch (err) {
        toast.error(messageOf(err));
      } finally {
        setBusy(false);
      }
    },
    [refresh, toast],
  );

  if (!status) return <Screen><Loading text="Loading…" /></Screen>;

  // --- approved: "You're verified!" ---
  if (status.verificationStatus === 'approved') {
    return (
      <Screen contentStyle={{ paddingTop: 80, alignItems: 'center', gap: 16 }}>
        <View style={ui.bigCircle}>
          <Text style={{ color: colors.brandInk, fontSize: 46 }}>✓</Text>
        </View>
        <H1 style={{ textAlign: 'center' }}>You’re verified!</H1>
        <Muted style={{ textAlign: 'center', fontSize: 15, lineHeight: 22 }}>
          Your profile is now live in search and your wallet is active. Families can book you.
        </Muted>
        <View style={[styles.row, { justifyContent: 'center' }]}>
          <Badge label="Verified" icon="check-decagram" tone="brand" />
          <Badge label="Wallet active" icon="wallet" tone="brand" />
        </View>
        <View style={{ alignSelf: 'stretch', marginTop: 12 }}>
          <Button title="Go to dashboard" primary onPress={() => router.replace('/(tabs)')} />
        </View>
      </Screen>
    );
  }

  // --- in review: spinner + timeline ---
  if (status.verificationStatus === 'documents_submitted' || status.verificationStatus === 'under_review') {
    const reviewing = status.verificationStatus === 'under_review';
    return (
      <Screen contentStyle={{ paddingTop: 64, alignItems: 'center', gap: 16 }}>
        <ActivityIndicator size="large" color={colors.brand} />
        <H1 style={{ textAlign: 'center' }}>Under review</H1>
        <Muted style={{ textAlign: 'center', fontSize: 15, lineHeight: 22 }}>
          Our team is checking your documents and calling your referees. Most teachers are approved within 24 hours.
        </Muted>
        <Card style={{ alignSelf: 'stretch', gap: 14 }}>
          <TimelineRow state="done" label="Documents submitted" />
          <TimelineRow state={reviewing ? 'active' : 'pending'} label="Admin review in progress" />
          <TimelineRow state="pending" label="Decision & wallet activation" index="3" />
        </Card>
        <Button title="Back to app" tone="ghost" onPress={() => router.replace('/(tabs)')} />
      </Screen>
    );
  }

  // --- the wizard ---
  const checklist = status.checklist;
  const index = ONBOARDING_STEPS.indexOf(step);
  const prev = ONBOARDING_STEPS[index - 1];
  const next = ONBOARDING_STEPS[index + 1];

  // Subjects step: constrain the typed rate to the selected subject's level band,
  // and cap the number of subjects. Rate is entered in Cedis → pesewas (× 100).
  const selectedSubject = subjects.find((s) => s.id === subjectId) ?? null;
  const activeBand = selectedSubject
    ? activePricingBand(bands, selectedSubject.levelId, RATE_CURRENCY)
    : null;
  const rateMinor = Math.round((Number(rate) || 0) * 100);
  const rateInBand =
    !activeBand || (rateMinor >= activeBand.minRateMinor && rateMinor <= activeBand.maxRateMinor);
  const canAddSubject = !!subjectId && rateMinor > 0 && rateInBand;
  const atSubjectCap = mySubjects.length >= MAX_SUBJECTS;
  const availableSubjects = subjects.filter((s) => !mySubjects.some((m) => m.subjectId === s.id));

  return (
    <Screen
      header={
        <GreenHeader
          subtitle={`Step ${index + 1} of ${ONBOARDING_STEPS.length} · ${STEP_KICKER[step]}`}
          title={stepTitle(step)}
          onBack={prev ? () => setStep(prev) : () => router.replace('/(tabs)')}
        >
          <View style={{ flex: 1 }}>
            <ProgressSteps total={ONBOARDING_STEPS.length} current={index + 1} onDark />
          </View>
        </GreenHeader>
      }
    >
      {status.rejectedReason ? <AlertNote tone="danger">Reason: {status.rejectedReason}</AlertNote> : null}

      {step === 'profile' && (
        <>
          <Field label="Full name (as on Ghana Card)" value={fullName} onChangeText={setFullName} placeholder="Kwabena Osei" />
          <Field label="Short bio" value={bio} onChangeText={setBio} multiline placeholder="GES-licensed Maths & Physics tutor…" />
          <View style={{ gap: 6 }}>
            <Label>I can teach</Label>
            <View style={styles.row}>
              {TEACHING_CAPABILITIES.map((c) => (
                <Chip key={c} label={humanize(c)} active={capability === c} onPress={() => setCapability(c)} />
              ))}
            </View>
          </View>
          <Field label="Languages (comma separated)" value={languages} onChangeText={setLanguages} placeholder="English, Twi" />
          <Field label="Years of experience" value={years} onChangeText={setYears} keyboardType="number-pad" placeholder="8" />
          <Field label="Service area (geohash, ~5 km)" value={geohash} onChangeText={setGeohash} placeholder="e.g. w3gv6" />
          <InfoCard icon="book-open-variant" title="Subjects & rates come next">
            On the next step you’ll add the subjects you teach and your hourly rates — you can update them
            anytime from your dashboard.
          </InfoCard>
          <AlertNote tone="warn" icon="map-marker">We store only a coarse service area (~5 km) — never your exact address.</AlertNote>
          <Button
            title="Continue to verification"
            primary
            loading={busy}
            onPress={() =>
              run(
                () =>
                  api.updateProfile({
                    fullName: fullName || undefined,
                    capability,
                    languages: languages.split(',').map((l) => l.trim()).filter(Boolean),
                    bio: bio || undefined,
                    yearsExperience: years ? Number(years) : undefined,
                    serviceGeohash5: geohash || undefined,
                  }),
                { next: 'subjects', done: 'Profile saved' },
              )
            }
          />
        </>
      )}

      {step === 'subjects' && (
        <>
          <Muted>
            Add the subjects you teach — up to {MAX_SUBJECTS}. Set an hourly rate within each level’s
            allowed range.
          </Muted>

          {atSubjectCap ? (
            <AlertNote tone="info" icon="check">
              You’ve added the maximum of {MAX_SUBJECTS} subjects. You can update them from your dashboard
              after approval.
            </AlertNote>
          ) : (
            <>
              <View style={{ gap: 6 }}>
                <Label>Subject</Label>
                <View style={styles.row}>
                  {availableSubjects.map((s) => (
                    <Chip key={s.id} label={s.name} active={subjectId === s.id} onPress={() => setSubjectId(s.id)} />
                  ))}
                </View>
              </View>

              <Field label="Hourly rate (GH₵)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="e.g. 90" />
              {selectedSubject && activeBand ? (
                <Muted style={rate && !rateInBand ? { color: colors.danger } : undefined}>
                  Allowed rate for {selectedSubject.name}: {money(activeBand.minRateMinor)} – {money(activeBand.maxRateMinor)} per hour
                </Muted>
              ) : selectedSubject ? (
                <Muted>Enter your hourly rate in Cedis for {selectedSubject.name}.</Muted>
              ) : (
                <Muted>Pick a subject above to see its allowed rate range.</Muted>
              )}

              <InfoCard icon="checkbox-marked-circle-outline" title={`Offered as: ${humanize(capability)}`}>
                Subjects use the way you teach from your profile. Change it on the profile step if needed.
              </InfoCard>

              <Button
                title="Add subject"
                tone="ghost"
                icon="plus"
                disabled={busy || !canAddSubject}
                onPress={() =>
                  run(
                    async () => {
                      const updated = await api.addSubject({
                        subjectId: subjectId as string,
                        mode: capability,
                        hourlyRateMinor: rateMinor,
                      });
                      setMySubjects(updated.subjects);
                      setSubjectId(null);
                      setRate('');
                    },
                    { done: 'Subject added' },
                  )
                }
              />
            </>
          )}

          {mySubjects.length > 0 && (
            <>
              <Label>Your subjects ({mySubjects.length} of {MAX_SUBJECTS})</Label>
              <Muted>Tap the bin to remove or replace a subject before you submit.</Muted>
              <Card style={{ gap: 16 }}>
                {mySubjects.map((s) => (
                  <ListRow
                    key={s.id}
                    icon="book-check-outline"
                    iconTone="brandSoft"
                    title={`${s.subjectName}${s.levelCode ? ` · ${s.levelCode}` : ''}`}
                    subtitle={`${humanize(s.mode)} · ${money(s.hourlyRateMinor, s.currency)}/hr`}
                    right={
                      <Button
                        title=""
                        icon="trash-can-outline"
                        tone="danger"
                        compact
                        full={false}
                        disabled={busy}
                        onPress={() =>
                          run(
                            async () => {
                              const updated = await api.removeSubject(s.id);
                              setMySubjects(updated.subjects);
                            },
                            { done: 'Subject removed' },
                          )
                        }
                      />
                    }
                  />
                ))}
              </Card>
            </>
          )}

          <StepNav onNext={next ? () => setStep(next) : undefined} canNext={checklist.hasSubjects} />
        </>
      )}

      {step === 'ghana_card' && (
        <>
          <Field
            label="Ghana Card PIN"
            value={card}
            onChangeText={setCard}
            autoCapitalize="characters"
            placeholder="GHA-123456789-0"
          />
          <AlertNote tone="info" icon="shield-lock">
            By saving, you consent to Sua processing your Ghana Card for KYC (Act 843). It is encrypted and never shared.
          </AlertNote>
          <Button
            title="Save & consent"
            primary
            disabled={busy || !validateGhanaCard(card)}
            loading={busy}
            onPress={() => run(() => api.setGhanaCard(card.trim().toUpperCase()), { next: 'documents', done: 'Ghana Card saved' })}
          />
          <StepNav onNext={next ? () => setStep(next) : undefined} canNext={checklist.hasGhanaCard} />
        </>
      )}

      {step === 'documents' && (
        <>
          <Muted>Upload each required document. A clear photo is fine.</Muted>
          {checklist.requiredDocuments.map((d) => (
            <UploadRow
              key={d.docType}
              title={humanize(d.docType)}
              status={d.uploaded ? 'uploaded' : 'required'}
              busy={busy}
              onPress={() =>
                run(async () => {
                  const key = await uploader.upload(api, d.docType);
                  await api.addDocument(d.docType, key);
                })
              }
            />
          ))}
          <UploadRow
            title="GES licence"
            status="optional"
            busy={busy}
            onPress={() =>
              run(async () => {
                const key = await uploader.upload(api, 'ges_licence');
                await api.addDocument('ges_licence', key);
              }, { done: 'GES licence uploaded' })
            }
          />
          <StepNav onNext={next ? () => setStep(next) : undefined} canNext={checklist.requiredDocuments.every((d) => d.uploaded)} />
        </>
      )}

      {step === 'references' && (
        <>
          <Muted>Add at least {MIN_TEACHER_REFERENCES} referees ({checklist.referencesProvided} added).</Muted>
          <Field label="Name" value={refName} onChangeText={setRefName} placeholder="Referee’s name" />
          <Field label="Phone" value={refPhone} onChangeText={setRefPhone} keyboardType="phone-pad" placeholder="+233…" />
          <Field label="Relationship" value={refRel} onChangeText={setRefRel} placeholder="e.g. Head teacher" />
          <Button
            title="Add referee"
            tone="ghost"
            disabled={busy || !refName || !refRel || !isValidGhanaPhone(refPhone)}
            onPress={() =>
              run(
                async () => {
                  await api.addReference({ refName, refPhone, relationship: refRel });
                  setRefName('');
                  setRefPhone('');
                  setRefRel('');
                },
                { done: 'Referee added' },
              )
            }
          />
          {checklist.referencesProvided >= MIN_TEACHER_REFERENCES ? (
            <AlertNote tone="info" icon="check">{checklist.referencesProvided} referees added.</AlertNote>
          ) : null}
          <StepNav onNext={next ? () => setStep(next) : undefined} canNext={checklist.referencesProvided >= MIN_TEACHER_REFERENCES} />
        </>
      )}

      {step === 'safety' && (
        <>
          <CheckCard
            title="Child-Safety & Code of Conduct"
            description={`I have read and sign the safeguarding declaration (v${CHILD_SAFETY_POLICY_VERSION}). I will safeguard every child, never be alone inappropriately, and report any concern.`}
            value={safetyChecked || checklist.safetyDeclarationSigned}
            onToggle={() => setSafetyChecked((v) => !v)}
          />
          {checklist.safetyDeclarationSigned ? (
            <AlertNote tone="info" icon="check">Declaration signed.</AlertNote>
          ) : (
            <Button
              title="I agree & sign"
              primary
              disabled={busy || !safetyChecked}
              loading={busy}
              onPress={() => run(() => api.signSafetyDeclaration(CHILD_SAFETY_POLICY_VERSION), { next: 'review', done: 'Declaration signed' })}
            />
          )}
          <StepNav onNext={next ? () => setStep(next) : undefined} canNext={checklist.safetyDeclarationSigned} />
        </>
      )}

      {step === 'review' && (
        <>
          <Card style={{ gap: 12 }}>
            <ReviewItem ok={checklist.hasSubjects} label="Subjects added" />
            <ReviewItem ok={checklist.hasGhanaCard} label="Ghana Card saved" />
            <ReviewItem ok={checklist.kycConsentGranted} label="KYC consent granted" />
            <ReviewItem ok={checklist.requiredDocuments.every((d) => d.uploaded)} label="Required documents uploaded" />
            <ReviewItem ok={checklist.referencesProvided >= MIN_TEACHER_REFERENCES} label={`${MIN_TEACHER_REFERENCES} referees added`} />
            <ReviewItem ok={checklist.safetyDeclarationSigned} label="Child-Safety declaration signed" />
          </Card>
          <Button
            title="Submit for review"
            primary
            loading={busy}
            disabled={busy || !checklist.canSubmit}
            onPress={() => run(() => api.submitVerification(), { done: 'Submitted for review' })}
          />
        </>
      )}
    </Screen>
  );
}

function StepNav({ onNext, canNext }: { onNext?: () => void; canNext: boolean }) {
  if (!onNext) return null;
  return <Button title="Next" primary disabled={!canNext} onPress={onNext} />;
}

function ReviewItem({ ok, label }: { ok: boolean; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: ok ? colors.brand : colors.sand, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: ok ? colors.brandInk : colors.faint, fontSize: 13 }}>{ok ? '✓' : '○'}</Text>
      </View>
      <Text style={{ fontFamily: ok ? fonts.medium : fonts.body, color: ok ? colors.ink : colors.muted, fontSize: 15 }}>{label}</Text>
    </View>
  );
}

function TimelineRow({ state, label, index }: { state: 'done' | 'active' | 'pending'; label: string; index?: string }) {
  const bg = state === 'done' ? colors.brand : state === 'active' ? colors.accent : colors.sand;
  const fg = state === 'pending' ? colors.faint : colors.brandInk;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: fg, fontSize: 13, fontFamily: fonts.semibold }}>{state === 'done' ? '✓' : state === 'active' ? '●' : index ?? '·'}</Text>
      </View>
      <Text style={{ fontFamily: state === 'pending' ? fonts.body : fonts.semibold, color: state === 'pending' ? colors.muted : colors.ink, fontSize: 15 }}>
        {label}
      </Text>
    </View>
  );
}

const ui = {
  bigCircle: { width: 108, height: 108, borderRadius: 54, backgroundColor: colors.brand, alignItems: 'center' as const, justifyContent: 'center' as const },
};
