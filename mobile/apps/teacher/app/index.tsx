import { Redirect } from 'expo-router';
import { BrandedSplash, useAuth, useMinDuration } from '@sua/mobile-core';

/**
 * Entry gate: hold the branded splash until auth has hydrated (and for a readable
 * beat), then route to the app, login, or the first-run welcome.
 *
 * The mark is this app's own splash-icon — the same asset the NATIVE splash draws
 * on the same green — so the hand-off is seamless.
 */
export default function Index() {
  const hydrated = useAuth((s) => s.hydrated);
  const session = useAuth((s) => s.session);
  const welcomeSeen = useAuth((s) => s.welcomeSeen);
  const minElapsed = useMinDuration();

  if (!hydrated || !minElapsed) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return <BrandedSplash mark={require('../assets/splash-icon.png')} />;
  }
  if (session) return <Redirect href="/(tabs)" />;
  return <Redirect href={welcomeSeen ? '/(auth)/login' : '/(auth)/welcome'} />;
}
