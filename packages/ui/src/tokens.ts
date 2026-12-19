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

// ── Daybook luminous wave-card palettes ──────────────────────────────
// Multi-stop gradient ramps + translucent ribbon fills derived from the
// Daybook Light reference (cobalt, lavender, coral/peach, gold, sky/cyan,
// rose/pink, mint/sage). All components read these tokens instead of raw hex.
export interface PaperTonePalette {
  /** Base diagonal ramp: top-left (soft) → mid → bottom-right (rich). */
  start: string;
  mid: string;
  end: string;
  /** Translucent sweeping wave ribbon colors. */
  waveA: string;
  waveB: string;
  waveLine: string;
  /** Readable foreground ink sitting on top of the gradient. */
  ink: string;
  muted: string;
  /** Tinted chip / icon badge fill on top of the gradient. */
  badgeBg: string;
  badgeInk: string;
  border: string;
}

export const paperTones: Record<
  ThemeMode,
  Record<'blue' | 'lavender' | 'lilac' | 'peach' | 'gold' | 'cyan' | 'pink' | 'mint', PaperTonePalette>
> = {
  light: {
    blue: {
      start: '#EEF3FF',
      mid: '#C7DCFF',
      end: '#6C9BFF',
      waveA: 'rgba(255,255,255,0.68)',
      waveB: 'rgba(65,114,242,0.34)',
      waveLine: 'rgba(255,255,255,0.85)',
      ink: '#12275A',
      muted: '#2C4275',
      badgeBg: 'rgba(255,255,255,0.72)',
      badgeInk: '#2045B8',
      border: 'rgba(65,114,242,0.22)',
    },
    lavender: {
      start: '#F3EEFF',
      mid: '#DCD0FF',
      end: '#9B7CF8',
      waveA: 'rgba(255,255,255,0.70)',
      waveB: 'rgba(130,92,240,0.34)',
      waveLine: 'rgba(255,255,255,0.86)',
      ink: '#241459',
      muted: '#453180',
      badgeBg: 'rgba(255,255,255,0.74)',
      badgeInk: '#5B39C6',
      border: 'rgba(123,86,238,0.24)',
    },
    lilac: {
      start: '#F3EEFF',
      mid: '#DCD0FF',
      end: '#9B7CF8',
      waveA: 'rgba(255,255,255,0.70)',
      waveB: 'rgba(130,92,240,0.34)',
      waveLine: 'rgba(255,255,255,0.86)',
      ink: '#241459',
      muted: '#453180',
      badgeBg: 'rgba(255,255,255,0.74)',
      badgeInk: '#5B39C6',
      border: 'rgba(123,86,238,0.24)',
    },
    peach: {
      start: '#FFF0EA',
      mid: '#FFD1BF',
      end: '#F58E71',
      waveA: 'rgba(255,255,255,0.68)',
      waveB: 'rgba(229,103,72,0.34)',
      waveLine: 'rgba(255,255,255,0.86)',
      ink: '#4A180D',
      muted: '#733020',
      badgeBg: 'rgba(255,255,255,0.76)',
      badgeInk: '#B83F24',
      border: 'rgba(224,104,76,0.24)',
    },
    gold: {
      start: '#FFF6E3',
      mid: '#FFE2A8',
      end: '#F4B458',
      waveA: 'rgba(255,255,255,0.72)',
      waveB: 'rgba(224,146,38,0.32)',
      waveLine: 'rgba(255,255,255,0.88)',
      ink: '#432506',
      muted: '#6B4214',
      badgeBg: 'rgba(255,255,255,0.78)',
      badgeInk: '#A3620C',
      border: 'rgba(220,152,52,0.26)',
    },
    cyan: {
      start: '#E6F7FD',
      mid: '#BBE8F8',
      end: '#4ABEE8',
      waveA: 'rgba(255,255,255,0.72)',
      waveB: 'rgba(24,154,204,0.30)',
      waveLine: 'rgba(255,255,255,0.88)',
      ink: '#0B3548',
      muted: '#20556D',
      badgeBg: 'rgba(255,255,255,0.78)',
      badgeInk: '#0D7298',
      border: 'rgba(34,158,205,0.24)',
    },
    pink: {
      start: '#FEF0F6',
      mid: '#FAD0E3',
      end: '#EC82B4',
      waveA: 'rgba(255,255,255,0.70)',
      waveB: 'rgba(218,86,148,0.30)',
      waveLine: 'rgba(255,255,255,0.86)',
      ink: '#4E1230',
      muted: '#74284E',
      badgeBg: 'rgba(255,255,255,0.76)',
      badgeInk: '#AD2E6C',
      border: 'rgba(218,86,148,0.24)',
    },
    mint: {
      start: '#E5F9F1',
      mid: '#B8ECDA',
      end: '#4AC098',
      waveA: 'rgba(255,255,255,0.70)',
      waveB: 'rgba(18,150,108,0.30)',
      waveLine: 'rgba(255,255,255,0.86)',
      ink: '#073828',
      muted: '#1A5A45',
      badgeBg: 'rgba(255,255,255,0.78)',
      badgeInk: '#097353',
      border: 'rgba(20,152,110,0.24)',
    },
  },
  dark: {
    blue: {
      start: '#17233E',
      mid: '#1F3561',
      end: '#375DAA',
      waveA: 'rgba(164,196,255,0.16)',
      waveB: 'rgba(92,140,255,0.26)',
      waveLine: 'rgba(188,214,255,0.34)',
      ink: '#F2F6FF',
      muted: '#C0CEF0',
      badgeBg: 'rgba(186,208,255,0.16)',
      badgeInk: '#CFE0FF',
      border: 'rgba(146,180,255,0.28)',
    },
    lavender: {
      start: '#22193C',
      mid: '#342460',
      end: '#5F44A8',
      waveA: 'rgba(210,190,255,0.16)',
      waveB: 'rgba(155,120,255,0.26)',
      waveLine: 'rgba(222,208,255,0.34)',
      ink: '#F6F2FF',
      muted: '#D1C4F2',
      badgeBg: 'rgba(206,186,255,0.16)',
      badgeInk: '#E0D2FF',
      border: 'rgba(180,154,255,0.30)',
    },
    lilac: {
      start: '#22193C',
      mid: '#342460',
      end: '#5F44A8',
      waveA: 'rgba(210,190,255,0.16)',
      waveB: 'rgba(155,120,255,0.26)',
      waveLine: 'rgba(222,208,255,0.34)',
      ink: '#F6F2FF',
      muted: '#D1C4F2',
      badgeBg: 'rgba(206,186,255,0.16)',
      badgeInk: '#E0D2FF',
      border: 'rgba(180,154,255,0.30)',
    },
    peach: {
      start: '#341D18',
      mid: '#4D2820',
      end: '#8E4332',
      waveA: 'rgba(255,198,176,0.14)',
      waveB: 'rgba(244,126,96,0.26)',
      waveLine: 'rgba(255,204,186,0.32)',
      ink: '#FFF3EE',
      muted: '#F0C8BA',
      badgeBg: 'rgba(255,188,166,0.16)',
      badgeInk: '#FFC4B0',
      border: 'rgba(250,158,132,0.30)',
    },
    gold: {
      start: '#2E2012',
      mid: '#4A3117',
      end: '#8B5B22',
      waveA: 'rgba(255,222,158,0.14)',
      waveB: 'rgba(240,174,72,0.26)',
      waveLine: 'rgba(255,228,174,0.34)',
      ink: '#FFF7E8',
      muted: '#EED4A6',
      badgeBg: 'rgba(255,214,142,0.16)',
      badgeInk: '#FFDA98',
      border: 'rgba(245,190,104,0.30)',
    },
    cyan: {
      start: '#122731',
      mid: '#183C4C',
      end: '#266882',
      waveA: 'rgba(156,226,250,0.15)',
      waveB: 'rgba(72,190,232,0.26)',
      waveLine: 'rgba(182,236,255,0.34)',
      ink: '#EDF9FE',
      muted: '#B8DFEE',
      badgeBg: 'rgba(148,224,250,0.16)',
      badgeInk: '#C4EEFC',
      border: 'rgba(116,208,242,0.30)',
    },
    pink: {
      start: '#311A27',
      mid: '#4C253B',
      end: '#883B64',
      waveA: 'rgba(255,192,222,0.14)',
      waveB: 'rgba(235,112,172,0.25)',
      waveLine: 'rgba(255,206,230,0.32)',
      ink: '#FFF0F7',
      muted: '#EFC2D8',
      badgeBg: 'rgba(255,184,218,0.16)',
      badgeInk: '#FFC2DF',
      border: 'rgba(240,146,192,0.30)',
    },
    mint: {
      start: '#112921',
      mid: '#184033',
      end: '#236C54',
      waveA: 'rgba(148,236,206,0.14)',
      waveB: 'rgba(66,196,152,0.24)',
      waveLine: 'rgba(176,242,218,0.32)',
      ink: '#ECFAF5',
      muted: '#B8E5D5',
      badgeBg: 'rgba(136,234,200,0.16)',
      badgeInk: '#B8F0DB',
      border: 'rgba(108,214,178,0.28)',
    },
  },
};

export type PaperTone = keyof typeof paperTones.light;

// ── Liquid Glass Footer Tokens (Apple Fitness inspired) ──────────────
export const glass = {
  light: {
    barBg: 'rgba(255,255,255,0.68)',
    barBorder: 'rgba(255,255,255,0.88)',
    barOuterBorder: 'rgba(20,24,38,0.10)',
    barShadow: 'rgba(18,28,58,0.14)',
    lensBg: 'rgba(255,255,255,0.52)',
    lensInnerTop: 'rgba(255,255,255,0.92)',
    lensInnerBottom: 'rgba(214,228,255,0.45)',
    lensShadow: 'rgba(24,48,118,0.22)',
    activeInk: '#1E43BD',
    idleInk: '#3A3D48',
    prismA: '#70E4FF',
    prismB: '#B08DFF',
    prismC: '#FF9E7D',
    prismD: '#FFF6B8',
    prismWhite: '#FFFFFF',
  },
  dark: {
    barBg: 'rgba(42,43,48,0.62)',
    barBorder: 'rgba(255,255,255,0.24)',
    barOuterBorder: 'rgba(0,0,0,0.42)',
    barShadow: 'rgba(0,0,0,0.52)',
    lensBg: 'rgba(255,255,255,0.12)',
    lensInnerTop: 'rgba(255,255,255,0.26)',
    lensInnerBottom: 'rgba(124,158,255,0.14)',
    lensShadow: 'rgba(0,0,0,0.55)',
    activeInk: '#BACBFF',
    idleInk: '#F0F1F5',
    prismA: '#6CE5FF',
    prismB: '#C39EFF',
    prismC: '#FFAA85',
    prismD: '#B8FFDC',
    prismWhite: '#FFFFFF',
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
