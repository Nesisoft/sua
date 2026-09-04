import { View } from 'react-native';
import { router } from 'expo-router';
import { AuthBrand, Button, Carousel, Screen, useAuth, type CarouselSlide } from '@sua/mobile-core';

const SLIDES: CarouselSlide[] = [
  {
    icon: 'shield-check',
    title: 'Verified tutors only',
    body: 'Every teacher is identity-checked, GES-mapped and reference-vetted before they can teach on Sua.',
  },
  {
    icon: 'credit-card-lock',
    title: 'Escrow-protected pay',
    body: 'Fund one month at a time — money is released to your tutor only after each verified session.',
  },
  {
    icon: 'map-marker-check',
    title: 'Mutual check-in',
    body: 'Both devices scan to confirm every session actually happened. No shows, no surprises.',
  },
];

export default function Welcome() {
  const markWelcomeSeen = useAuth((s) => s.markWelcomeSeen);

  function go(path: '/(auth)/login' | '/(auth)/register') {
    void markWelcomeSeen();
    router.replace(path);
  }

  return (
    <Screen contentStyle={{ gap: 28 }}>
      <View style={{ alignItems: 'center', paddingTop: 8 }}>
        <AuthBrand size={52} />
      </View>
      <Carousel slides={SLIDES} />
      <View style={{ gap: 10 }}>
        <Button title="Create an account" primary icon="arrow-right" onPress={() => go('/(auth)/register')} />
        <Button title="I already have an account" tone="ghost" onPress={() => go('/(auth)/login')} />
      </View>
    </Screen>
  );
}
