import { router } from 'expo-router';
import { DisputeCard, EmptyState, GreenHeader, Loading, Screen, useDisputes } from '@sua/mobile-core';

export default function Disputes() {
  const { data, isLoading } = useDisputes();

  return (
    <Screen header={<GreenHeader title="Disputes" onBack={() => router.back()} compact />}>
      {isLoading && <Loading />}
      {data && data.length === 0 && (
        <EmptyState icon="scale-balance" text="No disputes. If a session goes wrong, you can report it from the session screen." />
      )}
      {data?.map((d) => (
        <DisputeCard key={d.id} dispute={d} onPress={() => router.push(`/dispute/${d.id}`)} />
      ))}
    </Screen>
  );
}
