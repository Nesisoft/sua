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
 * "This spot is wrong" — the tutor proposes a correction after going there.
 *
 * The report behind it: a tutor followed the pin, reached the right building,
 * and was led to the opposite side of the house. He was standing on the correct
 * spot and the product gave him no way to say so, while an unfindable house
 * turns into `no_access` and pays him a fraction of a lesson nobody taught out
 * of the family's escrow.
 *
 * It is a SUGGESTION and the screen says so plainly. The API refuses to let a
 * tutor write `location_*` at all, and the parent approving is what applies it
 * — the family decides where a stranger is sent, even when the stranger knows
 * the street better.
 */
export default function SuggestLessonLocation() {
  const contractId = String(useLocalSearchParams<{ contractId: string }>().contractId ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const point = useMeetingPoint(contractId);

  const send = useMutation({
    mutationFn: (body: { latitude: number; longitude: number; label?: string }) =>
      api.suggestLessonLocation(contractId, body),
    onSuccess: (next) => {
      qc.setQueryData(qk.meetingPoint(contractId), next);
      toast.success('Sent — the family will confirm it');
      router.back();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not send the correction'),
  });

  const header = (
    <GreenHeader
      title="Suggest a correction"
      subtitle="Where the door actually is"
      onBack={() => router.back()}
      compact
    />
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

  // The server decides disclosure; the client never re-derives it. In
  // particular a tutor frozen by safeguarding lands here.
  if (!point.data.disclosed) {
    return (
      <Screen header={header}>
        <AlertNote tone="info" icon="map-marker-off-outline">
          You can only suggest a correction while this arrangement is running.
        </AlertNote>
      </Screen>
    );
  }

  if (point.data.suggestion) {
    return (
      <Screen header={header}>
        <AlertNote tone="info" icon="clock-outline">
          You have already suggested a spot for this family. They will confirm
          it — until then, directions still point at their original pin.
        </AlertNote>
      </Screen>
    );
  }

  return (
    <Screen header={header}>
      <AlertNote tone="info" icon="information-outline">
        This is a suggestion, not a change. The family sees it and decides —
        their pin stays as it is until they accept yours.
      </AlertNote>
      <LessonLocationPicker
        // Opens over THEIR pin, so the tutor nudges the existing spot rather
        // than starting from an empty map over the middle of Accra.
        existing={point.data.location}
        saving={send.isPending}
        onSave={(v) => send.mutate(v)}
        onCancel={() => router.back()}
        title="Where should they have sent you?"
        intro="Put the pin exactly where they should have come. Standing at the right spot and tapping the button below is the most accurate way."
        labelPrompt="What should the family know? (optional)"
        labelPlaceholder="The blue gate is on the Ring Road side, not the lane behind"
        saveTitle="Send to the family"
        savingTitle="Sending…"
      />
    </Screen>
  );
}
