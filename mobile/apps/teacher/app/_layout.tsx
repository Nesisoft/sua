import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import {
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
} from '@expo-google-fonts/bricolage-grotesque';
import {
  HankenGrotesk_400Regular,
  HankenGrotesk_500Medium,
  HankenGrotesk_600SemiBold,
  HankenGrotesk_700Bold,
} from '@expo-google-fonts/hanken-grotesk';
import { AppRoot, ReconsentGate, useAuth } from '@sua/mobile-core';
import { runtime } from '../src/runtime';

void SplashScreen.preventAutoHideAsync();
// Fade the splash out instead of cutting (fade is iOS-only; duration is harmless
// elsewhere) so the hand-off to the first screen doesn't snap.
SplashScreen.setOptions({ duration: 300, fade: true });

/**
 * The root layout must ALWAYS render a navigator. Fonts (Bricolage Grotesque +
 * Hanken Grotesk, per the prototype) load under the theme's family names; the
 * splash stays up until they're ready.
 */
function RootNav() {
  const hydrate = useAuth((s) => s.hydrate);
  const hydrated = useAuth((s) => s.hydrated);
  const session = useAuth((s) => s.session);
  const [fontsLoaded] = useFonts({
    'Bricolage-Bold': BricolageGrotesque_700Bold,
    'Bricolage-Semibold': BricolageGrotesque_600SemiBold,
    'Hanken-Regular': HankenGrotesk_400Regular,
    'Hanken-Medium': HankenGrotesk_500Medium,
    'Hanken-Semibold': HankenGrotesk_600SemiBold,
    'Hanken-Bold': HankenGrotesk_700Bold,
  });

  useEffect(() => {
    void hydrate();
  }, [hydrate]);
  // Hold the splash until fonts AND the session are ready, so it hands straight
  // over to the destination screen — one splash, no interim loading view.
  // (`hydrate` is fail-safe and always flips `hydrated`, so this can't hang.)
  useEffect(() => {
    if (fontsLoaded && hydrated) void SplashScreen.hideAsync();
  }, [fontsLoaded, hydrated]);

  // A signed-in user whose accepted policy version has fallen behind the
  // published one is asked to re-accept before going further. The gate only
  // closes on a KNOWN answer — while the check is loading or has failed the app
  // runs normally, so a dropped connection never locks anyone out.
  const stack = <Stack screenOptions={{ headerShown: false }} />;
  return session ? <ReconsentGate>{stack}</ReconsentGate> : stack;
}

export default function RootLayout() {
  return (
    <AppRoot runtime={runtime}>
      <RootNav />
      <StatusBar style="dark" />
    </AppRoot>
  );
}
