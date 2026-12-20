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
    bgSurfaceMuted:     '#F4F4F3',
    // Borders
    borderSubtle:       '#E9E8E6',
    borderStrong:       '#D6D3D1',
    // Text
    textPrimary:        '#19191B',
    textSecondary:      '#51515B',
    textTertiary:       '#676773',
    // Accent
    volt:               '#A4FF00',
    pulseRed:           '#FA114F',
    onVolt:             '#000000',
    accentPrimary:      '#487400',
    accentText:         '#365D00',
    onAccent:           '#FFFFFF',
    accentPrimaryHover: '#2F5100',
    // Trading
    gain:               '#365D00',
    gainSubtle:         '#F3F8E8',
    loss:               '#C00036',
    lossSubtle:         '#FFE7ED',
    neutral:            '#57534E',
    warning:            '#B45309',
    warningSubtle:      '#FEF3C7',
    danger:             '#991B1B',
    info:               '#51515B',
    // Bento (Design D)
    bgCanvas:           '#FAF9F5',
    bgTile:             '#FFFFFF',
    bgTileInset:        '#F4F4F3',
    cta:                '#19191B',
    ctaLabel:           '#FFFFFF',
    mint:               '#426900',
    mintSubtle:         '#E6F2CC',
    rose:               '#C00036',
    roseSubtle:         '#FBE7E9',
    hairline:           '#E9E8E6',
  },
  dark: {
    bgBase:             '#000000',
    bgSurface:          '#1C1C1E',
    bgSurfaceElevated:  '#242426',
    bgSurfaceMuted:     '#2C2C2E',
    borderSubtle:       '#343436',
    borderStrong:       '#48484A',
    textPrimary:        '#FFFFFF',
    textSecondary:      '#C6C6C8',
    textTertiary:       '#8E8E93',
    volt:               '#A4FF00',
    pulseRed:           '#FA114F',
    onVolt:             '#000000',
    accentPrimary:      '#A4FF00',
    accentText:         '#A4FF00',
    onAccent:           '#000000',
    accentPrimaryHover: '#BCFF52',
    gain:               '#A4FF00',
    gainSubtle:         '#1A2404',
    loss:               '#FA114F',
    lossSubtle:         '#390514',
    neutral:            '#A1A1AA',
    warning:            '#F59E0B',
    warningSubtle:      '#78350F',
    danger:             '#DC2626',
    info:               '#C6C6C8',
    // Bento (Design D)
    bgCanvas:           '#000000',
    bgTile:             '#1C1C1E',
    bgTileInset:        '#2C2C2E',
    cta:                '#F5F5F5',
    ctaLabel:           '#111111',
    mint:               '#92E82A',
    mintSubtle:         '#283609',
    rose:               '#FA114F',
    roseSubtle:         '#350914',
    hairline:           '#343436',
  },
} as const;

export type ColorToken = keyof typeof palette.light;

export const glass = {
  light: {
    barBg: 'rgba(250,250,250,0.93)',
    barBorder: 'rgba(0,0,0,0.12)',
    barShadow: 'rgba(0,0,0,0.12)',
    lensBg: 'rgba(0,0,0,0.065)',
    activeInk: palette.light.accentText,
    idleInk: palette.light.textSecondary,
  },
  dark: {
    barBg: 'rgba(38,38,40,0.90)',
    barBorder: 'rgba(255,255,255,0.19)',
    barShadow: 'rgba(0,0,0,0.40)',
    lensBg: 'rgba(255,255,255,0.13)',
    activeInk: palette.dark.accentPrimary,
    idleInk: palette.dark.textPrimary,
  },
} as const;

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
