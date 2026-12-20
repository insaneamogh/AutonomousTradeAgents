/** @type {import('tailwindcss').Config} */
//
// Tailwind / NativeWind mirror of `packages/ui/src/tokens.ts`. The mobile app
// uses the `dark:` variant prefix to pick the right token under
// `useColorScheme()`. Both LIGHT and DARK tokens are flat-named here:
//
//   bg-bg-surface          → light surface  (#FFFFFF)
//   dark:bg-bg-surface-dark → dark surface  (#1C1C1E)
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
        'accent-text-dark': '#A4FF00',
        'on-accent-dark': '#000000',
        'accent-text': '#365D00',
        'on-accent': '#FFFFFF',
        // ── Surfaces ──────────────────────────────────────────────
        'bg-base':                 '#FAF9F5',
        'bg-base-dark':            '#000000',
        'bg-surface':              '#FFFFFF',
        'bg-surface-dark':         '#1C1C1E',
        'bg-surface-elevated':     '#FFFFFF',
        'bg-surface-elevated-dark':'#242426',
        'bg-surface-muted':        '#F4F4F3',
        'bg-surface-muted-dark':   '#2C2C2E',

        // ── Borders ───────────────────────────────────────────────
        'border-subtle':         '#E9E8E6',
        'border-subtle-dark':    '#343436',
        'border-strong':         '#D6D3D1',
        'border-strong-dark':    '#48484A',

        // ── Text ──────────────────────────────────────────────────
        'text-primary':          '#19191B',
        'text-primary-dark':     '#FFFFFF',
        'text-secondary':        '#51515B',
        'text-secondary-dark':   '#C6C6C8',
        'text-tertiary':         '#676773',
        'text-tertiary-dark':    '#8E8E93',

        // ── Accent ────────────────────────────────────────────────
        'volt': '#A4FF00',
        'volt-dark': '#A4FF00',
        'pulse-red': '#FA114F',
        'pulse-red-dark': '#FA114F',
        'on-volt': '#000000',
        'on-volt-dark': '#000000',
        'accent-primary':              '#487400',
        'accent-primary-dark':         '#A4FF00',
        'accent-primary-hover':        '#2F5100',
        'accent-primary-hover-dark':   '#BCFF52',

        // ── Bento (Design D) ──────────────────────────────────────
        // Editorial-bento skin: canvas behind everything, tiles for
        // every content block, one platinum/ink CTA per screen.
        'bg-canvas':             '#FAF9F5',
        'bg-canvas-dark':        '#000000',
        'bg-tile':               '#FFFFFF',
        'bg-tile-dark':          '#1C1C1E',
        'bg-tile-inset':         '#F4F4F3',
        'bg-tile-inset-dark':    '#2C2C2E',
        'cta':                   '#19191B',
        'cta-dark':              '#F5F5F5',
        'cta-label':             '#FFFFFF',
        'cta-label-dark':        '#111111',
        'mint':                  '#426900',
        'mint-dark':             '#92E82A',
        'mint-subtle':           '#E6F2CC',
        'mint-subtle-dark':      '#283609',
        'rose':                  '#C00036',
        'rose-dark':             '#FA114F',
        'rose-subtle':           '#FBE7E9',
        'rose-subtle-dark':      '#350914',
        'hairline':              '#E9E8E6',
        'hairline-dark':         '#343436',

        // ── Trading semantics ─────────────────────────────────────
        'gain':                  '#365D00',
        'gain-dark':             '#A4FF00',
        'gain-subtle':           '#F3F8E8',
        'gain-subtle-dark':      '#1A2404',
        'loss':                  '#C00036',
        'loss-dark':             '#FA114F',
        'loss-subtle':           '#FFE7ED',
        'loss-subtle-dark':      '#390514',
        'neutral':               '#57534E',
        'neutral-dark':          '#A1A1AA',
        'warning':               '#B45309',
        'warning-dark':          '#F59E0B',
        'warning-subtle':        '#FEF3C7',
        'warning-subtle-dark':   '#78350F',
        'danger':                '#991B1B',
        'danger-dark':           '#DC2626',
        'info':                  '#51515B',
        'info-dark':             '#C6C6C8',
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
        mono: ['Figtree'],
      },
    },
  },
  plugins: [],
};
