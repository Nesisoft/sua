import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertNote,
  Badge,
  Button,
  Card,
  CheckCard,
  EmptyState,
  Field,
  GreenHeader,
  IconTile,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  colors,
  fonts,
  qk,
  styles,
  useApi,
  useToast,
  useWards,
} from '@sua/mobile-core';
import type { WardDeviceStrategy } from '@sua/shared';
import { messageOf } from '../src/errors';

const DEVICE_LABEL: Record<WardDeviceStrategy, string> = {
  parent_device: 'Uses your device',
  own_device_with_parent_notify: 'Own device · you’re notified',
  own_device: 'Own device',
};

export default function Wards() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const wards = useWards();

  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [classLabel, setClassLabel] = useState('');
  const [school, setSchool] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: () =>
      api.createWard({
        fullName: name.trim(),
        age: age ? Number(age) : undefined,
        classLabel: classLabel || undefined,
        schoolName: school || undefined,
        acceptChildDataConsent: consent,
      }),
    onSuccess: async () => {
      toast.success('Child added');
      setName('');
      setAge('');
      setClassLabel('');
      setSchool('');
      setConsent(false);
      setError(null);
      await qc.invalidateQueries({ queryKey: qk.wards });
    },
    onError: (err) => setError(messageOf(err)),
  });

  return (
    <Screen header={<GreenHeader title="Your children" subtitle="Family" onBack={() => router.back()} compact />}>
      {wards.isLoading && <Loading />}
      {wards.data && wards.data.length === 0 && (
        <EmptyState icon="account-child-outline" text="No children added yet. Add one below to start booking tutors." />
      )}
      {wards.data?.map((w) => (
        <Card key={w.id}>
          <View style={styles.row}>
            <IconTile icon="account-child" tone="brandSoft" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.h3}>{w.fullName}</Text>
              <Muted>
                {[w.levelCode ?? w.classLabel, w.schoolName].filter(Boolean).join(' · ') || 'No class set'}
              </Muted>
            </View>
            <Badge label={DEVICE_LABEL[w.deviceStrategy]} tone="neutral" />
          </View>
        </Card>
      ))}

      <SectionTitle>Add a child</SectionTitle>
      <Card style={{ gap: 12 }}>
        <Field label="Full name" value={name} onChangeText={setName} placeholder="Child’s name" />
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Field label="Age" value={age} onChangeText={setAge} keyboardType="number-pad" placeholder="12" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Class" value={classLabel} onChangeText={setClassLabel} placeholder="JHS 2" />
          </View>
        </View>
        <Field label="School (optional)" value={school} onChangeText={setSchool} placeholder="School name" />
        <CheckCard
          title="Child-data consent (Act 843)"
          description="I consent, on my child’s behalf, to Sua processing the minimal data needed to match and deliver tutoring."
          value={consent}
          onToggle={() => setConsent((v) => !v)}
        />
        <AlertNote tone="info" icon="shield-lock">We store only what’s needed — never more of a minor’s data than the service requires.</AlertNote>
        {error ? <AlertNote tone="danger">{error}</AlertNote> : null}
        <Button
          title="Add child"
          primary
          loading={add.isPending}
          disabled={!name.trim() || !consent}
          onPress={() => add.mutate()}
        />
      </Card>
      <Text style={{ textAlign: 'center', color: colors.faint, fontFamily: fonts.body, fontSize: 12, marginTop: 4 }}>
        Add each child once — you’ll pick who a booking is for at checkout.
      </Text>
    </Screen>
  );
}
