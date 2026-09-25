import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertNote,
  Button,
  Card,
  Chip,
  Field,
  GreenHeader,
  Label,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  colors,
  getCurrentFix,
  qk,
  styles,
  useApi,
  useProfile,
  useToast,
} from '@sua/mobile-core';
import { encodeGeohash, isGeohash, GEOHASH5_APPROX_KM, type TeachingCapability } from '@sua/shared';
import { messageOf } from '../src/errors';

const CAPABILITIES: TeachingCapability[] = ['in_person', 'virtual', 'both'];
const CAPABILITY_LABEL: Record<TeachingCapability, string> = {
  in_person: 'In person',
  virtual: 'Online',
  both: 'Both',
};

/**
 * Editing the details a tutor gave during onboarding, AFTER they are approved.
 *
 * Until now the onboarding wizard was the only place `updateProfile` was ever
 * called, and it early-returns a static page once a tutor is approved — so a
 * tutor who moved house could not change their service area and kept being
 * matched to their old neighbourhood, and one who lost transport could not stop
 * being offered for in-person lessons. The Privacy Policy meanwhile tells them
 * "Correct it. Edit your details in the app."
 *
 * The legal name is deliberately NOT editable here. It is what the Ghana Card
 * was checked against, and it is what families see in search; letting an
 * approved tutor rename themselves would quietly undo the identity check that
 * approval was based on. Changing it is a support job, not a self-serve one.
 */
export default function ProfileDetails() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const profile = useProfile();

  const [capability, setCapability] = useState<TeachingCapability>('both');
  const [languages, setLanguages] = useState('');
  const [bio, setBio] = useState('');
  const [years, setYears] = useState('');
  const [geohash, setGeohash] = useState('');
  const [locating, setLocating] = useState(false);
  const [seeded, setSeeded] = useState(false);

  // Seed once: a refetch mid-edit must not overwrite what they are typing.
  useEffect(() => {
    if (seeded || !profile.data) return;
    const p = profile.data;
    setCapability(p.capability);
    setLanguages((p.languages ?? []).join(', '));
    setBio(p.bio ?? '');
    setYears(p.yearsExperience ? String(p.yearsExperience) : '');
    setGeohash(p.serviceGeohash5 ?? '');
    setSeeded(true);
  }, [profile.data, seeded]);

  const useMyArea = async () => {
    setLocating(true);
    try {
      const res = await getCurrentFix();
      if (!res.ok) {
        toast.error(
          res.reason === 'denied'
            ? 'Location permission is off — turn it on or type your area code below.'
            : 'Couldn’t read your location. Type your area code below instead.',
        );
        return;
      }
      // Deliberately NOT the 200m floor the lesson-location picker enforces: that
      // one sends a stranger to a door, this one picks a ~5km cell, so a coarse
      // fix is still the right cell and refusing it would help nobody.
      setGeohash(encodeGeohash(res.fix.latitude, res.fix.longitude));
      toast.show('Service area set from your current location');
    } finally {
      setLocating(false);
    }
  };

  const save = useMutation({
    mutationFn: () =>
      api.updateProfile({
        capability,
        languages: languages
          .split(',')
          .map((l) => l.trim())
          .filter(Boolean),
        bio: bio.trim() || undefined,
        yearsExperience: years ? Number(years) : undefined,
        serviceGeohash5: geohash.trim().toLowerCase() || undefined,
      }),
    onSuccess: async () => {
      toast.success('Profile updated');
      // Discovery reads the profile, so anything cached about this tutor is stale.
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.profile }),
        qc.invalidateQueries({ queryKey: qk.status }),
      ]);
      router.back();
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const areaValid = geohash.trim() === '' || isGeohash(geohash);
  const yearsValid = years === '' || (Number.isInteger(Number(years)) && Number(years) >= 0);

  return (
    <Screen header={<GreenHeader title="Your details" onBack={() => router.back()} compact />}>
      {profile.isLoading && !profile.data ? <Loading text="Loading your profile…" /> : null}

      {profile.data ? (
        <>
          <Card style={{ gap: 14 }}>
            <View style={{ gap: 6 }}>
              <Label>Full name</Label>
              <Muted>
                {profile.data.fullName ?? '—'} · verified against your Ghana Card, so it can only be
                changed by Sua. Tap Help on your profile if it is wrong.
              </Muted>
            </View>

            <View style={{ gap: 8 }}>
              <Label>I can teach</Label>
              <View style={styles.row}>
                {CAPABILITIES.map((c) => (
                  <Chip
                    key={c}
                    label={CAPABILITY_LABEL[c]}
                    active={capability === c}
                    onPress={() => setCapability(c)}
                  />
                ))}
              </View>
              <Muted>
                This changes who can book you from now on. Lessons already arranged keep the mode
                they were booked with — ask for a change from the arrangement itself.
              </Muted>
            </View>

            <Field
              label="Languages (comma separated)"
              value={languages}
              onChangeText={setLanguages}
              placeholder="English, Twi"
            />
            <Field label="Short bio" value={bio} onChangeText={setBio} multiline />
            <Field
              label="Years of experience"
              value={years}
              onChangeText={setYears}
              keyboardType="number-pad"
            />
            {!yearsValid ? <Muted style={{ color: colors.danger }}>Enter a whole number of years.</Muted> : null}
          </Card>

          <SectionTitle>Where you teach</SectionTitle>
          <Card style={{ gap: 12 }}>
            <Muted>
              Families search by distance, so this is what puts you in front of the right
              neighbourhood. Sua stores a coarse ~{GEOHASH5_APPROX_KM}km area only — never your
              address.
            </Muted>
            <Button
              title={locating ? 'Finding you…' : 'Use my current location'}
              tone="ghost"
              icon="crosshairs-gps"
              loading={locating}
              onPress={() => void useMyArea()}
            />
            <Field
              label="Area code"
              value={geohash}
              onChangeText={setGeohash}
              autoCapitalize="none"
              placeholder="e.g. ebzze"
            />
            {!areaValid ? (
              <Muted style={{ color: colors.danger }}>
                That is not a valid area code — use the button above to set it from where you are.
              </Muted>
            ) : null}
            {geohash.trim() === '' ? (
              <AlertNote tone="warn" icon="map-marker-alert-outline">
                Without an area you show up last with no distance beside your name, and you’re left
                out completely when a family filters for tutors near them.
              </AlertNote>
            ) : null}
          </Card>

          <Button
            title="Save changes"
            primary
            loading={save.isPending}
            disabled={save.isPending || !areaValid || !yearsValid}
            onPress={() => save.mutate()}
          />
        </>
      ) : null}

      {profile.isError && !profile.data ? (
        <Card>
          <Muted>We couldn’t load your profile just now. Check your connection and try again.</Muted>
          <Button title="Try again" tone="ghost" onPress={() => void profile.refetch()} />
        </Card>
      ) : null}
    </Screen>
  );
}
