import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native';
import { colors, fonts, styles } from '../theme';

export function Screen({ children }: { children: ReactNode }) {
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.scroll}>
      {children}
    </ScrollView>
  );
}

export function Card({ children, onPress }: { children: ReactNode; onPress?: () => void }) {
  if (onPress) {
    return (
      <Pressable style={styles.card} onPress={onPress}>
        {children}
      </Pressable>
    );
  }
  return <View style={styles.card}>{children}</View>;
}

/** A prominent brand-coloured stat card (e.g. the wallet balance). */
export function Hero({
  label,
  value,
  caption,
  tone = 'brand',
}: {
  label: string;
  value: string;
  caption?: string;
  tone?: 'brand' | 'accent';
}) {
  const bg = tone === 'accent' ? colors.accent : colors.brand;
  return (
    <View style={[styles.card, { backgroundColor: bg, borderColor: bg }]}>
      <Text style={{ color: colors.brandInk, opacity: 0.85, fontFamily: fonts.medium, fontSize: 13 }}>
        {label}
      </Text>
      <Text style={{ color: colors.brandInk, fontFamily: fonts.display, fontSize: 32, letterSpacing: -0.5 }}>
        {value}
      </Text>
      {caption ? (
        <Text style={{ color: colors.brandInk, opacity: 0.85, fontFamily: fonts.body, fontSize: 13 }}>
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

/** A small section header above a group of cards. */
export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Text
      style={{
        color: colors.faint,
        fontFamily: fonts.semibold,
        fontSize: 12,
        letterSpacing: 0.6,
        textTransform: 'uppercase',
        marginTop: 4,
      }}
    >
      {children}
    </Text>
  );
}

export function H1({ children }: { children: ReactNode }) {
  return <Text style={styles.h1}>{children}</Text>;
}
export function H2({ children }: { children: ReactNode }) {
  return <Text style={styles.h2}>{children}</Text>;
}
export function Muted({ children }: { children: ReactNode }) {
  return <Text style={styles.muted}>{children}</Text>;
}
export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <Text style={styles.error}>{children}</Text> : null;
}

export function Button({
  title,
  onPress,
  primary,
  accent,
  disabled,
  loading,
}: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  accent?: boolean;
  disabled?: boolean;
  loading?: boolean;
}) {
  const isDisabled = disabled || loading;
  const filled = primary || accent;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={[
        styles.btn,
        primary && styles.btnPrimary,
        accent && styles.btnAccent,
        isDisabled && styles.btnDisabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={filled ? colors.brandInk : colors.brand} />
      ) : (
        <Text style={filled ? styles.btnTextPrimary : styles.btnText}>{title}</Text>
      )}
    </Pressable>
  );
}

export function Field({
  label,
  ...props
}: { label: string } & TextInputProps) {
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <TextInput style={styles.input} placeholderTextColor={colors.muted} {...props} />
    </View>
  );
}

export function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={active ? styles.chipTextActive : styles.chipText}>{label}</Text>
    </Pressable>
  );
}

const STATUS_TONE: Record<string, string> = {
  ok: colors.ok,
  approved: colors.ok,
  settled: colors.ok,
  verified: colors.ok,
  open: colors.brand,
  pending: colors.warn,
  warn: colors.warn,
  scheduled: colors.muted,
  danger: colors.danger,
  rejected: colors.danger,
  failed: colors.danger,
};

export function StatusBadge({ status, tone }: { status: string; tone?: string }) {
  const color = STATUS_TONE[tone ?? status] ?? colors.muted;
  return (
    <View style={[styles.badge, { backgroundColor: `${color}22` }]}>
      <Text style={[styles.badgeText, { color }]}>{status.replace(/_/g, ' ')}</Text>
    </View>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <View style={[styles.card, { alignItems: 'center' }]}>
      <Muted>{text}</Muted>
    </View>
  );
}

export function Checkbox({
  label,
  value,
  onToggle,
}: {
  label: string;
  value: boolean;
  onToggle: () => void;
}) {
  return (
    <Pressable style={styles.checkItem} onPress={onToggle}>
      <Text style={{ color: value ? colors.brand : colors.muted, fontSize: 18 }}>
        {value ? '☑' : '☐'}
      </Text>
      <Muted>{label}</Muted>
    </Pressable>
  );
}
