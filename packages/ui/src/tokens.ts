/**
 * Design tokens — the single source of truth.
 *
 * Daybook · see docs/daybook/README.md. The Tailwind config in `apps/mobile/tailwind.config.js`
 * mirrors a subset of these so NativeWind classes resolve. When a token is added
 * here, mirror it there.
 *
 * Hard rules:
 *  - Never use raw hex in components. Always `palette[mode].<token>`.
 *  - Approve-button color = `accentPrimary`, NEVER `gain`. Green is reserved for fills + P&L.
 *  - All numerals use `font.mono` with tabular-nums.
 */

export type ThemeMode = 'light' | 'dark';

// ── Color ────────────────────────────────────────────────────────────
export const palette = {
  light: {
    // Surfaces
    bgBase:             '#FAF9F5',
    bgSurface:          '#FFFFFF',
    bgSurfaceElevated:  '#FFFFFF',
    bgSurfaceMuted:     '#F6F6F8',
    // Borders
    borderSubtle:       '#E9E8E6',
    borderStrong:       '#D6D3D1',
    // Text
    textPrimary:        '#19191B',
    textSecondary:      '#51515B',
    textTertiary:       '#676773',
    // Accent
    accentPrimary:      '#294BBD',
    accentText:         '#2443AB',
    onAccent:           '#FFFFFF',
    accentPrimaryHover: '#1E3A8A',
    // Trading
    gain:               '#15803D',
    gainSubtle:         '#DCFCE7',
    loss:               '#B91C1C',
    lossSubtle:         '#FEE2E2',
    neutral:            '#57534E',
    warning:            '#B45309',
    warningSubtle:      '#FEF3C7',
    danger:             '#991B1B',
    info:               '#1E40AF',
    // Bento (Design D)
    bgCanvas:           '#FAF9F5',
    bgTile:             '#FFFFFF',
    bgTileInset:        '#F6F6F8',
    cta:                '#172E65',
    ctaLabel:           '#FFFFFF',
    mint:               '#087659',
    mintSubtle:         '#DFF5EB',
    rose:               '#B44428',
    roseSubtle:         '#FBE7E9',
    hairline:           '#E9E8E6',
  },
  dark: {
    bgBase:             '#151517',
    bgSurface:          '#222225',
    bgSurfaceElevated:  '#1C1C1F',
    bgSurfaceMuted:     '#2A2A2E',
    borderSubtle:       '#36363B',
    borderStrong:       '#3F3F46',
    textPrimary:        '#F4F1ED',
    textSecondary:      '#C6C5CF',
    textTertiary:       '#ACABB7',
    accentPrimary:      '#ABBFFF',
    accentText:         '#BACBFF',
    onAccent:           '#151517',
    accentPrimaryHover: '#2563EB',
    gain:               '#22C55E',
    gainSubtle:         '#14532D',
    loss:               '#EF4444',
    lossSubtle:         '#7F1D1D',
    neutral:            '#A1A1AA',
    warning:            '#F59E0B',
    warningSubtle:      '#78350F',
    danger:             '#DC2626',
    info:               '#60A5FA',
    // Bento (Design D)
    bgCanvas:           '#151517',
    bgTile:             '#222225',
    bgTileInset:        '#2A2A2E',
    cta:                '#BDCDFF',
    ctaLabel:           '#15264F',
    mint:               '#7CD6B5',
    mintSubtle:         '#0E2A1D',
    rose:               '#FFA68A',
    roseSubtle:         '#2A1416',
    hairline:           '#36363B',
  },
} as const;

export type ColorToken = keyof typeof palette.light;

// ── Layout ────────────────────────────────────────────────────────────
// One breakpoint for every platform: below it the bottom tab bar, at or above
// it a persistent left rail and a centred workspace. `useIsWide()` reads it.
export const layout = {
  wideBreakpoint: 900,
  railWidth: 224,
  workspaceMaxWidth: 1280,
  minTarget: 44,
} as const;

// ── Typography ────────────────────────────────────────────────────────
export const font = {
  display: 'Newsreader',
  body: 'Figtree',
  mono: 'Figtree',
} as const;

export const type = {
  display:         { size: 32, line: 38, weight: '600' as const },
  h1:              { size: 24, line: 30, weight: '600' as const },
  h2:              { size: 20, line: 26, weight: '600' as const },
  h3:              { size: 17, line: 24, weight: '600' as const },
  body:            { size: 15, line: 22, weight: '400' as const },
  bodyEmphasis:    { size: 15, line: 22, weight: '500' as const },
  caption:         { size: 13, line: 18, weight: '400' as const },
  captionEmphasis: { size: 13, line: 18, weight: '500' as const },
  micro:           { size: 11, line: 14, weight: '500' as const },
  monoPrice:       { size: 17, line: 22, weight: '500' as const },
  monoPriceLg:     { size: 28, line: 34, weight: '600' as const },
} as const;

// ── Spacing (4pt base) ────────────────────────────────────────────────
export const spacing = {
  0: 0, 1: 2, 2: 4, 3: 8, 4: 12, 5: 16, 6: 20, 7: 24, 8: 32, 9: 40, 10: 48, 11: 64,
} as const;

// ── Radii ─────────────────────────────────────────────────────────────
export const radii = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  full: 9999,
} as const;

// ── Motion ────────────────────────────────────────────────────────────
export const motion = {
  micro:     { duration: 150, easing: 'ease-out' as const },
  state:     { duration: 200, easing: 'ease-out' as const },
  sheet:     { duration: 280, easing: 'spring' as const, damping: 22, stiffness: 200 },
  navigate:  { duration: 320, easing: 'spring' as const },
} as const;
