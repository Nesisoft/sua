import { useState } from 'react';
import { Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertNote,
  Badge,
  Button,
  Card,
  CheckCard,
  Chip,
  EmptyState,
  Field,
  GreenHeader,
  IconTile,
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
  useConfirm,
  useLevels,
  useToast,
  useWards,
} from '@sua/mobile-core';
import type { WardDto, WardDeviceStrategy } from '@sua/shared';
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
  const levels = useLevels();

  const confirm = useConfirm();
  // The child being edited. Null = the edit sheet is closed.
  const [editing, setEditing] = useState<WardDto | null>(null);
  const [editName, setEditName] = useState('');
  const [editAge, setEditAge] = useState('');
  const [editLevel, setEditLevel] = useState<number | null>(null);
  const [editSchool, setEditSchool] = useState('');

  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [levelId, setLevelId] = useState<number | null>(null);
  const [school, setSchool] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ code: string; ward: string } | null>(null);

  const add = useMutation({
    mutationFn: () =>
      api.createWard({
        fullName: name.trim(),
        age: age ? Number(age) : undefined,
        levelId: levelId ?? undefined,
        schoolName: school || undefined,
        acceptChildDataConsent: consent,
      }),
    onSuccess: async () => {
      toast.success('Child added');
      setName('');
      setAge('');
      setLevelId(null);
      setSchool('');
      setConsent(false);
      setError(null);
      await qc.invalidateQueries({ queryKey: qk.wards });
    },
    onError: (err) => setError(messageOf(err)),
  });

  const pair = useMutation({
    mutationFn: (wardId: string) => api.createWardDevice(wardId, 'Child device'),
    onSuccess: (res, wardId) => {
      const ward = wards.data?.find((w) => w.id === wardId)?.fullName ?? 'your child';
      setPairing({ code: res.pairingCode, ward });
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const save = useMutation({
    mutationFn: () =>
      api.updateWard(editing!.id, {
        fullName: editName.trim(),
        age: editAge ? Number(editAge) : undefined,
        levelId: editLevel ?? undefined,
        schoolName: editSchool.trim() || undefined,
      }),
    onSuccess: async () => {
      toast.success('Saved');
      setEditing(null);
      await qc.invalidateQueries({ queryKey: qk.wards });
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const remove = useMutation({
    mutationFn: (wardId: string) => api.deleteWard(wardId),
    onSuccess: async () => {
      toast.success('Child removed');
      await qc.invalidateQueries({ queryKey: qk.wards });
    },
    // The server refuses (409) while any booking or contract still references
    // the child, so their lesson history can never be orphaned. Say why.
    onError: (err) => toast.error(messageOf(err)),
  });

  const openEdit = (w: WardDto) => {
    setEditName(w.fullName);
    setEditAge(w.age != null ? String(w.age) : '');
    setEditLevel(w.levelId ?? null);
    setEditSchool(w.schoolName ?? '');
    setEditing(w);
  };

  return (
    <Screen header={<GreenHeader title="Your children" subtitle="Family" onBack={() => router.back()} compact />}>
      {wards.isLoading && <Loading />}
      {wards.data && wards.data.length === 0 && (
        <EmptyState icon="account-child-outline" text="No children added yet. Add one below to start booking tutors." />
      )}
      {wards.data?.map((w) => (
        <Card key={w.id} style={{ gap: 12 }}>
          <View style={styles.row}>
            <IconTile icon="account-child" tone="brandSoft" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.h3}>{w.fullName}</Text>
              <Muted>{[w.levelCode ?? w.classLabel, w.schoolName].filter(Boolean).join(' · ') || 'No class set'}</Muted>
            </View>
            <Badge label={DEVICE_LABEL[w.deviceStrategy]} tone="neutral" />
          </View>
          {!w.levelId && (
            // Find filters tutors by the child's level, so without one this
            // child cannot be booked at all.
            <AlertNote tone="warn" icon="alert-circle-outline">
              No class set — add one so you can book tutors for {w.fullName.split(' ')[0]}.
            </AlertNote>
          )}
          <View style={[styles.row, { gap: 8 }]}>
            <Button title="Edit" tone="ghost" icon="pencil" compact full={false} onPress={() => openEdit(w)} />
            {w.deviceStrategy !== 'parent_device' && (
              <Button
                title="Pair a device"
                tone="ghost"
                icon="cellphone-link"
                compact
                full={false}
                loading={pair.isPending && pair.variables === w.id}
                onPress={() => pair.mutate(w.id)}
              />
            )}
            <Button
              title="Remove"
              tone="danger"
              icon="trash-can-outline"
              compact
              full={false}
              loading={remove.isPending && remove.variables === w.id}
              onPress={() => {
                void (async () => {
                  const ok = await confirm({
                    title: `Remove ${w.fullName}?`,
                    message:
                      'This deletes their details from Sua. It is only possible while they have no bookings or lessons on record.',
                    confirmLabel: 'Remove',
                    danger: true,
                  });
                  if (ok) remove.mutate(w.id);
                })();
              }}
            />
          </View>
        </Card>
      ))}

      <SectionTitle>Add a child</SectionTitle>
      <Card style={{ gap: 12 }}>
        <Field label="Full name" value={name} onChangeText={setName} placeholder="Child’s name" />
        <Field label="Age" value={age} onChangeText={setAge} keyboardType="number-pad" placeholder="12" />
        <View style={{ gap: 8 }}>
          <Label>Class / level</Label>
          <View style={styles.row}>
            {(levels.data ?? []).map((l) => (
              <Chip key={l.id} label={l.name} active={levelId === l.id} onPress={() => setLevelId(levelId === l.id ? null : l.id)} />
            ))}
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
        {levelId === null ? (
          <Muted>Pick a class so we can match tutors who teach at that level.</Muted>
        ) : null}
        <Button
          title="Add child"
          primary
          loading={add.isPending}
          disabled={!name.trim() || !consent || levelId === null}
          onPress={() => add.mutate()}
        />
      </Card>
      <Text style={{ textAlign: 'center', color: colors.faint, fontFamily: fonts.body, fontSize: 12, marginTop: 4 }}>
        Add each child once — you’ll pick who a booking is for at checkout.
      </Text>

      <Portal>
        <Dialog
          visible={!!editing}
          onDismiss={() => setEditing(null)}
          style={{ borderRadius: 20, backgroundColor: colors.card }}
        >
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>
            Edit {editing?.fullName.split(' ')[0]}
          </Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <Field label="Full name" value={editName} onChangeText={setEditName} />
            <Field label="Age" value={editAge} onChangeText={setEditAge} keyboardType="number-pad" />
            <View style={{ gap: 8 }}>
              <Label>Class / level</Label>
              <View style={styles.row}>
                {(levels.data ?? []).map((l) => (
                  <Chip
                    key={l.id}
                    label={l.name}
                    active={editLevel === l.id}
                    onPress={() => setEditLevel(l.id)}
                  />
                ))}
              </View>
            </View>
            <Field label="School (optional)" value={editSchool} onChangeText={setEditSchool} />
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setEditing(null)} />
            <Button
              title="Save"
              primary
              compact
              full={false}
              loading={save.isPending}
              disabled={!editName.trim()}
              onPress={() => save.mutate()}
            />
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={!!pairing} onDismiss={() => setPairing(null)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Pair {pairing?.ward}’s device</Dialog.Title>
          <Dialog.Content style={{ gap: 12, alignItems: 'center' }}>
            <Text style={{ fontFamily: fonts.display, fontSize: 34, letterSpacing: 4, color: colors.brand }}>{pairing?.code}</Text>
            <Muted style={{ textAlign: 'center' }}>
              Enter this one-time code on your child’s device to pair it. The paired device can only scan to check in —
              it can’t book or pay, and you’re notified of every action.
            </Muted>
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Done" primary compact full={false} onPress={() => setPairing(null)} />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}
