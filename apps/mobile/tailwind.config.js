/** @type {import('tailwindcss').Config} */
//
// Tailwind / NativeWind mirror of `packages/ui/src/tokens.ts`. The mobile app
// uses the `dark:` variant prefix to pick the right token under
// `useColorScheme()`. Both LIGHT and DARK tokens are flat-named here:
//
//   bg-bg-surface          → light surface  (#FFFFFF)
//   dark:bg-bg-surface-dark → dark surface  (#141416)
//
// When a token is added to packages/ui/src/tokens.ts, mirror BOTH the
// light and the dark entry here.
module.exports = {
  content: [
    './app/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
    '../../packages/ui/src/**/*.{ts,tsx}',
  ],
  presets: [require('nativewind/preset')],
  // 'class' lets the in-app theme control (Settings › Appearance) override the
  // OS scheme via NativeWind's colorScheme.set(). 'system' preference falls
  // back to the device appearance. See src/stores/themeStore.ts.
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'accent-text-dark': '#BACBFF',
        'on-accent-dark': '#151517',
        'accent-text': '#2443AB',
        'on-accent': '#FFFFFF',
        // ── Surfaces ──────────────────────────────────────────────
        'bg-base':                 '#FFFFFF',
        'bg-base-dark':            '#151517',
        'bg-surface':              '#FFFFFF',
        'bg-surface-dark':         '#222225',
        'bg-surface-elevated':     '#FFFFFF',
        'bg-surface-elevated-dark':'#1C1C1F',
        'bg-surface-muted':        '#F6F6F8',
        'bg-surface-muted-dark':   '#2A2A2E',

        // ── Borders ───────────────────────────────────────────────
        'border-subtle':         '#E9E8E6',
        'border-subtle-dark':    '#36363B',
        'border-strong':         '#D6D3D1',
        'border-strong-dark':    '#3F3F46',

        // ── Text ──────────────────────────────────────────────────
        'text-primary':          '#19191B',
        'text-primary-dark':     '#F4F1ED',
        'text-secondary':        '#51515B',
        'text-secondary-dark':   '#C6C5CF',
        'text-tertiary':         '#676773',
        'text-tertiary-dark':    '#ACABB7',

        // ── Accent ────────────────────────────────────────────────
        'accent-primary':              '#294BBD',
        'accent-primary-dark':         '#ABBFFF',
        'accent-primary-hover':        '#1E3A8A',
        'accent-primary-hover-dark':   '#2563EB',

        // ── Bento (Design D) ──────────────────────────────────────
        // Editorial-bento skin: canvas behind everything, tiles for
        // every content block, one platinum/ink CTA per screen.
        'bg-canvas':             '#FFFFFF',
        'bg-canvas-dark':        '#151517',
        'bg-tile':               '#FFFFFF',
        'bg-tile-dark':          '#222225',
        'bg-tile-inset':         '#F6F6F8',
        'bg-tile-inset-dark':    '#2A2A2E',
        'cta':                   '#172E65',
        'cta-dark':              '#BDCDFF',
        'cta-label':             '#FFFFFF',
        'cta-label-dark':        '#15264F',
        'mint':                  '#087659',
        'mint-dark':             '#7CD6B5',
        'mint-subtle':           '#DFF5EB',
        'mint-subtle-dark':      '#0E2A1D',
        'rose':                  '#B44428',
        'rose-dark':             '#FFA68A',
        'rose-subtle':           '#FBE7E9',
        'rose-subtle-dark':      '#2A1416',
        'hairline':              '#E9E8E6',
        'hairline-dark':         '#36363B',

        // ── Trading semantics ─────────────────────────────────────
        'gain':                  '#15803D',
        'gain-dark':             '#22C55E',
        'gain-subtle':           '#DCFCE7',
        'gain-subtle-dark':      '#14532D',
        'loss':                  '#B91C1C',
        'loss-dark':             '#EF4444',
        'loss-subtle':           '#FEE2E2',
        'loss-subtle-dark':      '#7F1D1D',
        'neutral':               '#57534E',
        'neutral-dark':          '#A1A1AA',
        'warning':               '#B45309',
        'warning-dark':          '#F59E0B',
        'warning-subtle':        '#FEF3C7',
        'warning-subtle-dark':   '#78350F',
        'danger':                '#991B1B',
        'danger-dark':           '#DC2626',
        'info':                  '#1E40AF',
        'info-dark':             '#60A5FA',

        // ── Platinum Glass (DESKTOP ONLY) ─────────────────────────
        // Mirror of `src/desktop/theme.ts`, which is where the desktop
        // tree actually consumes them (as `--pg-*` CSS custom
        // properties — plain CSS is required for backdrop-filter, grid
        // and focus-visible, none of which NativeWind can express).
        // Registered here so the config stays the one token registry:
        // NOTHING in either tree may hard-code one of these hexes.
        // `-pgd-` = Platinum Glass dark, `-pgl-` = Refined Daylight.
        'pgd-surface':           '#131314',
        'pgd-surface-lowest':    '#0E0E0F',
        'pgd-surface-low':       '#1C1B1C',
        'pgd-surface-high':      '#2A2A2B',
        'pgd-on-surface':        '#E5E2E3',
        'pgd-outline':           '#909094',
        'pgd-primary':           '#F1F0F4',
        'pgd-bull':              '#00E383',
        'pgd-bear':              '#FFB2B8',
        'pgd-error':             '#FFB4AB',
        'pgl-surface':           '#E8EDF5',
        'pgl-surface-lowest':    '#FFFFFF',
        'pgl-on-surface':        '#191C1E',
        'pgl-outline':           '#73787B',
        'pgl-primary':           '#50616B',
        'pgl-bull':              '#006E2D',
        'pgl-bear':              '#BF0715',
        'pgl-error':             '#BA1A1A',
        // Mode-locked 5-band score palette (STITCH §2.5) — identical
        // hex in light and dark by design.
        'band-very-bullish':     '#00E383',
        'band-bullish':          '#006E2D',
        'band-neutral':          '#A1A1AA',
        'band-cautious':         '#FFB2B8',
        'band-bearish':          '#BF0715',
      },
      borderRadius: {
        sm: '6px',
        md: '10px',
        lg: '14px',
        xl: '20px',
      },
      fontFamily: {
        sans: ['Figtree'],
        serif: ['Newsreader'],
        mono: ['Onest'],
      },
    },
  },
  plugins: [],
};
