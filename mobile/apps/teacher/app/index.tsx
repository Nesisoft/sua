import { Redirect } from 'expo-router';
import { useAuth } from '@sua/mobile-core';

/** Entry gate: unauthenticated → login; authenticated → the tab app. */
export default function Index() {
  const session = useAuth((s) => s.session);
  return <Redirect href={session ? '/(tabs)' : '/(auth)/login'} />;
}
