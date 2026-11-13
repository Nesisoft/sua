import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { activePricingBand, encodeGeohash, isGeohash, serviceAreaSatisfied } from '@sua/shared';
import type {
  TeacherDocumentDto,
  TeacherLevelDto,
  TeacherReferenceDto,
  TeacherSubjectDto,
  TeacherVerificationStatusDto,
  TeachingCapability,
} from '@sua/shared';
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
  MIN_TEACHER_REFERENCES,
  ONBOARDING_STEPS,
  ProfilePhotoCard,
  TEACHING_CAPABILITIES,
  colors,
  fonts,
  getCurrentFix,
  humanize,
  imagePickerUploader,
  isValidGhanaPhone,
  money,
  qk,
  stepTitle,
  styles,
  useApi,
  useToast,
  usePolicy,
  useProfile,
  PolicyDocument,
  validateGhanaCard,
  type CatalogLevel,
  type CatalogPricingBand,
  type CatalogSubject,
  type OnboardingStep,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

const uploader = imagePickerUploader;

/** Onboarding lets a teacher list up to this many subjects as strengths. */
const MAX_SUBJECTS = 3;
/** Rates are set in Cedis; the pricing band is looked up in this currency. */
const RATE_CURRENCY = 'GHS';

/** The Child-Safety & Code of Conduct a tutor reads before signing the declaration. */
const STEP_KICKER: Record<OnboardingStep, string> = {
  profile: 'Your profile',
  levels: 'Levels & rates',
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
  const [levelsCatalog, setLevelsCatalog] = useState<CatalogLevel[]>([]);
  const [bands, setBands] = useState<CatalogPricingBand[]>([]);
  const [step, setStep] = useState<OnboardingStep>('profile');
  const [busy, setBusy] = useState(false);

  const [fullName, setFullName] = useState('');
  const [capability, setCapability] = useState<TeachingCapability>('both');
  const [languages, setLanguages] = useState('English');
  const [bio, setBio] = useState('');
  const [years, setYears] = useState('');
  const [geohash, setGeohash] = useState('');
  const [locating, setLocating] = useState(false);
  // Per-session model: pricing is per LEVEL; subjects are strengths (no rate).
  const [levelId, setLevelId] = useState<number | null>(null);
  const [levelRate, setLevelRate] = useState('');
  const [myLevels, setMyLevels] = useState<TeacherLevelDto[]>([]);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [mySubjects, setMySubjects] = useState<TeacherSubjectDto[]>([]);
  const [myReferences, setMyReferences] = useState<TeacherReferenceDto[]>([]);
  const [myDocuments, setMyDocuments] = useState<TeacherDocumentDto[]>([]);
  const [card, setCard] = useState('');
  const [refName, setRefName] = useState('');
  const [refPhone, setRefPhone] = useState('');
  const [refRel, setRefRel] = useState('');
  const [safetyChecked, setSafetyChecked] = useState(false);

  // The version to sign comes from the server, never from a compiled-in constant.
  // It used to be an EXPO_PUBLIC_* baked into the bundle, so the day
  // POLICY_VERSION_CHILD_SAFETY was bumped every installed build would have
  // 400'd on "the current version is X" — nobody could re-sign, and gate-2
  // submission would have been blocked for the whole tutor base until a store
  // release. A child-safety policy update has to be shippable on its own.
  // The photo card reads and invalidates qk.profile itself; this screen's own
  // profile fetch only seeds form fields, so it has no photo state to share.
  const photoProfile = useProfile();
  const safetyPolicy = usePolicy('child_safety');
  const safetyVersion = safetyPolicy.data?.version ?? null;

  const refresh = useCallback(async () => {
    // Refetch status + the profile's lists so add/remove of subjects, referees and
    // documents reflects immediately (form fields like name/bio are left untouched).
    const [s, profile] = await Promise.all([api.getStatus(), api.getProfile().catch(() => null)]);
    setStatus(s);
    if (profile) {
      setMyLevels(profile.levels ?? []);
      setMySubjects(profile.subjects ?? []);
      setMyReferences(profile.references ?? []);
      setMyDocuments(profile.documents ?? []);
    }
    await qc.invalidateQueries({ queryKey: qk.status });
  }, [api, qc]);

  useEffect(() => {
    Promise.all([
      api.getStatus(),
      api.getProfile().catch(() => null),
      api.listSubjects().catch(() => [] as CatalogSubject[]),
      api.listLevels().catch(() => [] as CatalogLevel[]),
      api.listPricingBands().catch(() => [] as CatalogPricingBand[]),
    ])
      .then(([s, profile, subs, lvls, bnds]) => {
        setStatus(s);
        setSubjects(subs);
        setLevelsCatalog(lvls);
        setBands(bnds);
        if (profile) {
          setFullName(profile.fullName ?? '');
          setCapability(profile.capability ?? 'both');
          setLanguages((profile.languages ?? ['English']).join(', '));
          setBio(profile.bio ?? '');
          setYears(profile.yearsExperience ? String(profile.yearsExperience) : '');
          setGeohash(profile.serviceGeohash5 ?? '');
          setMyLevels(profile.levels ?? []);
          setMySubjects(profile.subjects ?? []);
          setMyReferences(profile.references ?? []);
          setMyDocuments(profile.documents ?? []);
        }
      })
      .catch((err) => toast.error(messageOf(err)));
  }, [api, toast]);

  // Typing a geohash by hand is not something a tutor can reasonably do, which
  // is most of why so few of them have a service area. The 200m accuracy floor
  // the lesson-location picker enforces is deliberately NOT applied: that one
  // sends a stranger to a door, this picks a ~5km cell, so a coarse fix is still
  // the right cell and refusing it would help nobody.
  const useMyArea = useCallback(async () => {
    setLocating(true);
    try {
      const res = await getCurrentFix();
      if (!res.ok) {
        toast.error(
          res.reason === 'denied'
            ? 'Location permission is off \u2014 turn it on, or type your area code below.'
            : 'Couldn\u2019t read your location. Type your area code below instead.',
        );
        return;
      }
      setGeohash(encodeGeohash(res.fix.latitude, res.fix.longitude));
      toast.show('Service area set from your current location');
    } finally {
      setLocating(false);
    }
  }, [toast]);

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

  // Levels & rates step: a per-session rate per level (the pricing gate),
  // validated against the level's band. Rate is entered in Cedis → pesewas (× 100).
  const activeLevelBand = levelId != null ? activePricingBand(bands, levelId, RATE_CURRENCY) : null;
  const levelRateMinor = Math.round((Number(levelRate) || 0) * 100);
  const levelRateInBand =
    !activeLevelBand ||
    (levelRateMinor >= activeLevelBand.minRateMinor && levelRateMinor <= activeLevelBand.maxRateMinor);
  const canAddLevel = levelId != null && levelRateMinor > 0 && levelRateInBand;
  const selectedLevel = levelsCatalog.find((l) => l.id === levelId) ?? null;
  const availableLevels = levelsCatalog.filter((l) => !myLevels.some((m) => m.levelId === l.id));

  // Strengths (subjects) are optional and carry no rate under the per-session model,
  // and are scoped to the levels the tutor actually prices. The GES catalog stores a
  // subject per level, so the same NAME recurs as distinct rows ('English Language'
  // exists at Primary, JHS and SHS): an unscoped list renders identical chips and an
  // SHS tutor can silently add the Primary row.
  const atSubjectCap = mySubjects.length >= MAX_SUBJECTS;
  const pricedLevelIds = new Set(myLevels.map((l) => l.levelId));
  const subjectsByLevel = [...myLevels]
    .sort((a, b) => a.levelId - b.levelId)
    .map((l) => ({
      level: l,
      options: subjects.filter(
        (s) => s.levelId === l.levelId && !mySubjects.some((m) => m.subjectId === s.id),
      ),
    }))
    .filter((g) => g.options.length > 0);
  const availableSubjects = subjectsByLevel.flatMap((g) => g.options);
  // A level can be removed after a subject was picked — drop the selection rather
  // than adding a strength at a level the tutor no longer teaches.
  const activeSubjectId = availableSubjects.some((s) => s.id === subjectId) ? subjectId : null;

  // setMyLevels is replace-all — persist the whole list on each add/remove.
  const persistLevels = async (nextLevels: TeacherLevelDto[]) => {
    const updated = await api.setMyLevels({
      levels: nextLevels.map((l) => ({
        levelId: l.levelId,
        hourlyRateMinor: l.hourlyRateMinor,
        currency: l.currency,
      })),
    });
    setMyLevels(updated.levels);
  };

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
      {/* What the reviewer actually said. `rejectedReason` is only written on a
          rejection, so a tutor told "more information needed" — a decision that
          REQUIRES a note — previously saw nothing at all and had to guess, with
          their livelihood blocked meanwhile. */}
      {status.verificationStatus === 'more_info_required' && (status.reviewerNote || status.rejectedReason) ? (
        <AlertNote tone="warn" icon="information-outline">
          What we still need: {status.reviewerNote ?? status.rejectedReason}
        </AlertNote>
      ) : status.rejectedReason || status.reviewerNote ? (
        <AlertNote tone="danger">Reason: {status.rejectedReason ?? status.reviewerNote}</AlertNote>
      ) : null}

      {step === 'profile' && (
        <>
          <ProfilePhotoCard profile={photoProfile.data} onChanged={() => void refresh()} />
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
          <View style={{ gap: 8 }}>
            <Label>Where you teach</Label>
            <Muted>
              Families search by distance from home, so this is what puts you in front of the right
              neighbourhood. Sua stores a coarse ~5km area only — never your address.
            </Muted>
            <Button
              title={locating ? 'Finding you…' : 'Use my current location'}
              tone="ghost"
              icon="crosshairs-gps"
              loading={locating}
              onPress={() => void useMyArea()}
            />
            <Field label="Area code" value={geohash} onChangeText={setGeohash} autoCapitalize="none" placeholder="e.g. w3gv6" />
            {geohash.trim() !== '' && !isGeohash(geohash) ? (
              <Muted style={{ color: colors.danger }}>
                That is not a valid area code — use the button above to set it from where you are.
              </Muted>
            ) : null}
          </View>
          {!serviceAreaSatisfied(capability, geohash) ? (
            <AlertNote tone="warn" icon="map-marker-alert-outline">
              Set your area before you submit — families searching near them won’t see you without it.
            </AlertNote>
          ) : null}
          <InfoCard icon="book-open-variant" title="Levels & rates come next">
            On the next step you’ll set your per-session rate for each class level you teach, and list a few
            subjects as your strengths — you can update them anytime from your dashboard.
          </InfoCard>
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
                { next: 'levels', done: 'Profile saved' },
              )
            }
          />
        </>
      )}

      {step === 'levels' && (
        <>
          <Muted>
            Families pay per session. Set your rate per class level you teach — a session covers up to 3
            subjects at that level and is charged once as your rate × the session’s hours.
          </Muted>

          {/* --- Levels & rates (the pricing gate) --- */}
          <Label>Class level</Label>
          {availableLevels.length === 0 ? (
            <Muted>You’ve priced every level. Remove one below to change its rate.</Muted>
          ) : (
            <View style={styles.row}>
              {availableLevels.map((l) => (
                <Chip key={l.id} label={l.code} active={levelId === l.id} onPress={() => setLevelId(l.id)} />
              ))}
            </View>
          )}

          {levelId != null && (
            <>
              <Field
                label="Rate per hour (GH₵)"
                value={levelRate}
                onChangeText={setLevelRate}
                keyboardType="decimal-pad"
                placeholder="e.g. 90"
              />
              {activeLevelBand ? (
                <Muted style={levelRate && !levelRateInBand ? { color: colors.danger } : undefined}>
                  Allowed rate for {selectedLevel?.name ?? 'this level'}: {money(activeLevelBand.minRateMinor)} – {money(activeLevelBand.maxRateMinor)} per hour
                </Muted>
              ) : (
                <Muted>Enter your per-hour rate in Cedis for {selectedLevel?.name ?? 'this level'}.</Muted>
              )}
              <Button
                title="Add level rate"
                tone="ghost"
                icon="plus"
                disabled={busy || !canAddLevel}
                onPress={() =>
                  run(
                    async () => {
                      await persistLevels([
                        ...myLevels.filter((l) => l.levelId !== levelId),
                        {
                          levelId: levelId as number,
                          levelCode: selectedLevel?.code ?? '',
                          levelName: selectedLevel?.name ?? '',
                          hourlyRateMinor: levelRateMinor,
                          currency: RATE_CURRENCY,
                        },
                      ]);
                      setLevelId(null);
                      setLevelRate('');
                    },
                    { done: 'Level rate saved' },
                  )
                }
              />
            </>
          )}

          {myLevels.length > 0 && (
            <>
              <Label>Your levels &amp; rates</Label>
              <Card style={{ gap: 16 }}>
                {myLevels.map((l) => (
                  <ListRow
                    key={l.levelId}
                    icon="cash-multiple"
                    iconTone="brandSoft"
                    title={`${l.levelName || l.levelCode} · ${money(l.hourlyRateMinor, l.currency)}/hr`}
                    subtitle="Per session (rate × hours), covers up to 3 subjects"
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
                            () => persistLevels(myLevels.filter((x) => x.levelId !== l.levelId)),
                            { done: 'Level removed' },
                          )
                        }
                      />
                    }
                  />
                ))}
              </Card>
            </>
          )}

          {/* --- Strengths (subjects, optional) --- */}
          <Label>Your strengths (optional)</Label>
          <Muted>
            List a few subjects you’re strong in — up to {MAX_SUBJECTS}, from the class levels you teach.
            Families see these on your profile; they don’t change your price.
          </Muted>
          {myLevels.length === 0 ? (
            <AlertNote tone="info">
              Add a class level and rate above first — your strengths are the subjects you teach at those
              levels.
            </AlertNote>
          ) : (
            !atSubjectCap && (
              <>
                {subjectsByLevel.map(({ level, options }) => (
                  <View key={level.levelId} style={{ gap: 8 }}>
                    {/* The level heading is load-bearing, not decoration: the same subject
                        name exists at several levels, so the chips alone are ambiguous. */}
                    {subjectsByLevel.length > 1 && <Muted>{level.levelName}</Muted>}
                    <View style={styles.row}>
                      {options.map((s) => (
                        <Chip
                          key={s.id}
                          label={s.name}
                          active={activeSubjectId === s.id}
                          onPress={() => setSubjectId(s.id)}
                        />
                      ))}
                    </View>
                  </View>
                ))}
                {availableSubjects.length === 0 && (
                  <Muted>You’ve listed every subject available at your levels.</Muted>
                )}
                <Button
                  title="Add strength"
                  tone="ghost"
                  icon="plus"
                  disabled={busy || !activeSubjectId}
                  onPress={() =>
                    run(
                      async () => {
                        const updated = await api.addSubject({
                          subjectId: activeSubjectId as string,
                          mode: capability,
                        });
                        setMySubjects(updated.subjects);
                        setSubjectId(null);
                      },
                      { done: 'Strength added' },
                    )
                  }
                />
              </>
            )
          )}

          {mySubjects.length > 0 && (
            <Card style={{ gap: 16 }}>
              {mySubjects.map((s) => (
                <ListRow
                  key={s.id}
                  icon="book-check-outline"
                  iconTone="brandSoft"
                  title={`${s.subjectName}${s.levelCode ? ` · ${s.levelCode}` : ''}`}
                  subtitle={
                    pricedLevelIds.has(s.levelId)
                      ? 'Strength'
                      : 'You no longer teach this level — remove it, or price the level above'
                  }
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
                          { done: 'Strength removed' },
                        )
                      }
                    />
                  }
                />
              ))}
            </Card>
          )}

          <StepNav onNext={next ? () => setStep(next) : undefined} canNext={checklist.hasLevels} />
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
          {/* Consent to processing you cannot read about is not informed consent
              under Act 843. The old line here also said the card is "never
              shared", which the notice itself cannot promise (it is held by
              our storage provider, and a court can compel it). */}
          <AlertNote tone="info" icon="shield-lock">
            By saving, you consent to Sua using your Ghana Card and documents to check who you are (Act 843). They
            are encrypted, families never see them, and only Sua’s verification staff can open them.
          </AlertNote>
          <Button
            title="Read the Identity Verification Notice"
            tone="ghost"
            compact
            icon="card-account-details-outline"
            onPress={() => router.push('/legal/kyc_processing')}
          />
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
            status={myDocuments.some((d) => d.docType === 'ges_licence') ? 'uploaded' : 'optional'}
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
          <Muted>Add {MIN_TEACHER_REFERENCES} referees we can call to vouch for you.</Muted>

          {myReferences.length >= MIN_TEACHER_REFERENCES ? (
            <AlertNote tone="info" icon="check">
              {myReferences.length} referees added. Remove one below to change it.
            </AlertNote>
          ) : (
            <>
              <Field label="Name" value={refName} onChangeText={setRefName} placeholder="Referee’s name" />
              <Field label="Phone" value={refPhone} onChangeText={setRefPhone} keyboardType="phone-pad" placeholder="+233…" />
              <Field label="Relationship" value={refRel} onChangeText={setRefRel} placeholder="e.g. Head teacher" />
              <Button
                title="Add referee"
                tone="ghost"
                icon="plus"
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
            </>
          )}

          {myReferences.length > 0 && (
            <>
              <Label>Your referees ({myReferences.length} of {MIN_TEACHER_REFERENCES})</Label>
              <Card style={{ gap: 16 }}>
                {myReferences.map((r) => (
                  <ListRow
                    key={r.id}
                    icon="account-tie-outline"
                    iconTone="brandSoft"
                    title={r.refName}
                    subtitle={`${r.relationship} · ${r.refPhone}`}
                    right={
                      <Button
                        title=""
                        icon="trash-can-outline"
                        tone="danger"
                        compact
                        full={false}
                        disabled={busy}
                        onPress={() => run(() => api.removeReference(r.id), { done: 'Referee removed' })}
                      />
                    }
                  />
                ))}
              </Card>
            </>
          )}

          <StepNav onNext={next ? () => setStep(next) : undefined} canNext={myReferences.length >= MIN_TEACHER_REFERENCES} />
        </>
      )}

      {step === 'safety' && (
        <>
          <Muted>Please read the Child-Safety &amp; Code of Conduct, then sign to continue.</Muted>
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
            <ScrollView style={{ maxHeight: 300 }} nestedScrollEnabled showsVerticalScrollIndicator>
              <View style={{ gap: 14, paddingVertical: 10 }}>
                {/* The published document, fetched — so the text a tutor signs can
                    never drift from the version stamped on their declaration. */}
                <PolicyDocument type="child_safety" />
              </View>
            </ScrollView>
          </View>

          <CheckCard
            title="Child-Safety & Code of Conduct"
            description={`I have read and sign the safeguarding declaration${safetyVersion ? ` (v${safetyVersion})` : ''}. I will safeguard every child, never be alone inappropriately, and report any concern.`}
            value={safetyChecked || checklist.safetyDeclarationSigned}
            onToggle={() => setSafetyChecked((v) => !v)}
          />
          {checklist.safetyDeclarationSigned ? (
            <AlertNote tone="info" icon="check">Declaration signed.</AlertNote>
          ) : (
            <>
              {/* Never guess the version: signing the wrong one is refused by the
                  server, and a tutor cannot sign a document that failed to load. */}
              {!safetyVersion && !safetyPolicy.isLoading ? (
                <AlertNote tone="warn" icon="cloud-off-outline">
                  We couldn&apos;t load the declaration. Check your connection and try again.
                </AlertNote>
              ) : null}
              <Button
                title="I agree & sign"
                primary
                disabled={busy || !safetyChecked || !safetyVersion}
                loading={busy || safetyPolicy.isLoading}
                onPress={() =>
                  safetyVersion &&
                  run(() => api.signSafetyDeclaration(safetyVersion), { next: 'review', done: 'Declaration signed' })
                }
              />
            </>
          )}
          <StepNav onNext={next ? () => setStep(next) : undefined} canNext={checklist.safetyDeclarationSigned} />
        </>
      )}

      {step === 'review' && (
        <>
          <Card style={{ gap: 12 }}>
            {/* The submit gate is a priced LEVEL, not a subject — subjects are
                optional strengths under the per-session model. */}
            <ReviewItem ok={checklist.hasLevels} label="Class levels & rates set" />
            <ReviewItem ok={checklist.hasServiceArea} label="Service area set" />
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
