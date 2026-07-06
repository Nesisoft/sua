import { Redirect } from 'expo-router';
import { useAuth } from '@sua/mobile-core';

export default function Index() {
  const session = useAuth((s) => s.session);
  return <Redirect href={session ? '/home' : '/login'} />;
}
