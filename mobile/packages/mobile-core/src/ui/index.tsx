import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  Animated,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
  ScrollView,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SessionDto, SessionMode } from '@sua/shared';
import {
  ActivityIndicator,
  Button as PaperButton,
  Checkbox as PaperCheckbox,
  Divider as PaperDivider,
  HelperText,
  Switch as PaperSwitch,
  TextInput as PaperTextInput,
  Tooltip as PaperTooltip,
  TouchableRipple,
} from 'react-native-paper';
import { colors, fonts, radius, spacing, styles } from '../theme';

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

/**
 * Sua icon legend (MaterialCommunityIcons) — keep new UI consistent with this
 * vocabulary so a glyph means the same thing everywhere:
 *
 *   Concept          Icon
 *   ---------------- ----------------------------------------------
 *   Verification     check-decagram
 *   Escrow / money   shield-check (protection) · wallet · cash-multiple
 *   Subject          book-open-variant
 *   Rating / review  star / star-outline
 *   In-person mode   map-marker-outline        (see modeMeta)
 *   Virtual mode     video-outline             (see modeMeta)
 *   Sessions         calendar-clock
 *   Inbox            inbox / inbox-outline
 *   Find a tutor     card-search
 *   Child / ward     account-child(-outline)
 *   Dispute          scale-balance / gavel
 *   Amendment        swap-horizontal
 *   Progress report  file-chart-outline
 *   Profile          account-circle(-outline)
 *
 * Session status glyphs live in STATUS_ICON (see StatusBadge); notification
 * template glyphs live in the shared InboxView.
 */

/** Thin wrapper over Material Community Icons using Sua ink as the default colour. */
export function Icon({
  name,
  size = 20,
  color = colors.ink,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return <MaterialCommunityIcons name={name} size={size} color={color} />;
}

/**
 * The Sua logo: the gold open-book mark, optionally followed by the "Sua"
 * wordmark. The mark ships with a transparent background so it reads on both the
 * cream surfaces and the green headers (`onDark` only re-colours the wordmark).
 */
export function Logo({ size = 44, wordmark, onDark }: { size?: number; wordmark?: boolean; onDark?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Image
        // Metro resolves static assets through require(); an ESM import would need
        // an ambient *.png declaration in every consuming app's tsconfig program.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        source={require('../../assets/logo-mark.png')}
        style={{ width: size, height: size }}
        resizeMode="contain"
        accessibilityRole="image"
        accessibilityLabel="Sua"
      />
      {wordmark ? (
        <Text style={{ fontFamily: fonts.display, fontSize: size * 0.62, color: onDark ? colors.brandInk : colors.ink, letterSpacing: -0.5 }}>
          Sua
        </Text>
      ) : null}
    </View>
  );
}

// --- layout -----------------------------------------------------------------

export function Screen({
  children,
  header,
  contentStyle,
}: {
  children: ReactNode;
  /** Full-bleed node (e.g. GreenHeader) rendered above the padded body. */
  header?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  // With a header, that node owns the top inset. Without one, pad the body so the
  // title clears the status bar/notch (fixes headerless screens touching the top).
  // Always clear the home indicator at the bottom of the scroll content.
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      showsVerticalScrollIndicator={false}
    >
      {header}
      <View style={[styles.scroll, !header && { paddingTop: insets.top + spacing.md }, contentStyle]}>{children}</View>
    </ScrollView>
  );
}

/** Immersive full-bleed brand-green screen (the mutual-scan check-in flow). */
export function GreenScreen({ children, onBack }: { children: ReactNode; onBack?: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[ui.greenScreen, { paddingTop: insets.top + 12 }]}>
      {onBack ? (
        <TouchableRipple onPress={onBack} style={ui.greenBack} borderless>
          <Icon name="chevron-left" size={28} color={colors.brandInk} />
        </TouchableRipple>
      ) : null}
      {/*
        Scrolls. This used to be a plain flex:1 View with justifyContent:'center',
        which silently CLIPPED anything taller than the screen — at BOTH ends, so
        the heading vanished off the top and the action ran off the bottom with no
        way to reach either. contentContainerStyle keeps the centred look while the
        content still fits, and starts scrolling once it doesn't (a small phone, a
        large system font, or a camera-permission notice appearing inline).
      */}
      <ScrollView
        style={{ flex: 1, alignSelf: 'stretch' }}
        contentContainerStyle={[ui.greenBody, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** The rounded brand-green header band at the top of Home / Wallet / onboarding. */
export function GreenHeader({
  title,
  subtitle,
  right,
  onBack,
  children,
  compact,
}: {
  /** A string is rendered as the H1; a node (e.g. <Skeleton/>) stands in for it. */
  title: ReactNode;
  subtitle?: string;
  right?: ReactNode;
  onBack?: () => void;
  /** Extra content under the title (e.g. badge pills). */
  children?: ReactNode;
  compact?: boolean;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[ui.header, { paddingTop: insets.top + (compact ? 12 : 20) }]}>
      {onBack ? (
        <TouchableRipple onPress={onBack} style={ui.headerBack} borderless>
          <Icon name="chevron-left" size={26} color={colors.brandInk} />
        </TouchableRipple>
      ) : null}
      <View style={styles.rowBetween}>
        <View style={{ flex: 1, gap: 4 }}>
          {subtitle ? <Text style={ui.headerKicker}>{subtitle}</Text> : null}
          {typeof title === 'string' ? <Text style={ui.headerTitle}>{title}</Text> : title}
        </View>
        {right}
      </View>
      {children ? <View style={[styles.row, { marginTop: 12 }]}>{children}</View> : null}
    </View>
  );
}

export function Card({
  children,
  onPress,
  style,
  tone = 'plain',
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  tone?: 'plain' | 'brand' | 'accent' | 'mint';
}) {
  const toneStyle =
    tone === 'accent'
      ? { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }
      : tone === 'brand'
        ? { backgroundColor: colors.brandSoft, borderColor: '#D5E7DE' }
        : tone === 'mint'
          ? { backgroundColor: colors.cardAlt, borderColor: '#DCE9E2' }
          : null;
  if (onPress) {
    return (
      <TouchableRipple onPress={onPress} style={[styles.card, toneStyle, style]} borderless>
        <View style={{ gap: spacing.sm }}>{children}</View>
      </TouchableRipple>
    );
  }
  return <View style={[styles.card, toneStyle, style]}>{children}</View>;
}

export function Divider() {
  return <PaperDivider style={{ backgroundColor: colors.border }} />;
}

// --- typography -------------------------------------------------------------

export function H1({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.h1, style]}>{children}</Text>;
}
export function H2({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.h2, style]}>{children}</Text>;
}
export function Muted({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.muted, style]}>{children}</Text>;
}
export function Body({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.body, style]}>{children}</Text>;
}
export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <Text style={styles.error}>{children}</Text> : null;
}
export function Label({ children }: { children: ReactNode }) {
  return <Text style={ui.label}>{children}</Text>;
}
export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={ui.section}>{children}</Text>;
}

/**
 * Standard title block for headerless screens (Find, Sessions, Profile, …).
 * Pairs with Screen's safe-area top inset to give every plain screen the same
 * title treatment + top rhythm, instead of a bare <H1> with ad-hoc paddingTop.
 */
export function ScreenTitle({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <View style={[styles.rowBetween, { marginBottom: spacing.xs, alignItems: 'flex-start' }]}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.h1}>{title}</Text>
        {subtitle ? <Muted style={{ fontSize: 14 }}>{subtitle}</Muted> : null}
      </View>
      {right ? <View style={{ marginLeft: spacing.md }}>{right}</View> : null}
    </View>
  );
}

// --- buttons ----------------------------------------------------------------

export type ButtonTone = 'primary' | 'accent' | 'white' | 'ghost' | 'danger';

export function Button({
  title,
  onPress,
  primary,
  accent,
  tone,
  disabled,
  loading,
  icon,
  full = true,
  compact,
  style,
}: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  accent?: boolean;
  tone?: ButtonTone;
  disabled?: boolean;
  loading?: boolean;
  icon?: IconName;
  full?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const resolved: ButtonTone = tone ?? (primary ? 'primary' : accent ? 'accent' : 'ghost');
  const cfg: Record<ButtonTone, { mode: 'contained' | 'outlined' | 'text'; bg?: string; fg: string }> = {
    primary: { mode: 'contained', bg: colors.brand, fg: colors.brandInk },
    accent: { mode: 'contained', bg: colors.accent, fg: colors.accentInk },
    white: { mode: 'contained', bg: colors.brandInk, fg: colors.brand },
    ghost: { mode: 'outlined', fg: colors.brand },
    danger: { mode: 'outlined', fg: colors.danger },
  };
  const c = cfg[resolved];
  return (
    <PaperButton
      mode={c.mode}
      onPress={onPress}
      disabled={disabled || loading}
      loading={loading}
      buttonColor={c.bg}
      textColor={c.fg}
      icon={icon}
      compact={compact}
      rippleColor={c.mode === 'contained' ? 'rgba(255,255,255,0.18)' : undefined}
      style={[
        { borderRadius: radius.sm, alignSelf: full ? 'stretch' : 'flex-start' },
        c.mode === 'outlined' && { borderColor: resolved === 'danger' ? colors.danger : colors.border, borderWidth: 1.5 },
        style,
      ]}
      contentStyle={{ height: compact ? 40 : 52, paddingHorizontal: compact ? 10 : 8 }}
      labelStyle={{ fontFamily: fonts.semibold, fontSize: compact ? 14 : 16, letterSpacing: 0.1 }}
    >
      {title}
    </PaperButton>
  );
}

// --- inputs -----------------------------------------------------------------

export function Field({
  label,
  error,
  helper,
  right,
  style,
  ...props
}: {
  label?: string;
  error?: string | null;
  helper?: string;
  right?: ReactNode;
} & ComponentProps<typeof PaperTextInput>) {
  return (
    <View style={{ gap: 4 }}>
      {label ? <Label>{label}</Label> : null}
      <PaperTextInput
        mode="outlined"
        dense
        outlineColor={error ? colors.danger : colors.border}
        activeOutlineColor={error ? colors.danger : colors.brand}
        textColor={colors.ink}
        placeholderTextColor={colors.muted}
        outlineStyle={{ borderRadius: radius.sm, borderWidth: 1.5 }}
        contentStyle={{ fontFamily: fonts.body }}
        style={[{ backgroundColor: colors.card, fontSize: 16 }, style]}
        right={right}
        {...props}
      />
      {error ? (
        <HelperText type="error" visible padding="none" style={{ fontFamily: fonts.medium }}>
          {error}
        </HelperText>
      ) : helper ? (
        <HelperText type="info" visible padding="none" style={{ fontFamily: fonts.body, color: colors.muted }}>
          {helper}
        </HelperText>
      ) : null}
    </View>
  );
}

/** Ghana phone input: fixed +233 prefix chip + national-number field. Emits E.164. */
export function PhoneField({
  label = 'Phone number',
  value,
  onChangeText,
  error,
}: {
  label?: string;
  value: string;
  onChangeText: (e164: string) => void;
  error?: string | null;
}) {
  const national = value.replace(/^\+?233/, '').replace(/\D/g, '').slice(0, 9);
  const pretty = national.replace(/(\d{2})(\d{3})(\d{0,4})/, (_, a, b, c) => [a, b, c].filter(Boolean).join(' '));
  return (
    <View style={{ gap: 4 }}>
      <Label>{label}</Label>
      <View style={[ui.phoneWrap, error ? { borderColor: colors.danger } : null]}>
        <View style={ui.phonePrefix}>
          <Text style={{ fontSize: 15 }}>🇬🇭</Text>
          <Text style={{ fontFamily: fonts.semibold, color: colors.ink, fontSize: 15 }}>+233</Text>
        </View>
        <PaperTextInput
          mode="flat"
          underlineColor="transparent"
          activeUnderlineColor="transparent"
          keyboardType="phone-pad"
          value={pretty}
          onChangeText={(t) => onChangeText('+233' + t.replace(/\D/g, '').replace(/^233/, '').slice(0, 9))}
          placeholder="24 123 4567"
          placeholderTextColor={colors.muted}
          textColor={colors.ink}
          contentStyle={{ fontFamily: fonts.body }}
          style={{ flex: 1, backgroundColor: 'transparent', fontSize: 16, height: 48 }}
        />
      </View>
      {error ? (
        <HelperText type="error" visible padding="none" style={{ fontFamily: fonts.medium }}>
          {error}
        </HelperText>
      ) : null}
    </View>
  );
}

// --- selection controls -----------------------------------------------------

export function Chip({
  label,
  active,
  onPress,
  icon,
  disabled,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  icon?: IconName;
  disabled?: boolean;
}) {
  return (
    <TouchableRipple
      onPress={disabled ? undefined : onPress}
      style={[styles.chip, active && styles.chipActive, disabled && { opacity: 0.4 }]}
      borderless
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {icon ? <Icon name={icon} size={15} color={active ? colors.brandInk : colors.inkSoft} /> : null}
        <Text style={active ? styles.chipTextActive : styles.chipText}>{label}</Text>
      </View>
    </TouchableRipple>
  );
}

/** Segmented control on a sand track — the login role toggle. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={ui.segTrack}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <TouchableRipple key={o.value} onPress={() => onChange(o.value)} style={[ui.segItem, on && ui.segItemOn]} borderless>
            <Text style={[ui.segText, { color: on ? colors.brand : colors.muted }]}>{o.label}</Text>
          </TouchableRipple>
        );
      })}
    </View>
  );
}

export function Toggle({ value, onValueChange }: { value: boolean; onValueChange: (v: boolean) => void }) {
  return <PaperSwitch value={value} onValueChange={onValueChange} color={colors.brand} />;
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
    <TouchableRipple onPress={onToggle} style={{ borderRadius: radius.sm }} borderless>
      <View style={styles.checkItem}>
        <PaperCheckbox status={value ? 'checked' : 'unchecked'} color={colors.brand} uncheckedColor={colors.faint} />
        <Muted style={{ flex: 1 }}>{label}</Muted>
      </View>
    </TouchableRipple>
  );
}

/** A tappable card with a square checkbox + title + description (safety declaration). */
export function CheckCard({
  title,
  description,
  value,
  onToggle,
}: {
  title: string;
  description?: string;
  value: boolean;
  onToggle: () => void;
}) {
  return (
    <TouchableRipple onPress={onToggle} style={[styles.card, value && { borderColor: colors.brand }]} borderless>
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
        <PaperCheckbox status={value ? 'checked' : 'unchecked'} color={colors.brand} uncheckedColor={colors.faint} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.h3}>{title}</Text>
          {description ? <Muted>{description}</Muted> : null}
        </View>
      </View>
    </TouchableRipple>
  );
}

// --- building blocks --------------------------------------------------------

export type Tone = 'brand' | 'accent' | 'sand' | 'brandSoft' | 'danger';

/**
 * Resolved at RENDER time, not module scope. The accent differs per app and is
 * installed by applyAppTheme() before the first paint but AFTER this module is
 * evaluated — a module-level `Record` here would bake the default (gold) accent
 * and the Parent app's accent tiles would silently stay gold. Same reason
 * getPaperTheme() is lazy.
 */
function tileBg(tone: Tone): string {
  return {
    brand: colors.brand,
    accent: colors.accent,
    sand: colors.sand,
    brandSoft: colors.brandSoft,
    danger: colors.dangerSoft,
  }[tone];
}
function tileFg(tone: Tone): string {
  return {
    brand: colors.brandInk,
    accent: colors.accentInk,
    sand: colors.muted,
    brandSoft: colors.brand,
    danger: colors.danger,
  }[tone];
}

/** Rounded square icon tile used across cards and list rows. */
export function IconTile({ icon, tone = 'sand', size = 44 }: { icon: IconName; tone?: Tone; size?: number }) {
  return (
    <View style={[ui.tile, { width: size, height: size, backgroundColor: tileBg(tone) }]}>
      <Icon name={icon} size={size * 0.46} color={tileFg(tone)} />
    </View>
  );
}

/**
 * Circle with the person's photo, falling back to their initials.
 *
 * The initials are always rendered UNDERNEATH rather than swapped in: a remote
 * photo arrives a moment after the card does, and an empty circle in the
 * meantime reads as a broken image. `onError` drops back to them for good if
 * the photo cannot be fetched — a tutor whose photo 404s should look like a
 * tutor with no photo, not like a bug.
 *
 * `onDark` renders for use on the green header.
 */
export function Avatar({
  name,
  uri,
  size = 44,
  onDark,
}: {
  name?: string | null;
  /** Approved photo URL, e.g. `PublicTeacherDto.photoUrl`. */
  uri?: string | null;
  size?: number;
  onDark?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const initials = (name ?? '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
  const radiusFor = size / 3.2;
  const showPhoto = Boolean(uri) && !failed;
  return (
    <View
      style={[
        ui.avatar,
        {
          width: size,
          height: size,
          borderRadius: radiusFor,
          backgroundColor: onDark ? 'rgba(255,255,255,0.16)' : colors.brand,
        },
      ]}
    >
      <Text style={{ fontFamily: fonts.displaySemi, color: colors.brandInk, fontSize: size * 0.34 }}>
        {initials || '·'}
      </Text>
      {showPhoto ? (
        <Image
          source={{ uri: uri as string }}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
          accessibilityLabel={name ? `Photo of ${name}` : 'Profile photo'}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: size,
            height: size,
            borderRadius: radiusFor,
          }}
        />
      ) : null}
    </View>
  );
}

/** Pill badge, e.g. "✓ Verified", "★ 4.9". `onDark` for the header band. */
export function Badge({
  label,
  icon,
  tone = 'brand',
  onDark,
}: {
  label: string;
  icon?: IconName;
  tone?: 'brand' | 'accent' | 'neutral';
  onDark?: boolean;
}) {
  const bg = onDark
    ? 'rgba(255,255,255,0.16)'
    : tone === 'accent'
      ? colors.accentSoft
      : tone === 'neutral'
        ? colors.sand
        : colors.brandSoft;
  const fg = onDark ? colors.brandInk : tone === 'accent' ? colors.accentDark : tone === 'neutral' ? colors.muted : colors.brand;
  return (
    <View style={[ui.badge, { backgroundColor: bg }]}>
      {icon ? <Icon name={icon} size={13} color={fg} /> : null}
      <Text style={{ fontFamily: fonts.semibold, fontSize: 12.5, color: fg }}>{label}</Text>
    </View>
  );
}

/** A leading-icon / title / trailing row used for settings, earnings, nav cards. */
export function ListRow({
  icon,
  iconTone = 'brandSoft',
  title,
  subtitle,
  right,
  value,
  onPress,
  danger,
}: {
  icon?: IconName;
  iconTone?: Tone;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
}) {
  const inner = (
    <View style={ui.row}>
      {icon ? <IconTile icon={icon} tone={iconTone} /> : null}
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[styles.h3, danger && { color: colors.danger }]}>{title}</Text>
        {subtitle ? <Muted>{subtitle}</Muted> : null}
      </View>
      {value ? <Text style={{ fontFamily: fonts.semibold, color: colors.ink, fontSize: 15 }}>{value}</Text> : null}
      {right}
      {onPress && !right && !value ? <Icon name="chevron-right" size={22} color={colors.faint} /> : null}
    </View>
  );
  if (onPress) {
    return (
      <TouchableRipple onPress={onPress} style={{ borderRadius: radius.sm }} borderless>
        {inner}
      </TouchableRipple>
    );
  }
  return inner;
}

/** A document-upload row: sand "+" tile → green check + green border once done. */
export function UploadRow({
  title,
  status,
  onPress,
  busy,
}: {
  title: string;
  status: 'required' | 'optional' | 'uploaded' | 'complete';
  onPress?: () => void;
  busy?: boolean;
}) {
  const done = status === 'uploaded' || status === 'complete';
  const statusText = { required: 'Required', optional: 'Optional', uploaded: 'Uploaded', complete: 'Required · complete' }[status];
  const statusColor = done ? colors.brand : status === 'required' ? colors.warn : colors.muted;
  return (
    <TouchableRipple onPress={onPress} disabled={busy || !onPress} style={[styles.card, done && { borderColor: colors.brand }]} borderless>
      <View style={ui.row}>
        <View style={[ui.tile, { width: 44, height: 44, backgroundColor: done ? colors.brand : colors.sand }]}>
          {busy ? (
            <ActivityIndicator size="small" color={done ? colors.brandInk : colors.brand} />
          ) : (
            <Icon name={done ? 'check' : 'plus'} size={22} color={done ? colors.brandInk : colors.muted} />
          )}
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={styles.h3}>{title}</Text>
          <Text style={{ fontFamily: fonts.semibold, fontSize: 12.5, color: statusColor }}>{statusText}</Text>
        </View>
        {onPress ? <Icon name={done ? 'refresh' : 'chevron-right'} size={20} color={colors.faint} /> : null}
      </View>
    </TouchableRipple>
  );
}

/** Green-tinted informational card with an icon tile (prototype "Subjects come after verification"). */
export function InfoCard({ icon = 'information', title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <View style={[styles.card, { backgroundColor: colors.brandSoft, borderColor: '#D5E7DE', flexDirection: 'row', gap: spacing.md }]}>
      <IconTile icon={icon} tone="brand" />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[styles.h3, { color: colors.brandDark }]}>{title}</Text>
        {typeof children === 'string' ? <Muted style={{ color: colors.inkSoft }}>{children}</Muted> : children}
      </View>
    </View>
  );
}

/** Compact tinted note (prototype privacy line "We store only a coarse service area…"). */
export function AlertNote({
  children,
  tone = 'warn',
  icon,
}: {
  children: ReactNode;
  tone?: 'info' | 'warn' | 'danger';
  icon?: IconName;
}) {
  const map = {
    info: { bg: colors.brandSoft, fg: colors.brandDark, icon: (icon ?? 'information') as IconName },
    warn: { bg: colors.accentSoft, fg: colors.warn, icon: (icon ?? 'map-marker') as IconName },
    danger: { bg: colors.dangerSoft, fg: colors.danger, icon: (icon ?? 'alert-circle') as IconName },
  }[tone];
  return (
    <View style={[ui.note, { backgroundColor: map.bg }]}>
      <Icon name={map.icon} size={16} color={map.fg} />
      <Text style={{ flex: 1, fontFamily: fonts.medium, fontSize: 13, color: map.fg, lineHeight: 19 }}>{children}</Text>
    </View>
  );
}

/** A prominent brand/accent stat card (wallet balance). */
export function Hero({
  label,
  value,
  caption,
  tone = 'brand',
  action,
}: {
  label: string;
  value: string;
  caption?: string;
  tone?: 'brand' | 'accent';
  action?: ReactNode;
}) {
  const bg = tone === 'accent' ? colors.accent : colors.brand;
  // Text on the accent fill uses accentInk: white on the Tutor gold is 2.22:1.
  const fg = tone === 'accent' ? colors.accentInk : colors.brandInk;
  return (
    <View style={[styles.card, { backgroundColor: bg, borderColor: bg, gap: 6 }]}>
      <Text style={{ color: fg, opacity: 0.85, fontFamily: fonts.medium, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: fg, fontFamily: fonts.display, fontSize: 34, letterSpacing: -0.6 }}>{value}</Text>
      {caption ? (
        <Text style={{ color: fg, opacity: 0.85, fontFamily: fonts.body, fontSize: 13 }}>{caption}</Text>
      ) : null}
      {action ? <View style={{ marginTop: 8 }}>{action}</View> : null}
    </View>
  );
}

export interface CarouselSlide {
  icon: IconName;
  title: string;
  body: string;
}

/** Swipeable, paged intro carousel with progress dots (first-run welcome). */
export function Carousel({ slides }: { slides: CarouselSlide[] }) {
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const slideW = Math.max(240, width - spacing.lg * 2); // inside Screen's 16px padding

  return (
    <View style={{ gap: spacing.lg }}>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / slideW))}
      >
        {slides.map((s, i) => (
          <View key={i} style={{ width: slideW, alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md }}>
            <IconTile icon={s.icon} tone="brandSoft" size={76} />
            <Text style={[styles.h2, { textAlign: 'center', fontSize: 22 }]}>{s.title}</Text>
            <Muted style={{ textAlign: 'center', fontSize: 15, lineHeight: 22, paddingHorizontal: spacing.sm }}>{s.body}</Muted>
          </View>
        ))}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: 7, justifyContent: 'center' }}>
        {slides.map((_, i) => (
          <View
            key={i}
            style={{ width: i === index ? 22 : 7, height: 7, borderRadius: 4, backgroundColor: i === index ? colors.brand : colors.border }}
          />
        ))}
      </View>
    </View>
  );
}

/** N-segment progress bar (onboarding step indicator). */
export function ProgressSteps({ total, current, onDark }: { total: number; current: number; onDark?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {Array.from({ length: total }).map((_, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height: 5,
            borderRadius: 3,
            backgroundColor: i < current ? (onDark ? colors.brandInk : colors.brand) : onDark ? 'rgba(255,255,255,0.28)' : colors.border,
          }}
        />
      ))}
    </View>
  );
}

/** Star rating row. */
export function Stars({ value, size = 15, color = colors.rating }: { value: number; size?: number; color?: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 1 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Icon key={i} name={i <= Math.round(value) ? 'star' : 'star-outline'} size={size} color={color} />
      ))}
    </View>
  );
}

/** Small stacked date/time tile for session rows. */
export function DayTile({ top, bottom, tone = 'brand' }: { top: string; bottom: string; tone?: 'brand' | 'sand' }) {
  const dark = tone === 'brand';
  return (
    <View style={[ui.dayTile, { backgroundColor: dark ? colors.brand : colors.sand }]}>
      <Text style={{ fontFamily: fonts.display, fontSize: 18, color: dark ? colors.brandInk : colors.ink }}>{top}</Text>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 10, color: dark ? 'rgba(255,255,255,0.8)' : colors.muted, letterSpacing: 0.5 }}>
        {bottom}
      </Text>
    </View>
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
  reminded: colors.muted,
  danger: colors.danger,
  rejected: colors.danger,
  failed: colors.danger,
  disputed: colors.danger,
  no_access: colors.warn,
};

const STATUS_ICON: Record<string, IconName> = {
  scheduled: 'clock-outline',
  reminded: 'clock-outline',
  teacher_arrived: 'account-check',
  open: 'play-circle',
  closed: 'note-check-outline',
  logged: 'note-check',
  verified: 'check-decagram',
  settled: 'check-decagram',
  no_access: 'account-off',
  teacher_no_show: 'account-off',
  disputed: 'alert',
  cancelled: 'close-circle',
  expired: 'clock-alert-outline',
};

export function StatusBadge({ status, tone }: { status: string; tone?: string }) {
  const color = STATUS_TONE[tone ?? status] ?? colors.muted;
  const icon = STATUS_ICON[status];
  return (
    <View style={[styles.badge, { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: `${color}22` }]}>
      {icon ? <Icon name={icon} size={12} color={color} /> : null}
      <Text style={[styles.badgeText, { color }]}>{status.replace(/_/g, ' ')}</Text>
    </View>
  );
}

/** Mode → icon + short label, so sessions communicate in-person vs virtual at a glance. */
export function modeMeta(mode: SessionMode): { icon: IconName; label: string } {
  return mode === 'virtual'
    ? { icon: 'video-outline', label: 'Virtual' }
    : { icon: 'map-marker-outline', label: 'In-person' };
}

const UPCOMING_SESSION_STATUSES = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

function sessionDayTile(iso: string) {
  const d = new Date(iso);
  return { top: d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase().slice(0, 3), bottom: String(d.getDate()) };
}
function sessionTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/**
 * One scannable session card for both apps, on Home + the Sessions list.
 * Shows weekday/date, subject, a mode glyph, time, duration and the counterpart
 * (child by default; the tutor when `showTutor`). A trailing `action` (Start /
 * Check-in button) replaces the status chip when the session is actionable.
 */
export function SessionCard({
  session,
  onPress,
  action,
  showTutor,
  showChild,
}: {
  session: SessionDto;
  onPress?: () => void;
  action?: ReactNode;
  showTutor?: boolean;
  /** Render a child pill (the ward's name) so a parent recognises whose session it is. */
  showChild?: boolean;
}) {
  const upcoming = UPCOMING_SESSION_STATUSES.includes(session.status);
  const day = sessionDayTile(session.scheduledStart);
  const m = modeMeta(session.mode);
  // Per-session model: a session is a LEVEL unit covering up to 3 subjects, so the
  // level headlines the card and the subjects are the "covers" line beneath it.
  const subjects = (session.subjectNames && session.subjectNames.length
    ? session.subjectNames.join(', ')
    : session.subjectName) || '';
  const title = session.levelCode
    ? `${session.levelCode} session`
    : subjects || `${m.label} session`;
  const covers = session.levelCode ? subjects : ''; // avoid repeating subjects when they're the title
  const who = showTutor ? session.teacherName : session.wardName;
  // The tutor's face, inline where their name already is. The DayTile owns the
  // left slot (the date is the card's scanning key), so the recognition cue
  // goes beside the name rather than displacing it. Parent side only — a tutor
  // does not need their own photo on their own list.
  const tutorPhoto = showTutor ? session.teacherPhotoUrl : null;
  const childName = showChild ? session.wardName : undefined;
  const mins = Math.round((new Date(session.scheduledEnd).getTime() - new Date(session.scheduledStart).getTime()) / 60000);
  const hrs = mins >= 45 ? `${Math.round((mins / 60) * 10) / 10} hr` : null;
  return (
    <Card onPress={onPress}>
      <View style={ui.row}>
        <DayTile top={day.top} bottom={day.bottom} tone={upcoming ? 'brand' : 'sand'} />
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={styles.h3} numberOfLines={1}>{title}</Text>
            {childName ? <ChildPill name={childName} /> : null}
          </View>
          {covers ? <Text style={styles.muted} numberOfLines={1}>Covers: {covers}</Text> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <Icon name={m.icon} size={14} color={colors.muted} />
            <Muted>{sessionTime(session.scheduledStart)}</Muted>
            {hrs ? <Muted>· {hrs}</Muted> : null}
            {who ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Muted>·</Muted>
                {/* Only when there IS a photo. Two initials at 18px are an
                    illegible smudge, so a photo-less tutor keeps the row
                    exactly as it was rather than gaining noise. */}
                {tutorPhoto ? <Avatar name={who} uri={tutorPhoto} size={18} /> : null}
                <Muted>{who}</Muted>
              </View>
            ) : null}
          </View>
        </View>
        {action ?? <StatusBadge status={session.status} />}
      </View>
    </Card>
  );
}

/**
 * A row of filter chips (All · each child) for narrowing a session list by
 * child/student. Renders nothing when there is one or zero children to filter.
 */
export function ChildFilter({
  options,
  value,
  onChange,
}: {
  options: { id: string; name: string }[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  if (options.length <= 1) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Chip label="All" active={value === null} onPress={() => onChange(null)} />
      {options.map((o) => (
        <Chip key={o.id} label={o.name} active={value === o.id} onPress={() => onChange(o.id)} />
      ))}
    </View>
  );
}

/** Compact child-name pill (account-child glyph) for recognising whose session/booking. */
export function ChildPill({ name }: { name: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.brandSoft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
      <Icon name="account-child" size={12} color={colors.brand} />
      <Text style={{ fontFamily: fonts.semibold, fontSize: 11.5, color: colors.brand }}>{name}</Text>
    </View>
  );
}

export function EmptyState({ text, icon = 'inbox-outline' }: { text: string; icon?: IconName }) {
  return (
    <View style={[styles.card, { alignItems: 'center', gap: spacing.sm, paddingVertical: 28 }]}>
      <IconTile icon={icon} tone="sand" size={48} />
      <Muted style={{ textAlign: 'center' }}>{text}</Muted>
    </View>
  );
}

/**
 * A quiet pulse for content that has not arrived yet.
 *
 * Use this wherever a screen would otherwise render a DECISION it cannot make
 * yet — an empty state, a zero balance, a "not verified" badge. Those are all
 * claims about the user's data, and showing the wrong one during the first fetch
 * is worse than showing nothing (see `loadState`). A static grey block reads as
 * a broken card, so it breathes.
 */
export function Skeleton({
  width = '100%',
  height = 14,
  radius: r = 8,
  onDark,
  style,
}: {
  width?: number | `${number}%`;
  height?: number;
  radius?: number;
  /** On the green header, where a sand-coloured block would disappear. */
  onDark?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    // Opacity only, so the native driver carries it on device; RN Web has no
    // native driver and warns if asked for one.
    const native = Platform.OS !== 'web';
    const leg = (toValue: number) => Animated.timing(pulse, { toValue, duration: 700, useNativeDriver: native });
    const loop = Animated.loop(Animated.sequence([leg(1), leg(0.45)]));
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        { width, height, borderRadius: r, backgroundColor: onDark ? 'rgba(255,255,255,0.22)' : colors.border, opacity: pulse },
        style,
      ]}
    />
  );
}

/** A card-shaped placeholder standing in for one state-driven block. */
export function SkeletonCard({ lines = 2, icon = true }: { lines?: number; icon?: boolean }) {
  return (
    <View style={styles.card} accessible accessibilityLabel="Loading">
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 10 }}>
          <Skeleton width="62%" height={18} />
          {Array.from({ length: Math.max(0, lines - 1) }, (_, i) => (
            <Skeleton key={i} width={i === lines - 2 ? '78%' : '90%'} height={12} />
          ))}
        </View>
        {icon ? <Skeleton width={44} height={44} radius={12} /> : null}
      </View>
    </View>
  );
}

export function Loading({ text }: { text?: string }) {
  return (
    <View style={{ paddingVertical: 40, alignItems: 'center', gap: 12 }}>
      <ActivityIndicator color={colors.brand} />
      {text ? <Muted>{text}</Muted> : null}
    </View>
  );
}

/** Re-export Paper's Tooltip (long-press on device, hover on web). */
export const Tooltip = PaperTooltip;

export { useToast, ToastProvider } from './toast';
export type { ToastTone } from './toast';
export { useConfirm, DialogProvider } from './dialog';
export type { ConfirmOptions } from './dialog';
export { AppRoot } from './root';

// --- local styles -----------------------------------------------------------

const ui = StyleSheet.create({
  header: {
    backgroundColor: colors.brand,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  headerBack: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', marginBottom: 6, marginLeft: -6 },
  headerKicker: {
    color: 'rgba(255,255,255,0.82)',
    fontFamily: fonts.semibold,
    fontSize: 12,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  headerTitle: { color: colors.brandInk, fontFamily: fonts.display, fontSize: 30, letterSpacing: -0.6 },
  greenScreen: { flex: 1, backgroundColor: colors.brand, paddingHorizontal: spacing.xl },
  greenBack: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginLeft: -8 },
  // flexGrow (not flex) so short content still centres but tall content can grow
  // past the viewport and scroll instead of being clipped.
  greenBody: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  label: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: colors.muted,
  },
  section: {
    color: colors.ink,
    fontFamily: fonts.displaySemi,
    fontSize: 17,
    letterSpacing: -0.2,
    marginTop: 4,
  },
  phoneWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  phonePrefix: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: colors.sand,
    borderRightWidth: 1.5,
    borderRightColor: colors.border,
  },
  segTrack: {
    flexDirection: 'row',
    backgroundColor: colors.sand,
    borderRadius: radius.pill,
    padding: 4,
    gap: 4,
  },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: radius.pill },
  segItemOn: {
    backgroundColor: colors.card,
    shadowColor: '#16241D',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  segText: { fontFamily: fonts.semibold, fontSize: 14 },
  tile: { borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.pill,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  note: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: radius.sm,
    padding: 12,
  },
  dayTile: { width: 52, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
