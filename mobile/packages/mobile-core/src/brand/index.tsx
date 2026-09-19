import { useState } from 'react';
import { Text, View } from 'react-native';
import type { AuthApp } from '@sua/shared';
import { useAppKind } from '../provider';
import { APP_IDENTITY, openOtherApp, otherMobileApps } from '../app-identity';
import { Button, Logo } from '../ui';
import { colors, fonts } from '../theme';
import { useToast } from '../ui/toast';

/**
 * The logo plus a line naming THIS app — "Sua Tutor · for tutors".
 *
 * Both apps share one design system, so past the launcher icon their auth screens
 * were identical: same mark, same "Welcome back", same everything. Someone who
 * opened the wrong one had no way to tell until sign-in refused them. This is the
 * cheapest place to fix that, and it costs nothing on the rest of the app.
 */
export function AuthBrand({ size = 48 }: { size?: number }) {
  const app = useAppKind();
  const id = APP_IDENTITY[app];
  return (
    <View style={{ gap: 6 }}>
      <Logo size={size} wordmark />
      <Text
        style={{
          fontFamily: fonts.semibold,
          fontSize: 12.5,
          letterSpacing: 0.6,
          textTransform: 'uppercase',
          color: colors.muted,
        }}
      >
        {id.name} · {id.audience}
      </Text>
    </View>
  );
}

/**
 * Recovery for someone refused because their account belongs to another app.
 *
 * Offers EVERY other mobile app, not the correct one — the server's rejection is
 * deliberately role-blind, so the client genuinely does not know which app this
 * number belongs to. Listing both keeps it that way while still being one tap
 * from the right place.
 *
 * "Open the other app" is only HALF the answer, and it is the wrong half for the
 * person who signed up in the wrong app on purpose-by-mistake: telling them to go
 * and use the app they did not want reads as "you are the other thing, go away".
 * A phone maps to exactly one role and nothing in the product can change it, so
 * their only route is an operator running `user:role` — which they will never ask
 * for if no screen says it is possible. `onGetHelp` is a callback because
 * mobile-core is router-free (same shape as `DeleteAccountRow`).
 */
export function WrongAppHelp({ onGetHelp }: { onGetHelp?: () => void } = {}) {
  const app = useAppKind();
  const toast = useToast();
  const [busy, setBusy] = useState<AuthApp | null>(null);
  const others = otherMobileApps(app);

  async function go(target: AuthApp) {
    setBusy(target);
    try {
      const opened = await openOtherApp(target);
      if (!opened) {
        // No store link on this platform yet (iOS before first submission), so
        // tell them what to search for rather than failing silently.
        toast.show(`Search for “${APP_IDENTITY[target].name}” in your app store.`);
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      {others.map((target) => (
        <Button
          key={target}
          title={`Open ${APP_IDENTITY[target].name}`}
          tone="ghost"
          icon="open-in-new"
          loading={busy === target}
          disabled={busy !== null}
          onPress={() => void go(target)}
        />
      ))}
      {onGetHelp ? (
        <>
          <Text
            style={{
              fontFamily: fonts.body,
              fontSize: 13.5,
              lineHeight: 19,
              color: colors.muted,
            }}
          >
            Meant to use {APP_IDENTITY[app].name}? Get in touch — if you signed up in the wrong
            app and have not used the account yet, we can move it across instead of you starting
            again.
          </Text>
          <Button
            title="Ask us to move my account"
            tone="ghost"
            icon="account-convert"
            compact
            disabled={busy !== null}
            onPress={onGetHelp}
          />
        </>
      ) : null}
    </View>
  );
}
