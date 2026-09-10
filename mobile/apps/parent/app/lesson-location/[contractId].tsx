import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertNote,
  GreenHeader,
  LessonLocationPicker,
  Loading,
  Screen,
  qk,
  useApi,
  useMeetingPoint,
  useToast,
} from '@sua/mobile-core';

/**
 * Where this family's in-person lessons happen.
 *
 * Keyed by CONTRACT, not booking: the pin belongs to the arrangement (the venue
 * is not always the home — a grandparent's house, a library), and it is the id
 * the API takes. It is reachable from the session screen and the booking
 * detail, both of which have a contract id and neither of which has the other's
 * route key.
 */
export default function LessonLocation() {
  const contractId = String(useLocalSearchParams<{ contractId: string }>().contractId ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const point = useMeetingPoint(contractId);

  const save = useMutation({
    mutationFn: (body: { latitude: number; longitude: number; label?: string }) =>
      api.setLessonLocation(contractId, body),
    onSuccess: (next) => {
      qc.setQueryData(qk.meetingPoint(contractId), next);
      toast.success('Location saved — your tutor can now find you');
      router.back();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save the location'),
  });

  const header = (
    <GreenHeader title="Lesson location" subtitle="For in-person lessons" onBack={() => router.back()} compact />
  );

  if (point.isPending) {
    return (
      <Screen header={header}>
        <Loading text="Loading…" />
      </Screen>
    );
  }

  if (point.isError || !point.data) {
    return (
      <Screen header={header}>
        <AlertNote tone="warn" icon="cloud-off-outline">
          Couldn’t load this arrangement. Check your connection and try again.
        </AlertNote>
      </Screen>
    );
  }

  // The server decides who may see or set this; the client never re-derives it.
  if (!point.data.disclosed) {
    return (
      <Screen header={header}>
        <AlertNote tone="info" icon="map-marker-off-outline">
          You can set the lesson location once Sua confirms this arrangement.
        </AlertNote>
      </Screen>
    );
  }

  return (
    <Screen header={header}>
      <LessonLocationPicker
        existing={point.data.location}
        saving={save.isPending}
        onSave={(v) => save.mutate(v)}
        onCancel={() => router.back()}
      />
    </Screen>
  );
}
