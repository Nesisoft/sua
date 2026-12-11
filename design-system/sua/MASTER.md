# Sua Design System — Master File

> **How to use this file.** Read it before any UI work on the Parent app, the Tutor app, the admin console or the
> public site. When building one screen or flow, first check `design-system/sua/pages/<page-name>.md`. If that file
> exists, its rules **override** this one for that page; otherwise follow this file. Change this file in the same PR
> as any change to the tokens it records, so the two never disagree.

**Product:** Sua, a verified home-tutoring marketplace for Ghana (by Nesisoft)
**Written:** 2026-12-11, from the code as it stood at `1a11895`
**Derived from:** `docs/Sua Prototype.html` (the design reference), `mobile/packages/mobile-core/src/theme/`,
`admin/src/styles.css` + `admin/tailwind.config.js`, `site/template.mjs`, and the UI/UX Pro Max skill's rules.

This is a **refresh within the existing brand**, not a rebrand. The green, cream, gold and coral palette, the two
typefaces and the logo artwork stay. Where the current values fail accessibility, the fix is given as a token change
(see [Known gaps](#14-known-gaps-measured-2026-12-11)) and each value is marked **current** or **target**.

---

## 1. Who it is for, and how it should feel

| Surface                 | People                                                                            | What they are doing                                                         | What the design must do                                                                    |
| ----------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Sua Parent** (app)    | Parents and guardians in Ghana, often on mid-range Android phones and patchy data | Finding a tutor for a child, paying for lessons, checking a lesson happened | Build trust before any money moves. Make every cedi and every lesson easy to follow.       |
| **Sua Tutor** (app)     | Tutors, many working several families around their week                           | Getting verified, running lessons (QR check-in), getting paid               | Put today's job first. Make earnings clear and honest.                                     |
| **Admin console** (web) | Sua operations staff                                                              | Verifying tutors, matching bookings, settling disputes, safeguarding        | Be dense, scannable and hard to misuse. Make every destructive or money action deliberate. |
| **Public site** (web)   | Prospective parents and tutors; app-store reviewers                               | Learning what Sua is, reading the policies                                  | Explain clearly. Be fast on slow connections.                                              |

**Feel:** warm, calm, trustworthy, local. Earthy rather than techy, and grown-up rather than playful. Parents are
paying real money and handing over their children's time, so the design should read like a careful service, not a
game. **Not:** childish or cartoon styling, neon, glassmorphism, heavy gradients or dark-first design.

---

## 2. Surfaces and where their tokens live

| Surface       | Stack                                         | Token source                                                                  | Accent           |
| ------------- | --------------------------------------------- | ----------------------------------------------------------------------------- | ---------------- |
| Sua Parent    | Expo + React Native Paper (MD3)               | `mobile/packages/mobile-core/src/theme/index.ts` + `app-accent.ts` (`parent`) | Coral            |
| Sua Tutor     | Expo + React Native Paper (MD3)               | same, `app-accent.ts` (`teacher`)                                             | Gold             |
| Admin console | React + Vite + Tailwind 3 + shadcn/ui (Radix) | `admin/src/styles.css` (HSL CSS variables) + `admin/tailwind.config.js`       | Gold (sparingly) |
| Public site   | Static HTML from `site/template.mjs`          | CSS custom properties in `site/template.mjs`                                  | Gold + coral     |

**One rule for all four:** screens and components read **tokens**, never raw hex. In the mobile apps that means
`colors.*` / `fonts.*` / `spacing.*` / `radius.*` from `@sua/mobile-core`. In admin it means Tailwind classes backed by
the CSS variables (`bg-primary`, `text-muted-foreground`…).

> **Drift warning:** the four surfaces keep **separate copies** of the palette, and they have already drifted (see
> §14). Until they share one source, a token change here must be applied to every surface that has it.

---

## 3. Colour

### 3.1 Core palette (mobile token names are canonical)

| Token        | Current                   | Role                                                                  | Admin equivalent                                      | Site equivalent      |
| ------------ | ------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------- | -------------------- |
| `bg`         | `#F2EEE4`                 | Page background (warm cream)                                          | `--background` `#FCFAF8` (lighter, see §14)           | `--ground` `#F6F3EA` |
| `sand`       | `#ECE7DC`                 | Secondary surface, segmented-control track                            | `--muted` / `--secondary`                             | `--sand` `#EFEADF`   |
| `card`       | `#FFFFFF`                 | Cards, sheets, inputs                                                 | `--card`                                              | `--surface`          |
| `cardAlt`    | `#F0F5F2`                 | Pale-mint surface for highlighted cards                               | `--accent` (mint)                                     | `--mint` `#E9F2ED`   |
| `border`     | `#E0DACA`                 | Hairlines and card borders (decorative only)                          | `--border` `#E6E2DB`                                  | `--rule` `#E2DCCD`   |
| `ink`        | `#16241D`                 | Primary text                                                          | `--foreground` `#152821`                              | `--ink`              |
| `inkSoft`    | `#46514A`                 | Secondary text that must stay strong                                  | —                                                     | —                    |
| `muted`      | `#5B6B63` (was `#6B7A70`) | Supporting text, labels, captions                                     | `--muted-foreground` `#63746D` → **target `#5B6B63`** | `--muted` `#5B6B63`  |
| `faint`      | `#8A9087`                 | **Non-text only:** control outlines, disabled icons, placeholder dots | —                                                     | —                    |
| `brand`      | `#0F6B4F`                 | Brand green: primary buttons, headers, links, success                 | `--primary` / `--brand` / `--ring`                    | `--brand`            |
| `brandDark`  | `#0B5740`                 | Pressed state, text on `brandSoft`                                    | `--accent-foreground`                                 | —                    |
| `brandSoft`  | `#E9F2ED`                 | Pale-mint tint behind brand content                                   | `--brand-soft`                                        | `--brandSoft`        |
| `brandInk`   | `#FFFFFF`                 | Text and icons on `brand`                                             | `--primary-foreground`                                | `--brandInk`         |
| `danger`     | `#B42318`                 | Errors, destructive actions                                           | `--destructive` `#BA241C`                             | —                    |
| `dangerSoft` | `#FBEAE6`                 | Error banner background                                               | —                                                     | —                    |
| `warn`       | `#9A5008` (was `#B25E09`) | Warnings, overdue, pending attention                                  | `--warning` `#B6670C`                                 | —                    |
| `ok`         | `#0F6B4F`                 | Success (same as brand green, on purpose)                             | `--success` `#22775D`                                 | —                    |
| `rating`     | `#E0A33B`                 | Star ratings, gold in **both** apps; decorative, never text           | `--gold`                                              | —                    |

### 3.2 Per-app accent (`app-accent.ts`)

The two apps share everything **except** the accent, which matches the accent in each app's icon. It is installed once
at startup by `applyAppTheme(app)`; read accent tokens at **render time**, never into a module-level constant (see the
comment in `theme/index.ts` and the guard in `theme/app-accent.test.ts`).

| Token          | Tutor (gold)              | Parent (coral) | Use                                                   |
| -------------- | ------------------------- | -------------- | ----------------------------------------------------- |
| `accent`       | `#E0A33B`                 | `#C85126`      | Secondary call to action, highlights, the active step |
| `accentInk`    | `#3A2C08` (dark brown)    | `#FFFFFF`      | Text and icons **on** a solid `accent` fill           |
| `accentDark`   | `#7E6230` (was `#9A7A3C`) | `#9E3F1C`      | Text on `accentSoft`, pressed state                   |
| `accentSoft`   | `#FBF1DC`                 | `#FDECE4`      | Tinted call-out backgrounds                           |
| `accentBorder` | `#F1DFB0`                 | `#F5C9B6`      | Hairline on an `accentSoft` surface                   |

**Accent rules**

- **Gold never carries white text** (2.22:1) and is **never a text colour** on light surfaces (1.91:1 on cream). On
  gold, write in `accentInk`.
- **Coral as text only on white** `card` (4.51:1). On cream or a tint it drops to 3.9:1, so use `accentDark`.
- The bright icon coral `#FD6343` stays in the **artwork only**; it reaches 2.98:1 with white text.
- **One accent call to action per screen at most.** Brand green is the primary action; the accent supports it.

### 3.3 Meaning is never colour alone

Every status shows **an icon or a word** as well as a colour: `StatusBadge` pairs each session status with a glyph,
and badges carry text. Red and green must not be the only difference between two states, because many users cannot
tell them apart.

### 3.4 Measured contrast (WCAG 2.1; normal text needs 4.5:1, large text and UI parts 3:1)

| Pair                                         | Ratio              | Verdict                                                          |
| -------------------------------------------- | ------------------ | ---------------------------------------------------------------- |
| `ink` on `bg` / `card`                       | 13.90 / 16.10      | Pass                                                             |
| `inkSoft` on `bg` / `card`                   | 7.15 / 8.28        | Pass                                                             |
| `muted` `#5B6B63` on `bg` / `sand` / `card`  | 4.86 / 4.57 / 5.63 | Pass (the old `#6B7A70` was 3.90 / 3.67 / 4.52)                  |
| `faint` on `bg` / `card`                     | 2.82 / 3.27        | **Fail** as text; OK as a control outline on `card` (3:1)        |
| `brand` on `bg` / `card`; white on `brand`   | 5.60 / 6.49; 6.49  | Pass                                                             |
| `accentInk` on gold                          | 6.14               | Pass                                                             |
| white on coral `accent`                      | 4.51               | Pass (only just)                                                 |
| Tutor `accentDark` `#7E6230` on `accentSoft` | 5.09               | Pass (the old `#9A7A3C` was 3.58)                                |
| Parent `accentDark` on `accentSoft`          | 5.75               | Pass                                                             |
| `warn` `#9A5008` on `bg` / `card`            | 5.14 / 5.96        | Pass (the old `#B25E09` was 4.03 / 4.67)                         |
| `danger` on `card` / `dangerSoft`            | 6.57 / 5.64        | Pass                                                             |
| `border` on `card`                           | 1.40               | Decorative only; it must **not** be the only outline of an input |
| Admin `--muted-foreground` on `--muted`      | 4.38               | **Fail**; `#5B6B63` gives 4.99                                   |
| Admin `--gold` on `--background`             | 2.28               | **Fail** as text; use `--warning` or `#8A6116` (5.30)            |

---

## 4. Typography

**Display:** Bricolage Grotesque (Bold 700, Semibold 600), for headings, hero numbers and the wordmark.
**Body:** Hanken Grotesk (Regular 400, Medium 500, Semibold 600, Bold 700), for everything else.

| Surface | How the fonts load                                                                     |
| ------- | -------------------------------------------------------------------------------------- |
| Mobile  | Registered at startup under the names in `fonts` (`Bricolage-Bold`, `Hanken-Regular`…) |
| Admin   | Google Fonts link in `admin/index.html` (Bricolage opsz 600/700; Hanken 400–700)       |
| Site    | Self-hosted WOFF2 in `site/assets/fonts/` with `font-display: swap`                    |

### 4.1 Mobile type scale (from `styles` in `theme/index.ts`)

| Style        | Font               | Size  | Tracking   | Line height (target) | Use                                      |
| ------------ | ------------------ | ----- | ---------- | -------------------- | ---------------------------------------- |
| `h1`         | Bricolage Bold     | 26    | −0.5       | 32                   | Screen title (`ScreenTitle`)             |
| `h2`         | Bricolage Semibold | 19    | −0.3       | 24                   | Section title, card headline             |
| `h3`         | Hanken Semibold    | 15    | 0          | 20                   | Row title, list item title               |
| `body`       | Hanken Regular     | 15    | 0          | 22                   | Body copy                                |
| `label`      | Hanken Medium      | 13    | 0          | 18                   | Field labels (in `muted`)                |
| `muted`      | Hanken Regular     | 13    | 0          | 18                   | Captions, metadata                       |
| badge        | Hanken Semibold    | 12    | 0          | 16                   | Badges, chips                            |
| Hero numbers | Bricolage Bold     | 28–46 | −0.5 to −1 | ≈ 1.15 × size        | Balances, totals, the check-in countdown |

**Rules**

- **12 is the floor.** The only exception is the bottom tab-bar label (11, the platform convention). Sizes 10 and 11.5
  in `ui/index.tsx` and the chat timestamps break this (§14).
- **Line heights are not set today.** React Native's default is tight for Hanken. Set the target line heights above in
  `styles` rather than per screen.
- **Respect the phone's text-size setting.** Never set `allowFontScaling={false}` on body text. Where a layout truly
  cannot grow (tab labels, the QR countdown), cap it with `maxFontSizeMultiplier={1.3}` and check the screen at the
  largest size.
- Use sentence case. Use title case only for proper nouns and app names ("Sua Tutor").

### 4.2 Admin and site

- **Admin:** Hanken 14px base (`text-sm`) for tables and forms; Bricolage (`font-display`) for `PageHeader` titles and
  stat values. Use tabular numbers (`tabular-nums`) for money and counts in tables.
- **Site:** fluid headings with `clamp()` (h1 `clamp(2.45rem, 6vw, 4.3rem)`), body about 1rem/1.55, lede capped at
  40–52ch. Bricolage uses `font-optical-sizing: auto`.

---

## 5. Spacing, radius, elevation

### 5.1 Spacing (mobile `spacing`, a 4-point grid)

| Token         | px  | Use                                                                                   |
| ------------- | --- | ------------------------------------------------------------------------------------- |
| `xs`          | 4   | Icon-to-label gap, label-to-field gap                                                 |
| `sm`          | 8   | Gap inside a card, between chips; the **minimum gap between two touch targets**       |
| `md`          | 12  | Gap between cards in a list (`styles.scroll` gap)                                     |
| `lg`          | 16  | Screen padding, card padding, header padding                                          |
| `xl`          | 24  | Gap between sections                                                                  |
| _(add)_ `2xl` | 32  | Top of empty states and hero blocks; add it to `spacing` instead of hard-coding 28/40 |

Admin uses Tailwind's scale (`p-4`, `gap-6`…) and a container capped at 1400px. The site uses `.wrap` at max 76rem
with 1.5rem side padding.

### 5.2 Radius

| Token  | Mobile | Use                                             | Admin                            | Site                 |
| ------ | ------ | ----------------------------------------------- | -------------------------------- | -------------------- |
| `sm`   | 12     | Buttons, inputs, tiles (Paper `roundness: 3`)   | `rounded-sm` ≈ 5.6px             | —                    |
| `md`   | 16     | Cards                                           | `rounded-md` ≈ 7.6px             | 16 (spot images)     |
| `lg`   | 20     | Sheets, hero cards, the check-in screen         | `rounded-lg` = `--radius` 0.6rem | 20–26 (cards 22)     |
| `pill` | 999    | Chips, badges, segmented controls, status pills | `rounded-full`                   | 999 (buttons, pills) |

Admin is deliberately tighter, as a work tool. Mobile and site share the soft, rounded look.

### 5.3 Elevation

- **Mobile:** one level. `styles.card` uses a 1px `border` plus shadow ink `#16241D` at 5% opacity, radius 12, offset
  y 4 (`elevation: 1` on Android). Separate surfaces with borders and tints, not stacked shadows.
- **Admin:** borders only (shadcn defaults). Shadows are for popovers and dialogs.
- **Site:** `--shadow` (two-layer, 4–7% ink) on cards and art; `--shadowLg` for the hero.

---

## 6. Iconography

| Surface | Set                                                                                                  | Default size                                      |
| ------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Mobile  | Material Community Icons via `@expo/vector-icons` (the `Icon` component; also Paper's icon renderer) | 20 (16 inline, 24 in the tab bar and headers)     |
| Admin   | `lucide-react`                                                                                       | 16 (`h-4 w-4`) in buttons and rows; 20 in headers |
| Site    | Inline SVG illustrations in `site/illustrations.mjs`                                                 | —                                                 |

**Icon vocabulary (mobile; keep one meaning per glyph).** This is copied from the legend at the top of
`ui/index.tsx`; if they ever disagree, update both.

| Concept             | Icon                                                     |
| ------------------- | -------------------------------------------------------- |
| Verification        | `check-decagram`                                         |
| Escrow / money      | `shield-check` (protection) · `wallet` · `cash-multiple` |
| Subject             | `book-open-variant`                                      |
| Rating / review     | `star` / `star-outline`                                  |
| In person / virtual | `map-marker-outline` / `video-outline` (via `modeMeta`)  |
| Sessions            | `calendar-clock`                                         |
| Inbox               | `inbox` / `inbox-outline`                                |
| Find a tutor        | `card-search`                                            |
| Child               | `account-child` / `account-child-outline`                |
| Dispute             | `scale-balance` / `gavel`                                |
| Amendment           | `swap-horizontal`                                        |
| Progress report     | `file-chart-outline`                                     |
| Profile             | `account-circle` / `account-circle-outline`              |

Session-status glyphs live in `STATUS_ICON` (used by `StatusBadge`); notification glyphs live in the shared
`InboxView`. **Never use emoji as icons.** An icon that is the only content of a button must have an accessible label
(§10).

**Logo and app icons:** source artwork lives in `brand/`; every icon and logo is generated from it by
`scripts/gen-brand-assets.mjs`. Never redraw the logo in code; use the `Logo` component.

---

## 7. Components

### 7.1 Mobile UI kit (`@sua/mobile-core/ui`)

**Build every screen from the kit.** If a screen needs something the kit doesn't have, add it to the kit (with a
Paper base where one exists), not to the screen. The kit currently exports:

- **Frame:** `Screen`, `GreenScreen`, `GreenHeader`, `ScreenTitle`, `SectionTitle`, `Card`, `Divider`, `Hero`
- **Text:** `Body`, `Muted`, `Label`, `ErrorText`
- **Actions:** `Button`, `Chip`, `Segmented`, `Toggle`, `Checkbox`, `CheckCard`, `ListRow`, `Tooltip`
- **Inputs:** `Field`, `PhoneField`, `UploadRow`
- **Status:** `Badge`, `StatusBadge`, `Stars`, `ProgressSteps`, `InfoCard`, `AlertNote`, `EmptyState`, `Skeleton`,
  `SkeletonCard`, `Loading`
- **Domain:** `SessionCard`, `DayTile`, `ChildPill`, `ChildFilter`, `Avatar`, `IconTile`, `Logo`, `Carousel`

| Component                           | Spec                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Button**                          | Tones: `primary` (brand fill, white text), `accent` (accent fill, `accentInk` text), `white`, `ghost`, `danger`. Height **52**; `compact` is 40, so give it `hitSlop` to reach 44. Radius `sm`. One `primary` per screen; in a flow it sits at the bottom, full width. While a request runs: disabled + spinner, label unchanged. |
| **Field / PhoneField**              | Paper `TextInput`. The label is always visible (never placeholder-only). Helper or error text sits **directly below** the field (`HelperText`). Phone numbers use `PhoneField` with a fixed `+233` prefix. Font size 16 (stops iOS zooming). The outline must be ≥ 3:1 on its surface: use `faint` on `card`.                     |
| **Chip**                            | Pill, `border` outline, `inkSoft` 13 Medium text; active = brand fill + white text. About 33px tall, so it needs `hitSlop` to reach 44. Supports `disabled` (dimmed, can't be pressed).                                                                                                                                           |
| **Segmented**                       | `sand` track, pill items, white selected item with a soft shadow. 2–4 options only; more than that should be `Chip`s.                                                                                                                                                                                                             |
| **Card**                            | `styles.card`: white, `border`, radius `md`, padding `lg`, gap `sm`. A tappable card uses `TouchableRipple` and states where it goes (`chevron-right`).                                                                                                                                                                           |
| **GreenHeader / GreenScreen**       | Brand-green surface with white text (subtitles at 82% white, ≈ 5.3:1). Reserve it for the **hero** of a tab (Home, Wallet) and immersive moments (QR check-in). Don't stack two green blocks.                                                                                                                                     |
| **StatusBadge / Badge**             | Pill, 12 Semibold, always icon + word. Colours come from the status, not chosen per screen.                                                                                                                                                                                                                                       |
| **SessionCard**                     | The one way to show a session anywhere. Headline is the **level** ("SHS session"); the subline is "Covers: subjects"; then time · duration · child. Use `showTutor` and `showChild` instead of building a variant.                                                                                                                |
| **EmptyState / Skeleton / Loading** | Every list has all three states. Show a skeleton for content loads over about 300ms; use a spinner only inside buttons. An empty state says what will appear here and offers the next action.                                                                                                                                     |
| **Dialogs and toasts**              | `useConfirm` (Paper `Dialog`, promise-based) for confirmation; `useToast` (Paper `Snackbar`) for results. A destructive confirm names the consequence ("This ends the arrangement after Friday's lesson").                                                                                                                        |

### 7.2 Admin components (`admin/src/components/ui/` + shared pieces)

- **shadcn on Radix:** `button`, `card`, `input`, `label`, `badge`, `table`, `dialog`, `tabs`, `sonner`, plus Radix
  `select` and `dropdown-menu`. Use these; don't hand-roll dialogs or menus, because Radix manages focus.
- **Page pieces:** `AppShell` (sidebar), `PageHeader`, `Stat`, `Loading`, `EmptyState`, `ErrorState`, a status
  `Badge` via `statusVariant`/`severityVariant`, and `IdTag` for any id shown to an operator.
- **Tables** use the semantic `table` component (`thead`/`tbody`), right-aligned tabular numbers for money, and
  status as a `Badge`, not just coloured text.
- **Every money or state-changing action is confirm-gated** in a `Dialog` that restates the amount and effect, with
  the destructive button styled `destructive`.

---

## 8. Layout and navigation

### 8.1 Mobile

- **Five tabs in both apps:** Home · Sessions · Wallet · Inbox · Profile. Don't add a sixth; new areas become stack
  screens reached from Home or Profile.
- **Safe areas:** always render inside `Screen` (it pads for the notch and the gesture bar). Never hard-code a top
  padding.
- **One primary action per screen**, at the bottom in flows. Back is the top-left arrow or a system gesture; never
  hide it in a flow that takes money.
- **Wizards** (booking, onboarding) use `ProgressSteps`, keep state across steps, show a **Review** step before the
  first money action, and can be resumed.
- **Home is state-driven:** one primary block for "what to do now", then quick actions. Don't stack marketing on Home.
- **Lists** over about 50 items use `FlatList` (virtualised), not `ScrollView` + `map`.

### 8.2 Admin

Sidebar shell; each route has `PageHeader` (title + one-line purpose + primary action), filters above the table, and
detail pages with the decision actions grouped at the top right. Design for 1280px wide first; it must not break at
1024px.

### 8.3 Site

`.wrap` (76rem) and `.wrap.narrow` (48rem) for reading pages. Mobile-first, with breakpoints at 52rem and 60rem as in
`template.mjs`. No horizontal scroll at 320px.

---

## 9. Motion and feedback

| Rule                                    | Value                                                                                                                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Press feedback                          | `TouchableRipple` (Material ripple) on everything tappable; visible within 100ms                                                                                                                                    |
| Small state changes (toggle, chip, tab) | 150–200ms, ease-out                                                                                                                                                                                                 |
| Screen and sheet transitions            | expo-router / Paper defaults (about 250–300ms); don't override them per screen                                                                                                                                      |
| Live data                               | Poll via TanStack Query `refetchInterval`; while waiting show "Waiting for the tutor to scan…" plus a quiet pulse, not a spinner                                                                                    |
| Animate only                            | Opacity and transform. Never animate width, height or layout.                                                                                                                                                       |
| Reduced motion                          | Honour the OS setting (`AccessibilityInfo.isReduceMotionEnabled` / `useReducedMotion` from Reanimated; `prefers-reduced-motion` on web) by turning off carousels and pulses. Today only the site does this (§14).   |
| Haptics                                 | None today (`expo-haptics` isn't installed). If added (it is a native module, so pin it to the Expo SDK's bundled version like the others), use one success haptic on QR check-in open and close, and nothing else. |

---

## 10. Accessibility (must-haves)

1. **Contrast:** text ≥ 4.5:1 (≥ 3:1 at 18pt+, or 14pt bold); control outlines and focus rings ≥ 3:1. Use the
   measured table in §3.4, and remeasure when a token changes.
2. **Touch targets:** at least **44×44pt** (iOS) / **48×48dp** (Android), with ≥ 8px between targets. When a control is
   visually smaller (back arrows, chips, compact buttons, star ratings), extend it with `hitSlop`.
3. **Names for screen readers:** every icon-only control has `accessibilityLabel` (mobile) or `aria-label` (web), plus
   `accessibilityRole` (`button`, `link`, `tab`, `checkbox`) and state (`accessibilityState={{ checked, selected,
disabled }}`). Decorative icons next to text are hidden (`accessible={false}` / `aria-hidden`).
4. **Reading order** matches visual order. Badge counts are announced as a phrase ("3 unread messages").
5. **Text scaling** works up to the largest OS size without clipping key information (§4.1).
6. **Focus (web):** never remove focus rings. Admin uses `ring` (brand green); the site uses a 3px gold outline. Radix
   dialogs trap and return focus; keep that behaviour.
7. **Forms:** a visible label on every field; errors next to the field and announced; never wipe what the user typed
   on an error.
8. **Carousels** (welcome screens) have visible controls and stop for reduced motion.
9. **Colour is never the only signal** (§3.3).

---

## 11. Content and voice

- **Plain English for Ghana.** Short sentences, everyday words, no jargon ("escrow" gets a one-line explanation the
  first time a parent meets it).
- **People, not roles:** users see **"tutor"**, never "teacher" (only code, the `@sua/teacher` workspace and
  `users.role` keep the old word), and **"child"**, never "ward".
- **Money:** always through `formatMinor` (for example "GH₵70.00"), never by hand, never a float. Keep **"Available
  now"** (withdrawable) separate from **"Coming in"** (projected), and never add the two together.
- **Before a money action,** say exactly what will be charged and what happens next. Before a non-refundable action,
  say so plainly ("The booking fee isn't refunded, but it's kept as credit for your next booking").
- **Dates and times:** "Mon 14 Dec · 4pm", and "Pay by 13 Dec". Use a relative form only inside 48 hours ("Today 4pm",
  "Tomorrow").
- **Phone numbers** show as `+233 24 123 4567`. There is no shared formatter yet; add one to `@sua/shared` rather than
  formatting per screen.
- **Errors** say what happened and what to do next, in the user's terms ("That code has expired. Send a new one."),
  never a status code.
- **SMS copy** (Hubtel) fits one segment: 160 GSM-7 characters.

---

## 12. Trust, safety and privacy in the UI

These come from locked product decisions (`CLAUDE.md`). A redesign must keep all of them.

- **Location:** discovery shows **coarse distance only** ("about 3 km away"), from an area about 5km wide. The exact
  lesson location appears **only** to the matched tutor of a **confirmed, live** arrangement. A tutor can only
  _suggest_ a correction.
- **Children:** a tutor sees the child's **first name** only. Never add fields that show more child data than the
  schema holds.
- **Chat:** phone numbers and emails are masked to `••••` by the server; the UI must not try to reveal or "fix" them.
- **Consent:** Terms and Privacy checkboxes are **never pre-ticked**. Legal text is rendered from `docs/legal/*.md` and
  never paraphrased in the UI. Changing that wording is a version bump that makes users consent again.
- **Verification:** show the `check-decagram` "Verified" badge (and GES-licensed and other badges) wherever a tutor is
  presented to a parent; it is the main trust signal.
- **Safeguarding and reporting:** keep "Report a concern" (parent session screen) and "Report a problem" (both apps,
  on `logged`/`verified` sessions) where they are today: visible on the session screen itself, never moved into a menu
  or behind extra taps.

---

## 13. Anti-patterns (do not use)

- Raw hex, `rgba()` or font names inside screens. Use tokens.
- Gold text on light surfaces; white text on gold; coral text on cream.
- `faint` (`#8A9087`) for any text, including timestamps and placeholders. Use `muted`.
- Placeholder-only fields; errors shown only in a toast or only at the top of a form.
- Icon-only buttons without an accessible label.
- Text below 12px (tab labels excepted).
- A second primary button on a screen; two green hero blocks stacked.
- Hiding Back or Cancel in a flow that takes money.
- Pre-ticked consent boxes; paraphrased legal text.
- Showing precise locations or full child names outside the cases in §12.
- Mixing "teacher" and "tutor", or "ward" and "child", in user-facing copy.
- Spinners for whole-screen loads (use `Skeleton`); horizontal swipe as the only way to reach content.
- New one-off components in a screen file when the kit has, or should have, the piece.

---

## 14. Known gaps (measured 2026-12-11)

These are where the code is behind this file. Fix them before or as part of the redesign, starting with the
foundation tokens, since one token change fixes every screen.

`mobile/packages/mobile-core/src/theme/contrast.test.ts` now guards the fixed rows: it fails if a text token drops
below 4.5:1 on a light surface in either app, or if `faint` is used as a text colour again.

| #   | Gap                                              | Evidence                                                                                                                              | Fix                                                                                                                                                    |
| --- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `muted` fails on cream and sand                  | 3.90:1 on `bg`, 3.67:1 on `sand`                                                                                                      | **Mobile fixed** 2026-12-11: `muted` is `#5B6B63`. Admin `--muted-foreground` still to change.                                                         |
| 2   | `faint` used as text                             | 25 uses of `colors.faint`, 17 of them text (chat timestamps, footnotes, "Not set", placeholders, inactive tab labels); 2.82:1 on `bg` | **Fixed** 2026-12-11: the 17 text uses are `muted`; the 8 icon, outline and disabled uses stay `faint`.                                                |
| 3   | Tutor `accentDark` fails on `accentSoft`         | 3.58:1 (it is Paper's `onSecondaryContainer`)                                                                                         | **Fixed** 2026-12-11: `#7E6230` (5.09:1), also in the unused `admin` entry.                                                                            |
| 4   | `warn` fails on cream                            | 4.03:1 on `bg`                                                                                                                        | **Fixed** 2026-12-11: `#9A5008` (5.14:1).                                                                                                              |
| 5   | Small touch targets                              | Back buttons 34×34 and 40×40; chips about 33px; compact button 40; `hitSlop` used 0 times                                             | Add `hitSlop` in the kit components (`headerBack`, `greenBack`, `Chip`, compact `Button`, `Stars`)                                                     |
| 6   | Screen-reader labels missing                     | `accessibilityLabel` used 4 times and `accessibilityRole` twice across about 56 screens                                               | Give icon-only kit components a required `label` prop; audit the screens                                                                               |
| 7   | Text below 12px                                  | Sizes 10 and 11.5 in `ui/index.tsx`, 11 in `profile-photo`, chat timestamps                                                           | Raise to 12; tab labels (11) may stay                                                                                                                  |
| 8   | No line heights                                  | `styles` sets none                                                                                                                    | Add the target line heights from §4.1                                                                                                                  |
| 9   | No reduced-motion handling in the apps           | 0 checks                                                                                                                              | Gate `Carousel` auto-advance and pulses on the OS setting                                                                                              |
| 10  | Text scaling untested                            | 0 uses of `maxFontSizeMultiplier`                                                                                                     | Test at the largest size; cap only the fixed-size layouts                                                                                              |
| 11  | Inputs outlined at 1.40:1                        | `border` on white                                                                                                                     | Paper `outline` → `faint` for inputs (3.27:1 on `card`)                                                                                                |
| 12  | Palette copied four times and drifted            | Cream `#F2EEE4` / `#F6F3EA` / `#FCFAF8`; muted three values; admin gold 52% lightness vs mobile 55%                                   | Move the palette into `@sua/shared` (or generate the admin CSS and site variables from one file); decide whether admin's lighter canvas is intentional |
| 13  | Admin gold used as text                          | 1 use of `text-gold`; 2.28:1                                                                                                          | Use `text-warning` or a darker gold (`#8A6116`, 5.30:1)                                                                                                |
| 14  | Admin dark tokens exist but can't be switched on | `.dark` defined, no toggle                                                                                                            | Either add the toggle or remove the dead tokens; the mobile apps are light-only by decision                                                            |
| 15  | Admin screen-reader labels                       | 1 `aria-label` in admin                                                                                                               | Label icon-only buttons (row actions, dialog close)                                                                                                    |

---

## 15. Pre-delivery checklist (every UI change)

- [ ] Uses kit components and tokens only; no raw hex, sizes or font names in screens
- [ ] Text contrast ≥ 4.5:1 against its **actual** surface (cream, sand, tint or white, not just white)
- [ ] No text in `faint`, gold-on-light or coral-on-cream
- [ ] Every target ≥ 44pt / 48dp (with `hitSlop` where needed) and ≥ 8px apart
- [ ] Icon-only controls have `accessibilityLabel` / `aria-label` and a role
- [ ] Loading, empty and error states exist; buttons show progress while a request runs
- [ ] Works at the largest OS text size and on a 360dp-wide Android screen
- [ ] Respects safe areas (`Screen`); the primary action isn't under the gesture bar
- [ ] Money shown via `formatMinor`; "Available now" never added to "Coming in"
- [ ] Copy says "tutor" and "child"; errors say what to do next
- [ ] Privacy rules in §12 hold (no precise location, child first name only, masked chat)
- [ ] Reduced motion respected for anything that moves on its own
- [ ] Admin: destructive and money actions confirm-gated, focus visible, tables semantic
- [ ] `pnpm typecheck` + `pnpm lint` green; screen checked in the web bundle **and** on a real device

---

## 16. Page overrides and using the skill

**Page overrides:** when a screen or flow needs rules that differ from this file (for example dense admin tables, or
the immersive check-in screen), create `design-system/sua/pages/<page-name>.md` holding **only the differences**. Keep
everything else here.

**Asking Claude Code for UI work:** start the prompt with "Read `design-system/sua/MASTER.md` (and
`pages/<page>.md` if it exists)", then name the flow. For stack-specific guidance from the UI/UX Pro Max skill:

```bash
python3 ~/.claude/skills/ui-ux-pro-max/scripts/search.py "<concern>" --stack react-native   # Parent / Tutor apps
python3 ~/.claude/skills/ui-ux-pro-max/scripts/search.py "<concern>" --stack shadcn         # admin console
python3 ~/.claude/skills/ui-ux-pro-max/scripts/search.py "<concern>" --domain ux            # cross-cutting UX rules
```

Do **not** regenerate this file with the skill's `--design-system --force`. Given a plain product description, the
generator proposes a different brand (it suggested indigo with Comic Neue for Sua). The brand values here are fixed;
use the skill for rules and checks, not for the palette or type.
