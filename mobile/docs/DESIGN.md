# Wato mobile design system

Wato is for 18–23-year-olds filming dares at night. The clip is the interface; everything else gets out of the way.

## Principles

1. **Video first.** Clips run full-bleed. Chrome is minimal and sits on a scrim only where text needs it.
2. **Dark first.** Dark is the design target, light is a full peer. Never design in one and "invert" for the other.
3. **One accent.** *Flare* (orange-red) is the only brand color. It means "act here" or "yours". If everything is accent, nothing is.
4. **Hierarchy through type, not boxes.** Big heavy display type for what matters, quiet text for the rest. Prefer spacing and a hairline border to cards and shadows.
5. **Everything responds.** Every tappable scales on press and gives a haptic. Optimistic UI by default.
6. **Cheap motion.** Transform and opacity only, on the UI thread (Reanimated). No blur, no animated layout.

## Tokens

All live in `mobile/theme/`. Import from `theme/` (or the specific file), read colors from `useTheme()`.

| File | What |
| --- | --- |
| `colors.ts` | Semantic palettes `darkColors` / `lightColors`: `surface`, `surfaceRaised`, `surfaceSunken`, `border`, `borderStrong`, `text`, `textMuted`, `textFaint`, `accent`, `accentPressed`, `onAccent`, `accentSubtle`, `accentText`, `danger`, `success`, `scrim`, `onVideo`. |
| `typography.ts` | Fonts and the type scale (`hero`, `title`, `heading`, `subheading`, `body`, `bodyStrong`, `label`, `caption`, `overline`, `stat`). |
| `layout.ts` | `spacing`, `radii`, `MIN_TOUCH` (44), `hitSlop`, `TAB_BAR_HEIGHT`. |
| `motion.ts` | `duration`, `springs` (`press`, `snappy`, `bouncy`, `sheet`), `timing`, `pressScale`. |
| `haptics.ts` | `haptic.press / select / react / tick / record / post / warn / error`. |
| `contrast.ts` | WCAG ratio helper and the required color pairs. |
| `use-theme.tsx` | `ThemeProvider` and `useTheme()` → `{ colors, isDark, mode, setMode }`. Mode is `system` / `light` / `dark`, persisted. |

`accent` is a *fill* color (buttons, record button, active states) with `onAccent` text on it. To use the accent as **text or an icon on a surface**, use `accentText`, which is tuned for AA in each theme.

### Contrast

`npm run check:contrast` audits every required pair in both themes (WCAG AA 4.5:1 for text, incl. text on accent, danger, success) and the avatar tones with white initials. Run it whenever you touch `colors.ts`. The gallery shows the same result per theme. `textFaint` is decorative only (placeholders, disabled) and is intentionally not AA.

### Fonts

| Role | Family | License |
| --- | --- | --- |
| Display (headings, big numbers) | Bricolage Grotesque 700 / 800 (`@expo-google-fonts/bricolage-grotesque`) | SIL Open Font License 1.1 |
| Text (body, labels, counts) | DM Sans 400 / 500 / 600 / 700 (`@expo-google-fonts/dm-sans`) | SIL Open Font License 1.1 |

Both are loaded with `expo-font` in `app/_layout.tsx`, which blocks on a dark splash until they are ready. OFL permits bundling in an app; keep the license files from `node_modules/@expo-google-fonts/*/LICENSE*` in any attribution screen. Points and counts use the `stat` variant (DM Sans bold with `tabular-nums`) so digits don't jitter.

Dynamic type: `Text` honors the OS font scale, capped per variant (`maxFontSizeMultiplier`) so chrome-heavy layouts survive large settings. Don't set `allowFontScaling={false}` except on fixed-size glyph labels (tab labels, avatar initials).

### Icons

One set: Ionicons via `@expo/vector-icons`, wrapped by `components/ui/icon.tsx`. Outline when idle, filled when active/selected. No emoji as icons.

## Components (`components/ui/`)

`Text`, `Button` (primary / secondary / ghost / destructive, loading), `IconButton` (plain / filled / video), `Pressable` (the base: press scale + haptic), `Avatar`, `AvatarStack`, `Chip`, `Badge`, `TextField`, `Sheet`, `Toast` (`ToastProvider` + `useToast`), `Skeleton`, `Divider`, `EmptyState`, `ReactionBar`, `ReactionBurst`, `PointsPill`.

Legacy components (`Screen`, `Input`, `ChallengeCard`, …) still compile against the old `constants/theme.ts`, which is now derived from the new palette. Migrate them screen by screen; don't add to `constants/theme.ts`.

## Do / Don't

**Do**
- Use semantic tokens: `colors.surfaceRaised`, never `#1a1a1a`.
- Make every tappable a `Pressable`/`Button`/`IconButton` from `components/ui` (44pt target, press scale, haptic, label).
- Give icon-only controls an `accessibilityLabel` (`IconButton` requires `label`).
- Optimistic update first, reconcile with the server after, roll back + toast on failure (see `ClipCard.react`).
- Use skeletons that match the layout they replace.
- Respect reduced motion: use `useReducedMotion()`; fall back to opacity.
- Left-align text. Let big type carry the screen.

**Don't**
- No purple/blue gradients, glassmorphism or `expo-blur`. The only gradient is a black scrim for legibility on video.
- No emoji as icons, no sparkle icons, no centered hero + subtitle.
- No drop-shadow card grids. Use surface tone + hairline border.
- Don't animate `width`/`height`/`top`/`left`, and don't run animations on the JS thread.
- Don't color text with `accent` on light surfaces; use `accentText`.
- Don't hard-code font names, sizes or hex values in screens.

## Navigation

`expo-router`. `app/(tabs)/_layout.tsx` uses the custom `components/nav/tab-bar.tsx`: Feed, Dares, **Capture** (center action, not a screen — it pushes `/capture`), Groups, You. The bar is solid (no blur) with an accent tick on the active tab. Routes not listed in `TABS` (`messages`, `activity` — the previous API-backed feed) have no tab but still work by link.

Modal routes live in the root `app/_layout.tsx`: `capture` (full-screen, slides up, swipe-back disabled), `clip/[id]` (full-screen, fades up). `gallery` is dev-only.

## How to add a screen

1. Create `app/<name>.tsx` (or under `app/(tabs)/` for a tab body). Default-export the component.
2. Register it in `app/_layout.tsx` only if it needs non-default presentation (modal, fade).
3. Build from `components/ui` and `useTheme()`. Wrap scrolling content with safe-area insets (`useSafeAreaInsets`); tab screens already sit above the tab bar.
4. For video overlays use `onVideo` colors and the scrim pattern in `components/feed/clip-card.tsx`.
5. Show every state: loading (skeleton), empty (`EmptyState`), error (toast or inline), content.
6. Add the new component to `app/gallery.tsx` if it's reusable.
7. Run `npx tsc --noEmit` and `npm run check:contrast`.

## Prototype screens (mock data, no API)

- **Feed** (`app/(tabs)/index.tsx`, `components/feed/clip-card.tsx`): paging full-screen clips. Swipe vertically to page; tap pauses/plays (glyph flash); hold pauses while held; double-tap fires a fire reaction (heart burst); a thin progress line shows position; the right rail has the four reactions (optimistic, rolled back on failure), comments and share (opens a placeholder sheet). Only the visible page and its neighbours mount a video player; playback pauses when the tab loses focus or the app backgrounds. Sound is on by default; the mute button in the rail appears only when paused or after tapping the right edge, and fades after ~2s.
- **Clip detail** (`app/clip/[id].tsx`): same card, full-screen modal, opened by tapping a clip's title/author.
- **Capture** (`app/capture.tsx`): permission gate (with denied → Open Settings state), 3-2-1 timer (toggle), 30 s record with progress ring, flip, torch, review with Retake / Post. Post is simulated: it goes back and shows a toast.
- Feed, inbox and capture run on the dares API (`lib/dares/`); there is no mock data left. Upload progress lives in `components/dares/upload-status.tsx`.

## Design gallery

Dev builds only (`__DEV__`; redirects home otherwise). Open it by **long-pressing the "You" tab**, or by deep link `wato://gallery` (`npx uri-scheme open wato://gallery --ios|--android`, or `/gallery` on web). It renders colors (with live AA audit), type scale, springs, haptics and every component twice — dark, then light.

## Runtime requirements

- Expo Go (SDK 54) is enough for everything here: `react-native-reanimated` 4 / `react-native-worklets`, `react-native-gesture-handler`, `react-native-svg`, `expo-camera`, `expo-video` and `expo-haptics` are all bundled in Expo Go.
- A dev build is needed only to test custom permission strings (Expo Go shows its own) and for production.
- Reanimated 4 requires the New Architecture (Expo Go on SDK 54 has it on).
