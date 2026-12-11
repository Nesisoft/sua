import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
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
  ListRow,
  Loading,
  money,
  Muted,
  Screen,
  SectionTitle,
  colors,
  fonts,
  qk,
  styles,
  useApi,
  useLevels,
  usePricingBands,
  useProfile,
  useToast,
} from '@sua/mobile-core';
import { activePricingBand, type TeacherLevelDto } from '@sua/shared';
import { messageOf } from '../src/errors';

const RATE_CURRENCY = 'GHS';
const sortLevels = (l: TeacherLevelDto[]) => [...l].sort((a, b) => a.levelId - b.levelId);

/** Post-approval editor for the tutor's per-level session rates (per-session model). */
export default function Levels() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const profile = useProfile();
  const catalog = useLevels();
  const bands = usePricingBands();

  const [levels, setLevels] = useState<TeacherLevelDto[]>([]);
  const [levelId, setLevelId] = useState<number | null>(null);
  const [rate, setRate] = useState('');

  useEffect(() => {
    if (profile.data?.levels) setLevels(sortLevels(profile.data.levels));
  }, [profile.data?.levels]);

  const save = useMutation({
    mutationFn: (next: TeacherLevelDto[]) =>
      api.setMyLevels({
        levels: next.map((l) => ({ levelId: l.levelId, hourlyRateMinor: l.hourlyRateMinor, currency: l.currency })),
      }),
    onSuccess: async (updated) => {
      setLevels(sortLevels(updated.levels));
      await qc.invalidateQueries({ queryKey: qk.profile });
      toast.success('Rates updated');
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const activeBand = levelId != null ? activePricingBand(bands.data ?? [], levelId, RATE_CURRENCY) : null;
  const rateMinor = Math.round((Number(rate) || 0) * 100);
  const rateInBand = !activeBand || (rateMinor >= activeBand.minRateMinor && rateMinor <= activeBand.maxRateMinor);
  const canAdd = levelId != null && rateMinor > 0 && rateInBand && !save.isPending;
  const selected = (catalog.data ?? []).find((l) => l.id === levelId) ?? null;
  const available = (catalog.data ?? []).filter((l) => !levels.some((m) => m.levelId === l.id));

  const addLevel = () => {
    if (!canAdd || levelId == null) return;
    save.mutate([
      ...levels.filter((l) => l.levelId !== levelId),
      {
        levelId,
        levelCode: selected?.code ?? '',
        levelName: selected?.name ?? '',
        hourlyRateMinor: rateMinor,
        currency: RATE_CURRENCY,
      },
    ]);
    setLevelId(null);
    setRate('');
  };

  return (
    <Screen header={<GreenHeader title="Levels & rates" subtitle="What you charge per session" onBack={() => router.back()} compact />}>
      <AlertNote tone="info" icon="cash-multiple">
        Families pay per session. Set your rate per class level — a session covers up to 3 subjects at that
        level and is charged once as your rate × the session’s hours.
      </AlertNote>

      {profile.isLoading ? (
        <Loading />
      ) : levels.length === 0 ? (
        <Muted style={{ textAlign: 'center', marginVertical: 8 }}>No levels priced yet — add your first below.</Muted>
      ) : (
        <Card style={{ gap: 16 }}>
          {levels.map((l) => (
            <ListRow
              key={l.levelId}
              icon="cash-multiple"
              iconTone="brandSoft"
              title={`${l.levelName || l.levelCode} · ${money(l.hourlyRateMinor, l.currency)}/hr`}
              subtitle="Per session (rate × hours)"
              right={
                <Button
                  title=""
                  icon="trash-can-outline"
                  tone="danger"
                  compact
                  full={false}
                  loading={save.isPending}
                  onPress={() => save.mutate(levels.filter((x) => x.levelId !== l.levelId))}
                />
              }
            />
          ))}
        </Card>
      )}

      <SectionTitle>Add or update a level</SectionTitle>
      <Card style={{ gap: 14 }}>
        <View style={{ gap: 8 }}>
          <Label>Class level</Label>
          {available.length === 0 ? (
            <Muted>You’ve priced every level. Remove one above to change its rate.</Muted>
          ) : (
            <View style={styles.row}>
              {available.map((l) => (
                <Chip key={l.id} label={l.code} active={levelId === l.id} onPress={() => setLevelId(l.id)} />
              ))}
            </View>
          )}
        </View>
        {levelId != null && (
          <>
            <Field label="Rate per hour (GH₵)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="e.g. 90" />
            {activeBand ? (
              <Muted style={rate && !rateInBand ? { color: colors.danger } : undefined}>
                Allowed rate for {selected?.name ?? 'this level'}: {money(activeBand.minRateMinor)} – {money(activeBand.maxRateMinor)} per hour
              </Muted>
            ) : (
              <Muted>Enter your per-hour rate in Cedis for {selected?.name ?? 'this level'}.</Muted>
            )}
            <Button title="Save level rate" primary icon="plus" disabled={!canAdd} loading={save.isPending} onPress={addLevel} />
          </>
        )}
      </Card>

      <Text style={{ textAlign: 'center', color: colors.muted, fontFamily: fonts.body, fontSize: 12, marginTop: 4 }}>
        Rate changes apply to new bookings; existing contracts keep their agreed rate.
      </Text>
    </Screen>
  );
}
