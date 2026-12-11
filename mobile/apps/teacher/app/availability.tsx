import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertNote,
  Button,
  Card,
  Chip,
  GreenHeader,
  Label,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  colors,
  fonts,
  qk,
  styles,
  useApi,
  useAvailabilityWindows,
  useToast,
} from '@sua/mobile-core';
import { validateAvailabilityWindows, type TeacherAvailabilityWindow } from '@sua/shared';
import { messageOf } from '../src/errors';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIMES = Array.from({ length: 16 }, (_, i) => `${String(6 + i).padStart(2, '0')}:00`); // 06:00–21:00
const fmt = (t: string) => {
  const h = Number(t.slice(0, 2));
  return `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;
};
const sortWindows = (w: TeacherAvailabilityWindow[]) =>
  [...w].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));

export default function Availability() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const query = useAvailabilityWindows();

  const [windows, setWindows] = useState<TeacherAvailabilityWindow[]>([]);
  const [weekday, setWeekday] = useState(1);
  const [startTime, setStartTime] = useState('15:00');
  const [endTime, setEndTime] = useState('18:00');

  useEffect(() => {
    if (query.data) setWindows(sortWindows(query.data));
  }, [query.data]);

  const save = useMutation({
    mutationFn: (next: TeacherAvailabilityWindow[]) => api.setAvailabilityWindows(next),
    onSuccess: async (saved) => {
      setWindows(sortWindows(saved));
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.availabilityWindows }),
        qc.invalidateQueries({ queryKey: qk.profile }),
      ]);
      toast.success('Availability updated');
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const addWindow = () => {
    const next = sortWindows([...windows, { weekday, startTime, endTime }]);
    const error = validateAvailabilityWindows(next);
    if (error) {
      toast.error(error);
      return;
    }
    save.mutate(next);
  };
  const removeWindow = (w: TeacherAvailabilityWindow) =>
    save.mutate(windows.filter((x) => !(x.weekday === w.weekday && x.startTime === w.startTime)));

  return (
    <Screen header={<GreenHeader title="Availability" subtitle="When you can teach" onBack={() => router.back()} compact />}>
      <AlertNote tone="info" icon="calendar-clock">
        Set the weekly times you’re available. Parents can only book sessions that fit inside these windows — and
        you must set at least one to appear in search.
      </AlertNote>

      {query.isLoading ? (
        <Loading />
      ) : windows.length === 0 ? (
        <Muted style={{ textAlign: 'center', marginVertical: 8 }}>No windows yet — add your first below.</Muted>
      ) : (
        <Card style={{ gap: 12 }}>
          {windows.map((w) => (
            <View key={`${w.weekday}-${w.startTime}`} style={styles.rowBetween}>
              <Text style={styles.h3}>
                {WEEKDAYS[w.weekday]} · {fmt(w.startTime)}–{fmt(w.endTime)}
              </Text>
              <Button
                title="Remove"
                tone="ghost"
                icon="close"
                compact
                full={false}
                loading={save.isPending}
                onPress={() => removeWindow(w)}
              />
            </View>
          ))}
        </Card>
      )}

      <SectionTitle>Add a window</SectionTitle>
      <Card style={{ gap: 14 }}>
        <View style={{ gap: 8 }}>
          <Label>Day</Label>
          <View style={styles.row}>
            {WEEKDAYS.map((label, d) => (
              <Chip key={d} label={label} active={weekday === d} onPress={() => setWeekday(d)} />
            ))}
          </View>
        </View>
        <View style={{ gap: 8 }}>
          <Label>From</Label>
          <View style={styles.row}>
            {TIMES.map((t) => (
              <Chip key={t} label={fmt(t)} active={startTime === t} onPress={() => setStartTime(t)} />
            ))}
          </View>
        </View>
        <View style={{ gap: 8 }}>
          <Label>To</Label>
          <View style={styles.row}>
            {TIMES.map((t) => (
              <Chip key={t} label={fmt(t)} active={endTime === t} onPress={() => setEndTime(t)} />
            ))}
          </View>
        </View>
        <Button title="Add window" primary icon="plus" loading={save.isPending} onPress={addWindow} />
      </Card>

      <Text style={{ textAlign: 'center', color: colors.muted, fontFamily: fonts.body, fontSize: 12, marginTop: 4 }}>
        A clash with a specific booking can still be adjusted later via a schedule change.
      </Text>
    </Screen>
  );
}
