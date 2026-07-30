import { Redirect } from 'expo-router';
import { useAuth } from '@sua/mobile-core';

/**
 * Entry gate: route to the app, login, or the first-run welcome.
 *
 * Renders NOTHING while hydrating — the native splash is deliberately held up by
 * the root layout until fonts + auth are ready, so there is exactly ONE splash and
 * it hands straight over to the destination screen (no intermediate loading view).
 */
export default function Index() {
  const hydrated = useAuth((s) => s.hydrated);
  const session = useAuth((s) => s.session);
  const welcomeSeen = useAuth((s) => s.welcomeSeen);

  if (!hydrated) return null;
  if (session) return <Redirect href="/(tabs)" />;
  return <Redirect href={welcomeSeen ? '/(auth)/login' : '/(auth)/welcome'} />;
}
