/** Daybook web tokens. Shared native widgets use the same paper and ink palette. */
/** Ordered, mode-locked score bands (§2.5). Same hex in light and dark. */
export const SCORE_BANDS = [
  { min: 85, name: 'Very Bullish', hex: '#00e383' },
  { min: 55, name: 'Bullish', hex: '#006e2d' },
  { min: 30, name: 'Neutral', hex: '#a1a1aa' },
  { min: 15, name: 'Cautious', hex: '#ffb2b8' },
  { min: 0, name: 'Bearish', hex: '#bf0715' },
] as const;

/** Score (0–100) → its band hex. The single source for every bar/ring/pill. */
export function scoreHex(score: number): string {
  const clamped = Math.max(0, Math.min(100, score));
  for (const band of SCORE_BANDS) {
    if (clamped >= band.min) return band.hex;
  }
  return SCORE_BANDS[SCORE_BANDS.length - 1].hex;
}

/** Score (0–100) → its band name, for the pill label + aria text. */
export function scoreBand(score: number): string {
  const clamped = Math.max(0, Math.min(100, score));
  for (const band of SCORE_BANDS) {
    if (clamped >= band.min) return band.name;
  }
  return 'Bearish';
}

export type Regime = 'bull' | 'bear' | 'neutral';

export const DAYBOOK_CSS = `
[data-pg-theme] {
  color-scheme: light;
  --pg-surface: #fff;
  --pg-surface-lowest: #fff;
  --pg-surface-low: #fafafa;
  --pg-surface-container: #f4f4f6;
  --pg-surface-high: #ededf0;
  --pg-surface-highest: #dedee2;
  --pg-on-surface: #19191b;
  --pg-on-surface-variant: #54545d;
  --pg-outline: #676770;
  --pg-outline-variant: #d2d1d6;
  --pg-primary: #2544c8;
  --pg-primary-container: #e7ebff;
  --pg-primary-fixed-dim: #bac6fb;
  --pg-bull: #209e83;
  --pg-bull-text: #116c55;
  --pg-bull-wash: #e6f6f1;
  --pg-bear: #e36952;
  --pg-bear-text: #b33228;
  --pg-bear-wash: #fff0e9;
  --pg-warn: #9a5007;
  --pg-warn-wash: #fff1db;
  --pg-error: #b83325;
  --pg-error-container: #ffdad6;
  --pg-card-bg: #fff;
  --pg-card-border: #e9e8e6;
  --pg-card-shadow: 0 2px 5px #1c182003;
  --pg-inset-bg: #f7f7f8;
  --pg-header-bg: #ffffffef;
  --pg-sidebar-bg: #fafafa;
  --pg-cta-bg: #19191b;
  --pg-cta-fg: #fff;
  --pg-track: #66657713;
  --pg-hover: #5b5f7910;
  --pg-xs: 4px;
  --pg-sm: 8px;
  --pg-md: 16px;
  --pg-gutter: 22px;
  --pg-lg: 26px;
  --pg-xl: 40px;
  --pg-r-sm: 6px;
  --pg-r-lg: 12px;
  --pg-r-xl: 19px;
  --pg-r-2xl: 24px;
  --pg-r-3xl: 26px;
  --pg-accent: var(--pg-primary);
  --pg-font-serif: Newsreader, Georgia, serif;
  --pg-font-sans: Figtree, system-ui, sans-serif;
  --pg-font-num: Onest, Figtree, system-ui, sans-serif;
  --db-serif: Newsreader, Georgia, serif;
  --pg-header-h: 80px;
  --pg-sidebar-w: 213px;
  --db-margin: clamp(24px,4vw,68px);
  --db-art: #dfeaff;
  --db-art-ink: #102b62;
}
[data-pg-theme='dark'] {
  color-scheme: dark;
  --pg-surface: #151517;
  --pg-surface-lowest: #121214;
  --pg-surface-low: #202023;
  --pg-surface-container: #28282c;
  --pg-surface-high: #303034;
  --pg-surface-highest: #3a3a40;
  --pg-on-surface: #f4f1ed;
  --pg-on-surface-variant: #cdccd2;
  --pg-outline: #b0afb6;
  --pg-outline-variant: #49494f;
  --pg-primary: #a2b7ff;
  --pg-primary-container: #2c3351;
  --pg-primary-fixed-dim: #646fa5;
  --pg-bull: #48bca0;
  --pg-bull-text: #7cdbc2;
  --pg-bull-wash: #223932;
  --pg-bear: #f58368;
  --pg-bear-text: #ffa790;
  --pg-bear-wash: #412d2c;
  --pg-warn: #f6c269;
  --pg-warn-wash: #433320;
  --pg-error: #ffb4ab;
  --pg-error-container: #93000a;
  --pg-card-bg: #202023;
  --pg-card-border: #323237;
  --pg-card-shadow: none;
  --pg-inset-bg: #29292e;
  --pg-header-bg: #151517ef;
  --pg-sidebar-bg: #19191c;
  --pg-cta-bg: #f4f1ed;
  --pg-cta-fg: #151517;
  --pg-track: #ffffff10;
  --pg-hover: #ffffff0d;
  --db-art: #242b46;
  --db-art-ink: #eef0ff;
}
.pg-root {
  position: fixed;
  inset: 0;
  overflow: hidden;
  isolation: isolate;
  background-color: var(--pg-surface);
  color: var(--pg-on-surface);
  font-family: var(--pg-font-sans);
  font-size: 16px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}
/* ── App shell (§7.1) ─────────────────────────────────────────────── */
.pg-header {
  position: sticky;
  top: 0;
  z-index: 30;
  height: var(--pg-header-h);
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--pg-md);
  margin: 0 auto; width: calc(100% - var(--db-margin) * 2); max-width: 1240px;
  background-color: var(--pg-header-bg);
  backdrop-filter: blur(24px) saturate(180%);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  border-bottom: 1px solid var(--pg-card-border);
}
.pg-body { display: flex; flex: 1; min-height: 0; position: relative; z-index: 1; }
.pg-sidebar {
  width: var(--pg-sidebar-w);
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--pg-xs);
  padding: var(--pg-gutter) var(--pg-md);
  overflow-y: auto;
  background-color: var(--pg-sidebar-bg);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  border-right: 1px solid var(--pg-card-border);
}
.pg-main { flex: 1; min-width: 0; overflow-y: auto; }
.pg-main-inner {
  max-width: calc(1240px + 2 * var(--db-margin));
  margin: 0 auto;
  padding: 30px var(--db-margin) 80px;
  display: flex;
  flex-direction: column;
  gap: var(--pg-gutter);
}

/* ── Bento grid (§7.2) ────────────────────────────────────────────── */
.pg-grid {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: var(--pg-gutter);
  align-items: stretch;
}
.pg-cell { display: flex; min-width: 0; }
/* The cell itself already opts out of min-width:auto so a grid track can
   shrink. Its CHILD does not: .pg-cell is a flex container, and a flex item
   defaults to min-width:auto, meaning it refuses to shrink below its own
   content width. A wide child (the broker table on Settings) therefore grew
   past the cell and painted over the card in the next grid column. Both
   levels have to opt out for the track to actually clamp.
   NOTE: this whole stylesheet is a TS template literal — no backticks. */
.pg-cell > * { min-width: 0; }
.pg-cell[data-span='3'] { grid-column: span 3 / span 3; }
.pg-cell[data-span='4'] { grid-column: span 4 / span 4; }
.pg-cell[data-span='5'] { grid-column: span 5 / span 5; }
.pg-cell[data-span='6'] { grid-column: span 6 / span 6; }
.pg-cell[data-span='7'] { grid-column: span 7 / span 7; }
.pg-cell[data-span='8'] { grid-column: span 8 / span 8; }
.pg-cell[data-span='12'] { grid-column: span 12 / span 12; }

/* Laptop reflow (§11): the bento halves before it ever squeezes. */
@media (max-width: 1279px) {
  .pg-cell[data-span='3'],
  .pg-cell[data-span='4'] { grid-column: span 6 / span 6; }
  .pg-cell[data-span='5'],
  .pg-cell[data-span='7'],
  .pg-cell[data-span='8'] { grid-column: span 12 / span 12; }
  .pg-root { --pg-sidebar-w: 196px; --pg-gutter: 18px; }
}

/* ── Daybook card (§5.1 / §6.1) ─────────────────────────────────────── */
.pg-card {
  position: relative;
  border-radius: var(--pg-r-xl);
  background-color: var(--pg-card-bg);

  border: 1px solid var(--pg-card-border);
  box-shadow: var(--pg-card-shadow);

  padding: var(--pg-gutter);
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.pg-card--dense { padding: 14px var(--pg-md); gap: 10px; }
.pg-card--flush { padding: 0; }
.pg-card--hero { border-radius: var(--pg-r-2xl); padding: var(--pg-lg); }
.pg-inset {
  border-radius: var(--pg-r-lg);
  background-color: var(--pg-inset-bg);
  border: 1px solid var(--pg-card-border);
  padding: 12px 14px;
  min-width: 0;
}

/* ── Typography (§3) ──────────────────────────────────────────────── */
.pg-root h1, .pg-root h2, .pg-root h3, .pg-root p { margin: 0; }
.label-caps {
  font-size: 13px;
  line-height: 1.4;
  font-weight: 600;
  font-family: var(--pg-font-sans);
  color: var(--pg-outline);
}
.pg-h1,.pg-h2,.pg-h3 { font-family: var(--db-serif); text-wrap: balance; }
.pg-h1 { font-size: clamp(42px,4.2vw,62px); line-height: 1.1; letter-spacing: -.044em; font-weight: 500; }
.pg-h2 { font-size: 32px; line-height: 1.2; letter-spacing: -0.01em; font-weight: 500; }
.pg-h3 { font-size: clamp(23px,2.1vw,30px); line-height: 1.16; font-weight: 500; letter-spacing: -.03em; }
.pg-body-lg { font-size: 18px; line-height: 1.6; }
.pg-body-md { font-size: 16px; line-height: 1.6; }
.pg-body-sm { font-size: 14px; line-height: 1.55; color: var(--pg-on-surface-variant); }
.pg-caption { font-size: 13px; line-height: 1.5; color: var(--pg-outline); }
.pg-num { font-family: var(--pg-font-num); font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.pg-num-hero { font-family: var(--pg-font-num); font-variant-numeric: tabular-nums; font-size: 60px; line-height: 1; font-weight: 500; letter-spacing: -0.03em; }
.pg-muted { color: var(--pg-on-surface-variant); }
.pg-dim { color: var(--pg-outline); }
.pg-bull { color: var(--pg-bull-text); }
.pg-bear { color: var(--pg-bear-text); }
.pg-truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ── Pills (§6.4) ─────────────────────────────────────────────────── */
.pg-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: 9999px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
  font-family: var(--pg-font-num);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  background-color: var(--pg-track);
  color: var(--pg-on-surface-variant);
  border: 1px solid transparent;
}
.pg-pill--bull { background-color: var(--pg-bull-wash); color: var(--pg-bull-text); }
.pg-pill--bear { background-color: var(--pg-bear-wash); color: var(--pg-bear-text); }
.pg-pill--warn { background-color: var(--pg-warn-wash); color: var(--pg-warn); }
.pg-pill--glow { border-color: var(--pg-bull); }

/* A '.pg-pill' that is also a real <button> — same shape/type as a
   read-only pill, but interactive (used by the auto-approve mode
   control). Kept separate from '.pg-pill' itself so every existing
   non-interactive pill stays exactly as it was. */
.pg-pill-btn {
  min-height: 44px;
  border: 1px solid transparent;
  cursor: pointer;
  transition: opacity 150ms ease, transform 120ms ease;
}
.pg-pill-btn:hover:not(:disabled) { opacity: 0.85; }
.pg-pill-btn:active:not(:disabled) { transform: scale(0.97); }
.pg-pill-btn:disabled { opacity: 0.5; cursor: not-allowed; }

/* ── Buttons (§9) ─────────────────────────────────────────────────── */
.pg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 20px;
  border-radius: 9999px;
  border: 1px solid transparent;
  font-family: var(--pg-font-sans);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 150ms ease, background-color 150ms ease, border-color 150ms ease, transform 120ms ease;
  background: transparent;
  color: var(--pg-on-surface);
}
.pg-btn:active { transform: scale(0.98); }
.pg-btn:disabled { opacity: 0.4; cursor: not-allowed; }
/* Platinum / ink. NEVER green — green is reserved for fills + positive P&L. */
.pg-btn-primary { background: var(--pg-cta-bg); color: var(--pg-cta-fg); }
.pg-btn-primary:hover:not(:disabled) { opacity: 0.9; }
.pg-btn-secondary { border-color: var(--pg-outline-variant); color: var(--pg-on-surface); }
.pg-btn-secondary:hover:not(:disabled) { background-color: var(--pg-hover); }
.pg-btn-ghost { color: var(--pg-on-surface-variant); padding: 0 12px; }
.pg-btn-ghost:hover:not(:disabled) { background-color: var(--pg-hover); }
.pg-btn-sm { min-height: 34px; font-size: 13px; padding: 0 14px; }
.pg-icon-btn {
  width: 36px; height: 36px; min-height: 36px; padding: 0;
  border-radius: 9999px; display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 1px solid var(--pg-card-border); cursor: pointer;
  color: var(--pg-on-surface-variant); transition: background-color 150ms ease;
}
.pg-icon-btn:hover { background-color: var(--pg-hover); }

/* ── Sidebar nav (§9) ─────────────────────────────────────────────── */
.pg-sidebar-link {
  display: flex; align-items: center; gap: 12px;
  min-height: 44px; padding: 0 14px;
  border-radius: 13px; border: 1px solid transparent;
  background: transparent; cursor: pointer; width: 100%;
  font-family: var(--pg-font-sans); font-size: 14px; font-weight: 500;
  color: var(--pg-on-surface-variant); text-align: left;
  transition: background-color 200ms ease, color 200ms ease;
}
.pg-sidebar-link:hover { background-color: var(--pg-hover); color: var(--pg-on-surface); }
.pg-sidebar-link[aria-current='page'] {
  background-color: var(--pg-primary-container);
  color: var(--pg-primary);
  font-weight: 600;
}
.pg-sidebar-badge {
  margin-left: auto; font-family: var(--pg-font-num); font-size: 11px; font-weight: 700;
  min-width: 20px; height: 20px; padding: 0 6px; border-radius: 9999px;
  display: inline-flex; align-items: center; justify-content: center;
  background-color: var(--pg-bull-wash); color: var(--pg-bull-text);
}

/* ── Tables ───────────────────────────────────────────────────────── */
/* Empty state — a settled "nothing here", distinct from a shimmer.
   Shimmering at an empty result reads as a hung request. */
.pg-empty { padding: 28px 8px 24px; text-align: center; }
.pg-empty-title {
  font-size: 16px; font-weight: 500; letter-spacing: -0.01em;
  color: var(--pg-on-surface); margin: 0 0 6px;
}
.pg-empty-body {
  font-size: 13px; line-height: 1.6; color: var(--pg-outline);
  margin: 0 auto; max-width: 46ch;
}
/* Ticker typeahead — floats over the card, so it needs its own
   surface rather than inheriting the transparent glass fill. */
.pg-typeahead {
  position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 40;
  margin: 0; padding: 4px; list-style: none;
  max-height: 268px; overflow-y: auto;
  background: var(--pg-surface-low);
  border: 1px solid var(--pg-card-border);
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
}
.pg-typeahead-row {
  display: flex; align-items: baseline; gap: 10px;
  width: 100%; padding: 9px 10px;
  background: transparent; border: 0; border-radius: 8px;
  text-align: left; cursor: pointer; color: inherit;
}
.pg-typeahead-row.is-active { background: var(--pg-surface-high); }
.pg-typeahead-row:focus-visible { outline: 2px solid var(--pg-primary); outline-offset: -2px; }
.pg-typeahead-sym {
  font-family: var(--pg-font-num);
  font-size: 13px; font-weight: 600; letter-spacing: 0.02em;
  color: var(--pg-on-surface); flex: 0 0 auto; min-width: 52px;
}
.pg-typeahead-name {
  font-size: 12px; color: var(--pg-outline);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.pg-table { width: 100%; border-collapse: collapse; }
.pg-table th {
  text-align: left; padding: 0 10px 10px;
  font-size: 13px; font-weight: 500;
  font-family: var(--pg-font-num); color: var(--pg-outline);
  border-bottom: 1px solid var(--pg-card-border);
}
.pg-table td { padding: 12px 10px; border-bottom: 1px solid var(--pg-card-border); font-size: 14px; vertical-align: middle; }
.pg-table tr:last-child td { border-bottom: none; }
.pg-row-btn { cursor: pointer; transition: background-color 150ms ease; }
.pg-row-btn:hover td { background-color: var(--pg-hover); }
.pg-num-right { text-align: right; font-family: var(--pg-font-num); font-variant-numeric: tabular-nums; }

/* ── Bars ─────────────────────────────────────────────────────────── */
.pg-bar { height: 6px; border-radius: 9999px; background-color: var(--pg-track); overflow: hidden; }
.pg-money { display: inline-flex; align-items: baseline; }
.pg-money > s { text-decoration: none; font-size: 0.5em; color: var(--pg-outline); margin-left: 1px; }
.pg-range { position: relative; height: 4px; border-radius: 2px; background-color: var(--pg-track); margin: 8px 0 6px; }
.pg-range > u { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 2px; background-color: var(--pg-on-surface); opacity: 0.7; text-decoration: none; }
.pg-range > i { position: absolute; top: -5px; width: 14px; height: 14px; margin-left: -7px; border-radius: 9999px; background-color: var(--pg-on-surface); box-shadow: 0 0 0 3px var(--pg-surface); }
.pg-range-labels { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; line-height: 16px; color: var(--pg-outline); }
.pg-serif { font-family: var(--pg-font-serif); }
.pg-bar > i { background-color: var(--pg-primary); display: block; height: 100%; border-radius: 9999px; transition: width 700ms ease; }

.db-paper-switch {
  display: inline-flex; align-items: center; width: 34px; height: 19px;
  padding: 2px; border-radius: 999px; background: var(--pg-outline);
}
.db-paper-switch[data-on="true"] { background: var(--pg-primary); }
.db-paper-switch i {
  flex: none; width: 15px; height: 15px; border-radius: 50%;
  background: white; transition: transform 180ms ease-out;
}
.db-paper-switch[data-on="true"] i { transform: translateX(15px); }

/* ── Skeleton shimmer (§8.1) ──────────────────────────────────────── */
@keyframes pg-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
.pg-skel {
  border-radius: var(--pg-r-lg);
  background-image: linear-gradient(90deg, var(--pg-surface-high) 0%, var(--pg-surface-highest) 50%, var(--pg-surface-high) 100%);
  background-size: 200% 100%;
  animation: pg-shimmer 2s infinite linear;
}
@keyframes pg-ping { 75%, 100% { transform: scale(1.6); opacity: 0; } }
.pg-ping { animation: pg-ping 2s cubic-bezier(0, 0, 0.2, 1) infinite; }
@keyframes pg-fade-up { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
.pg-fade-up { animation: pg-fade-up 350ms ease-out both; }
@keyframes pg-pulse-dot { 0%, 100% { opacity: 1; } 50% { opacity: 0.25; } }
.pg-live-dot { width: 8px; height: 8px; border-radius: 9999px; background-color: var(--pg-bull); animation: pg-pulse-dot 1.4s ease-in-out infinite; flex: none; }
@keyframes pg-spin { to { transform: rotate(360deg); } }
.pg-spin { animation: pg-spin 900ms linear infinite; }

@media (prefers-reduced-motion: reduce) {
  .pg-skel, .pg-ping, .pg-fade-up, .pg-live-dot, .pg-spin, .pg-dots i, .pg-sheet { animation: none !important; }
  .pg-tile--tap, .pg-seg-btn, .pg-bottom-tab { transition: none; }
  .pg-root *, .pg-root *::before, .pg-root *::after { transition: none !important; animation: none !important; }
}

/* ── Focus rings (§12) ────────────────────────────────────────────── */
.pg-root :focus-visible {
  outline: 2px solid var(--pg-primary);
  outline-offset: 2px;
  border-radius: var(--pg-r-lg);
}

/* ── Inputs (§9) ──────────────────────────────────────────────────── */
.pg-input {
  min-height: 40px; padding: 0 16px; border-radius: 9999px;
  background-color: var(--pg-inset-bg); border: 1px solid var(--pg-card-border);
  color: var(--pg-on-surface); font-family: var(--pg-font-sans); font-size: 14px;
  backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
}
.pg-input::placeholder { color: var(--pg-outline); }

/* ── Home tiles ───────────────────────────────────────────────────── */
.pg-tiles {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: var(--pg-gutter);
  align-items: stretch;
}
.pg-tile { gap: 10px; justify-content: flex-start; padding: 20px; }
.pg-tile[data-span='1'] { grid-column: span 2 / span 2; }
.pg-tile[data-span='2'] { grid-column: span 3 / span 3; }
.pg-tile--tap { cursor: pointer; transition: transform 120ms ease, border-color 150ms ease; }
.pg-tile--tap:hover { border-color: var(--pg-outline-variant); }
.pg-tile--tap:active { transform: scale(0.985); }
.pg-tile-num {
  font-size: 44px; line-height: 1; font-weight: 500; letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
}
.pg-tile-word {
  font-family: var(--pg-font-num); font-size: 48px; line-height: 1;
  font-weight: 500; letter-spacing: -0.02em;
}
/* Dot grid: one dot per count. */
.pg-dots { display: flex; flex-wrap: wrap; gap: 6px; align-content: flex-start; min-height: 20px; }
.pg-dots i, .pg-legend i {
  display: inline-block; width: 10px; height: 10px; border-radius: 9999px;
  background-color: var(--pg-track); flex: none;
}
.pg-dots--sm i { width: 12px; height: 12px; }
.pg-dots i[data-kind='avoided'], .pg-legend i[data-kind='avoided'], .pg-dots i[data-kind='ok'] { background-color: var(--pg-bull); }
.pg-dots i[data-kind='blocked'], .pg-legend i[data-kind='blocked'], .pg-dots i[data-kind='warn'] { background-color: var(--pg-warn); }
.pg-dots i[data-kind='flat'], .pg-legend i[data-kind='flat'] { background-color: var(--pg-primary-fixed-dim); }
.pg-dots i[data-kind='fail'] { background-color: var(--pg-bear-text); }
.pg-dots i[data-kind='pending'], .pg-legend i[data-kind='pending'] { background-color: var(--pg-outline-variant); }
@keyframes pg-dot-in { from { opacity: 0; transform: scale(0.4); } to { opacity: 1; transform: none; } }
.pg-dots i { animation: pg-dot-in 260ms ease-out both; animation-delay: calc(var(--i, 0) * 8ms); }
.pg-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--pg-outline); }
.pg-legend span { display: inline-flex; align-items: center; gap: 6px; }
.pg-ledger-totals { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.pg-ledger-totals > div { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.pg-ledger-totals .pg-tile-num { font-size: 28px; }
/* Segmented switch. */
.pg-seg {
  display: inline-flex; align-self: flex-start; padding: 3px; gap: 2px;
  border-radius: 9999px; background-color: var(--pg-track);
}
.pg-seg-btn {
  min-height: 44px; min-width: 64px; padding: 0 16px; border-radius: 9999px; border: 0;
  background: transparent; color: var(--pg-on-surface-variant); cursor: pointer;
  font-family: var(--pg-font-sans); font-size: 13px; font-weight: 600;
  transition: background-color 180ms ease, color 180ms ease;
}
.pg-seg-btn[aria-pressed='true'] { background-color: var(--pg-card-bg); color: var(--pg-on-surface); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18); }
/* Autonomy checklist. */
.pg-checklist { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px; cursor: default; }
.pg-checklist li { display: flex; flex-direction: column; gap: 2px; padding-top: 10px; border-top: 1px solid var(--pg-card-border); }
.pg-checklist li[data-ok='false'] .pg-checklist-label { color: var(--pg-bear-text); }
.pg-checklist-label { font-size: 14px; font-weight: 600; }
.pg-checklist-fix { font-size: 13px; color: var(--pg-on-surface); background-color: var(--pg-inset-bg); border-radius: var(--pg-r-lg); padding: 8px 10px; margin-top: 4px; }

/* ── Phone shell: bottom tab bar, compact header, sheet ────────────── */
.pg-compact-title { font-size: 18px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.2; min-width: 0; }
.pg-bottom-nav, .pg-sheet-wrap { display: none; }

@media (max-width: 940px) {
  .pg-root { --pg-lg: 17px; --pg-header-h: 64px; --pg-nav-h: 60px; --pg-gutter: 14px; }
  .pg-header {
    height: auto; width: 100%; min-height: var(--pg-header-h); backdrop-filter: none; -webkit-backdrop-filter: none;
    padding: env(safe-area-inset-top) max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left));
    gap: 10px;
  }
  .pg-main { overflow-x: hidden; -webkit-overflow-scrolling: touch; }
  .pg-main-inner {
    padding: 16px max(16px, env(safe-area-inset-right)) calc(var(--pg-nav-h) + env(safe-area-inset-bottom) + 24px) max(16px, env(safe-area-inset-left));
    max-width: 100%;
  }
  .pg-sidebar { display: none; }

  .pg-bottom-nav {
    display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: 40;
    padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    background-color: var(--pg-sidebar-bg);
    backdrop-filter: blur(24px) saturate(180%); -webkit-backdrop-filter: blur(24px) saturate(180%);
    border-top: 1px solid var(--pg-card-border);
  }
  .pg-bottom-tab {
    flex: 1; min-width: 0; min-height: var(--pg-nav-h); padding: 6px 2px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
    background: transparent; border: 0; cursor: pointer; color: var(--pg-outline);
    font-family: var(--pg-font-sans); font-size: 11px; font-weight: 600;
    transition: color 150ms ease;
  }
  .pg-bottom-tab[aria-current='page'] { color: var(--pg-primary); }
  .pg-bottom-tab:active { transform: scale(0.95); }
  .pg-bottom-tab-icon { position: relative; display: inline-flex; }
  .pg-bottom-tab-badge {
    position: absolute; top: -6px; right: -12px; min-width: 16px; height: 16px; padding: 0 4px;
    border-radius: 9999px; font-family: var(--pg-font-num); font-size: 10px; font-weight: 700;
    display: inline-flex; align-items: center; justify-content: center;
    background-color: var(--pg-bull-text); color: var(--pg-surface);
  }

  .pg-sheet-wrap { display: block; position: fixed; inset: 0; z-index: 60; }
  .pg-sheet-backdrop { position: absolute; inset: 0; width: 100%; border: 0; background: rgba(0, 0, 0, 0.45); cursor: default; }
  .pg-sheet { max-height: 92dvh; overflow: auto;
    position: absolute; left: 0; right: 0; bottom: 0;
    display: flex; flex-direction: column; gap: 4px;
    padding: 20px 16px calc(env(safe-area-inset-bottom) + 16px);
    background-color: var(--pg-surface-low);
    border-top: 1px solid var(--pg-card-border); border-radius: var(--pg-r-3xl) var(--pg-r-3xl) 0 0;
    animation: pg-sheet-up 220ms ease-out both;
  }
  @keyframes pg-sheet-up { from { transform: translateY(24px); opacity: 0; } to { transform: none; opacity: 1; } }

  /* One column. */
  .pg-grid { grid-template-columns: minmax(0, 1fr); }
  .pg-cell[data-span] { grid-column: 1 / -1; }
  .pg-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .pg-tile[data-span='1'] { grid-column: span 1 / span 1; }
  .pg-tile[data-span='2'] { grid-column: 1 / -1; }
  /* Two tiles per row at phone width: a six-figure equity must not wrap
     mid-number, so the numeral scales with the viewport and stays on one line. */
  .pg-tile-num { font-size: clamp(22px, 7vw, 36px); white-space: nowrap; }
  .pg-tile-word { font-size: 44px; }
  /* Screens lay out small inline grids (3/4/5 stat columns): reflow them. */
  .pg-root [style*='grid-template-columns'] { grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)) !important; }
  .pg-ledger-totals { grid-template-columns: 1fr 1fr !important; }
  .pg-num-hero { font-size: 44px; }
  .pg-h1 { font-size: clamp(34px,9.7vw,46px); }
  .pg-h2 { font-size: 26px; }

  /* Tables scroll inside their card rather than the page. */
  .pg-card:has(> .pg-table), .pg-card > .pg-table { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .pg-table { display: block; overflow-x: auto; max-width: 100%; -webkit-overflow-scrolling: touch; }
  .pg-table th, .pg-table td { white-space: nowrap; }

  /* 44px touch targets. */
  .pg-icon-btn { width: 44px; height: 44px; min-height: 44px; }
  .pg-btn-sm, .pg-input, .pg-sidebar-link, .pg-pill-btn { min-height: 44px; }
  .pg-row-btn td { padding-top: 14px; padding-bottom: 14px; }
  .pg-input { font-size: 16px; } /* iOS zooms the page on focus below 16px */
}

/* ── Scrollbars ───────────────────────────────────────────────────── */
/* '.pg-scroll' is the same thin/rounded treatment, opted into by any
   OTHER internally-scrolling panel (e.g. the council Stream log) that
   isn't '.pg-main'/'.pg-sidebar' — without it such a panel falls back to
   the browser's default scrollbar, which reads as off-system next to
   this glass design. */
.pg-main::-webkit-scrollbar, .pg-sidebar::-webkit-scrollbar, .pg-scroll::-webkit-scrollbar { width: 10px; }
.pg-main::-webkit-scrollbar-thumb, .pg-sidebar::-webkit-scrollbar-thumb, .pg-scroll::-webkit-scrollbar-thumb {
  background-color: var(--pg-outline-variant); border-radius: 9999px;
  border: 3px solid transparent; background-clip: content-box;
}
.pg-main::-webkit-scrollbar-track, .pg-sidebar::-webkit-scrollbar-track, .pg-scroll::-webkit-scrollbar-track { background: transparent; }

.pg-root, .pg-root * { box-sizing: border-box; }
.pg-root input { min-width: 0; }
.pg-root .pg-input { border-radius: 12px; min-height: 44px; }
.db-brand { display: inline-flex; align-items: center; gap: 10px; font: 600 30px/1 var(--db-serif); letter-spacing: -.045em; }
.db-brand svg { color: var(--pg-primary); stroke-width: 2.1; }
.pg-sidebar .db-brand { margin: 6px 9px 24px; }
.pg-sidebar-link[data-section='settings'] { margin-top: 23px; }
.pg-sidebar-link svg { transition: transform .23s cubic-bezier(.2,.9,.3,1.4); }
.pg-sidebar-link:hover svg { transform: translateX(2px); }
.db-user { display: flex; align-items: center; gap: 9px; padding: 18px 0 6px; border-top: 1px solid var(--pg-card-border); font-size: 14px; }
.db-user > span { display: grid; place-items: center; flex: none; width: 36px; height: 36px; background: linear-gradient(160deg,#ffe08e,#ff9553); color: #38220e; border-radius: 100%; font-weight: 600; }
.pg-icon-btn { background: var(--pg-inset-bg); border: none; height: 44px; width: 44px; flex: none; }
.pg-header { gap: 10px; }
.pg-header--compact .db-brand { font-size: 23px; gap: 6px; }
.pg-header--compact .db-brand svg { width: 22px; }
.pg-header .pg-pill:not(.pg-pill--bear,.pg-pill--bull) { background: var(--pg-primary-container); color: var(--pg-primary); }
.pg-input:focus { border-color: var(--pg-primary); }
.pg-table .pg-num-right { text-align: right; }
.pg-bar i { transform-origin: left; animation: db-fill .58s cubic-bezier(.18,.8,.21,1) both; }
@keyframes db-fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
.db-journal { display: grid; grid-template-columns: minmax(0,1.17fr) minmax(0,1fr); gap: clamp(24px,4.2vw,60px); margin-top: 5px; }
.db-column { min-width: 0; display: flex; flex-direction: column; gap: 26px; }
.db-column > * + * { padding-top: 10px; }
.db-column + .db-column > * + * { border-top: 1px solid var(--pg-card-border); padding-top: 25px; }
.db-link { font: 600 14px/1.4 var(--pg-font-sans); color: var(--pg-primary); background: none; border: 0; cursor: pointer; padding: 6px 0; }
.db-link:hover { text-decoration: underline; text-underline-offset: 4px; }
.db-entry { display: flex; align-items: center; width: 100%; gap: 12px; border: none; border-bottom: 1px solid var(--pg-card-border); background: transparent; text-align: left; color: inherit; padding: 14px 0; font: 500 15px/1.4 var(--pg-font-sans); transition: background .16s ease; }
button.db-entry { cursor: pointer; }
button.db-entry.db-decision {
  border-radius: 14px; border-bottom: none; padding: 14px 12px;
  margin-block: 3px; box-sizing: border-box;
}
button.db-decision[aria-pressed=true] {
  background: var(--pg-inset-bg); box-shadow: inset 0 0 0 1px var(--pg-card-border);
}
button.db-decision:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.db-biography, .db-biography .pg-inset { min-width: 0; overflow-wrap: anywhere; }
.db-biography .pg-pill { max-width: 100%; white-space: normal; }
.db-biography .pg-caption { white-space: pre-line; }
.db-fit { margin: 6px 0 0; padding-inline-start: 18px; }
.db-fit li + li { margin-top: 3px; }
button.db-entry:hover,button.db-entry[aria-pressed=true] { background: var(--pg-hover); }
.db-rule { background: var(--pg-primary-container); color: var(--pg-primary); display: grid; place-items: center; min-width: 40px; height: 40px; border-radius: 50%; font: 600 16px var(--pg-font-num); }
.db-entry:nth-child(3) .db-rule { background: var(--pg-warn-wash); color: var(--pg-warn); }
.db-entry small { display: block; color: var(--pg-outline); font-size: 13px; font-weight: 400; }
.db-entry .pg-num { text-align: right; margin-left: auto; }
.db-symbol { display: flex; align-items: center; gap: 10px; }
@keyframes db-case-slide { from { transform: translateX(var(--db-case-offset)); opacity: .3; } to { transform: none; opacity: 1; } }
@keyframes db-fill-confirm { from { transform: scaleX(0); } to { transform: scaleX(1); } }
.db-case-rail { gap: 12px; overflow: hidden; }
.db-case-bull { --db-case-offset: -26px; }
.db-case-bear { --db-case-offset: 26px; }
.db-case-slide { animation: db-case-slide 250ms cubic-bezier(.22,1,.36,1) both; }
.db-risk-verdict, .db-order-progress { display: grid; gap: 8px; margin-bottom: 12px; }
.db-risk-verdict { border-inline-start: 3px solid var(--pg-bear); background-color: var(--pg-bear-wash); }
.db-order-progress { background-color: var(--pg-primary-container); }
.db-fill-track { display: flex; gap: 4px; height: 12px; }
.db-fill-track > span { flex-basis: 0; border-radius: 4px; background: var(--pg-primary-fixed-dim); }
.db-fill-track > .db-fill-confirmed { background: var(--pg-primary); }
.db-fill-broker { transform-origin: left center; animation: db-fill-confirm 330ms cubic-bezier(.22,1,.36,1) both; }
.db-ledger { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.17fr); gap: var(--pg-lg); align-items: start; }
.db-ledger .db-preview { position: sticky; top: calc(var(--pg-header-h) + 10px); max-height: calc(100dvh - var(--pg-header-h) - 30px); overflow-y: auto; }
.pg-card--hero { background: linear-gradient(125deg,var(--pg-card-bg) 38%,var(--db-art)); }
@media (max-width: 1160px) {
  .db-regime,.db-equity { display:none; }
  .db-journal { gap: 24px; grid-template-columns: minmax(0,1fr) minmax(0,1fr); }
}
@media (max-width: 1050px) {
  .db-journal,.db-ledger { grid-template-columns: minmax(0,1fr); }
  .db-ledger .db-preview { position: static; order: -1; max-height: none; }
  .db-journal { margin: 0 auto; max-width: 680px; width:100%; }
}
@media (max-width: 420px) {
  .pg-header--compact { gap: 5px; }
  .pg-header--compact .pg-pill { font-size: 10px; padding: 4px 6px; }
  .pg-header--compact .db-brand svg { display: none; }
  .pg-tile { padding: 14px; }
}

.db-auth { display: grid; position: relative; grid-template-columns: 1fr 1fr; height: 100%; overflow: auto; gap: 36px; padding: 22px; }
.db-auth > .pg-icon-btn { position: absolute; top: 28px; right: 28px; }
.db-cover { position: relative; isolation: isolate; padding: clamp(28px,4vw,64px); overflow: hidden; border-radius: 26px; color: var(--db-art-ink); background: radial-gradient(ellipse 88% 56% at 15% 105%,#ffb899,transparent),radial-gradient(ellipse 120% 72% at 99% 98%,#355cfa,transparent),var(--db-art); }
.db-cover svg[viewBox^="0 0 720"] { position: absolute; inset: auto 0 0; width: 100%; height: 54%; stroke: #fff8; stroke-width: 1.2px; z-index: -1; fill: none; animation: db-unfold 1.1s cubic-bezier(.19,.78,.23,1) both; transform-origin: bottom; }
@keyframes db-unfold { from { transform: translateY(14%) scaleY(.65); opacity: .15; } to { transform: none; opacity: 1; } }
.db-headline { margin-top: clamp(50px,15vh,200px); max-width: 540px; }
.db-headline p { font: 500 clamp(56px,6.6vw,102px)/.98 var(--db-serif); letter-spacing: -.048em; }
.db-headline span { display: block; font-size: 19px; max-width: 34ch; margin-top: 20px; }
.db-sign-in { display: flex; flex-direction: column; width: 100%; max-width: 394px; margin: auto; gap: 28px; padding: 70px 0; }
.db-sign-in .pg-card { border: 0; background: none; box-shadow: none; padding: 0; }
.db-sign-in .pg-input { height: 52px; }
.db-sign-in .pg-btn:not(.pg-btn-sm) { height: 52px; font-size: 16px; }
.db-sign-in .pg-btn-ghost { color: var(--pg-primary); }
@media (max-width: 840px) {
  .db-auth { grid-template-columns: minmax(0,1fr); grid-template-rows: auto 1fr; padding: 14px; gap: 20px; }
  .db-sign-in { padding: 12px 10px 40px; }
  .db-cover { min-height: 157px; padding: 24px; }
  .db-cover .db-brand { font-size: 26px; }
  .db-headline { display: none; }
  .db-cover svg[viewBox^="0 0 720"] { height: 83%; }
}

.db-outcome-card { overflow: hidden; }
.db-outcome-card--ghost { background: linear-gradient(145deg, var(--pg-card-bg), var(--pg-primary-container)); }
.db-outcome-card--closed { background: linear-gradient(145deg, var(--pg-card-bg), var(--pg-primary-container)); }
.db-outcome-card--calibration { background: linear-gradient(145deg, #285063, #163b4c); color: #fff; }
.db-outcome-card--calibration .pg-caption { color: #e5eef4; }
.db-agreement-ring { flex: none; font: 600 16px var(--pg-font-sans); }
.db-agreement-arc { animation: db-draw-agreement 460ms cubic-bezier(.22,1,.36,1) both; }
@keyframes db-draw-agreement { from { stroke-dashoffset: 100; } }
.db-months { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.db-month { flex: 1 0 40px; display: grid; gap: 7px; padding: 4px 2px; min-height: 44px; border: 0; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; font: 550 13px var(--pg-font-sans); }
.db-month i { border-radius: 8px 8px 3px 3px; background: var(--pg-surface-highest); }
.db-month[aria-pressed="true"] i { background: var(--pg-primary); }
.db-review-progress .pg-bar i { transition: width 300ms cubic-bezier(.22,1,.36,1); background: var(--pg-primary) !important; }
@media (prefers-reduced-motion: reduce) {
  .db-agreement-arc { animation: none; }
  .db-review-progress .pg-bar i { transition: none; }
}
`;
