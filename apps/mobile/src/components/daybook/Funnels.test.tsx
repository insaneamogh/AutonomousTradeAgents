/**
 * Funnel tests: react-test-renderer on the props-only components, no query
 * client. Fixture numbers match docs/IMPL_CONTRACT_FUNNEL_UI.md section 0's
 * worked example (4,128 -> 2,064 -> 1,843 -> 130 -> 3 -> 3 -> 1).
 */
import type * as UtilsModule from '../../../../../packages/ui/src/utils';
import { act, create } from 'react-test-renderer';
import type { ReactTestInstance, ReactTestRenderer } from 'react-test-renderer';
import { palette } from '@app/ui/tokens';
import type { FunnelStageDto, ScanFunnelSweepDto, ScanFunnelUniverseDto } from '@app/shared-types';

import { ContractFunnel, ScanFunnel } from './Funnels';
import type { ContractFunnelProps, ScanFunnelProps } from './Funnels';

jest.mock('../MotionReveal', () => ({ MotionReveal: 'MotionReveal' }));

// The @app/ui barrel pulls in reanimated, which cannot load under jest.
jest.mock('@app/ui', () => ({
  ...jest.requireActual<typeof UtilsModule>('../../../../../packages/ui/src/utils'),
  Skeleton: 'Skeleton',
}));

interface BarFillStyle {
  width: string;
  minWidth: number;
  backgroundColor: string;
}

const fillStyle = (node: ReactTestInstance) => (node.props as { style: BarFillStyle }).style;
// Host views only: a composite and the host it renders share their props.
const bars = (tree: ReactTestRenderer) =>
  tree.root.findAll(
    (node) =>
      typeof node.type === 'string' &&
      typeof node.props.testID === 'string' &&
      node.props.testID.startsWith('funnel-bar-'),
  );
const bar = (tree: ReactTestRenderer, key: string) =>
  bars(tree).find((node) => node.props.testID === `funnel-bar-${key}`) as ReactTestInstance;
const barStageOrder = (tree: ReactTestRenderer): string[] =>
  bars(tree).map((node) => (node.props.testID as string).slice('funnel-bar-'.length));

// Fixed order — matches `_STAGE_REJECTION_REASONS`'s insertion order in
// packages/engine/engine/options/selection.py:180 (total isn't in that
// map, it's the ungated chain count the first real stage drops from).
const STAGE_KEYS_IN_ORDER = [
  'total',
  'contract_type',
  'dte_window',
  'delta_band',
  'liquidity',
  'iv_present',
  'iv_realized_vol_band',
];

const BOUGHT_STAGES: FunnelStageDto[] = [
  { key: 'total', label: 'Contracts in chain', survivors: 4128, dropped: 0 },
  { key: 'contract_type', label: 'Calls (or puts)', survivors: 2064, dropped: 2064 },
  { key: 'dte_window', label: '10–45 DTE', survivors: 1843, dropped: 221 },
  { key: 'delta_band', label: 'In the delta band', survivors: 130, dropped: 1713 },
  { key: 'liquidity', label: 'OI ≥ 100 · spread ≤ 12%', survivors: 3, dropped: 127 },
  { key: 'iv_present', label: 'IV reported', survivors: 3, dropped: 0 },
  { key: 'iv_realized_vol_band', label: 'IV sane vs realized', survivors: 1, dropped: 2 },
];

// Same funnel, but delta_band emptied it — a HOLD run.
const HELD_STAGES: FunnelStageDto[] = [
  { key: 'total', label: 'Contracts in chain', survivors: 4128, dropped: 0 },
  { key: 'contract_type', label: 'Calls (or puts)', survivors: 2064, dropped: 2064 },
  { key: 'dte_window', label: '10–45 DTE', survivors: 1843, dropped: 221 },
  { key: 'delta_band', label: 'In the delta band', survivors: 0, dropped: 1843 },
  { key: 'liquidity', label: 'OI ≥ 100 · spread ≤ 12%', survivors: 0, dropped: 0 },
  { key: 'iv_present', label: 'IV reported', survivors: 0, dropped: 0 },
  { key: 'iv_realized_vol_band', label: 'IV sane vs realized', survivors: 0, dropped: 0 },
];

function renderFunnel(props: ContractFunnelProps): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<ContractFunnel {...props} />);
  });
  return tree;
}

describe('ContractFunnel', () => {
  it('renders every stage in the fixed _STAGE_REJECTION_REASONS order', () => {
    const tree = renderFunnel({ stages: BOUGHT_STAGES, windowDays: 30, runs: 14, bought: 3 });
    expect(barStageOrder(tree)).toEqual(STAGE_KEYS_IN_ORDER);
  });

  it('never re-sorts a differently-ordered input — it trusts the array it is given', () => {
    // Guards the component itself, not just a well-behaved fixture: even
    // if fed stages out of order, it must render them in THAT order and
    // never silently re-sort (e.g. by survivor count descending).
    const shuffled = [BOUGHT_STAGES[3], BOUGHT_STAGES[0], BOUGHT_STAGES[6]];
    const tree = renderFunnel({ stages: shuffled });
    expect(barStageOrder(tree)).toEqual(['delta_band', 'total', 'iv_realized_vol_band']);
  });

  it('gives a 1-survivor stage a visible (minWidth-floored) bar', () => {
    const tree = renderFunnel({ stages: BOUGHT_STAGES, windowDays: 30, runs: 14, bought: 3 });
    const oneSurvivor = bar(tree, 'iv_realized_vol_band');
    expect(BOUGHT_STAGES.find((s) => s.key === 'iv_realized_vol_band')?.survivors).toBe(1);
    expect(fillStyle(oneSurvivor).minWidth).toBe(2);
    expect(fillStyle(oneSurvivor).width).not.toBe('0%');
  });

  it('gives a 0-survivor stage no minWidth floor — only a real survivor is forced visible', () => {
    const tree = renderFunnel({ stages: HELD_STAGES, rejectionReason: 'no_delta_in_band' });
    const zeroSurvivor = bar(tree, 'liquidity');
    expect(fillStyle(zeroSurvivor).minWidth).toBe(0);
  });

  it('names the rejection stage in plain English on a HOLD run', () => {
    const tree = renderFunnel({ stages: HELD_STAGES, rejectionReason: 'no_delta_in_band', symbol: 'NVDA' });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('HELD');
    expect(text).toContain('No delta in band');
    // The interpolated count is the DTE-window stage's survivor count
    // (1,843), delivered here as delta_band's own `dropped` figure.
    expect(text).toContain('1,843');
    expect(text).toContain('contracts were in the DTE window');
  });

  it('colours the stage that hit zero, not some other stage', () => {
    const tree = renderFunnel({ stages: HELD_STAGES, rejectionReason: 'no_delta_in_band' });
    const deltaBand = bar(tree, 'delta_band');
    expect(fillStyle(deltaBand).backgroundColor).toBe(palette.light.rose);
    const dteWindow = bar(tree, 'dte_window');
    expect(fillStyle(dteWindow).backgroundColor).not.toBe(palette.light.rose);
  });

  it('shows an explicit empty state on a zero-run window, never a funnel of zeroes', () => {
    const tree = renderFunnel({ stages: [], windowDays: 30, runs: 0, bought: 0 });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('No options passes yet in this window');
    expect(barStageOrder(tree)).toEqual([]);
  });

  it('treats an aggregate reporting runs:0 as empty even if 7 zero-value stages are still sent', () => {
    // Defensive against a backend that sums to zero rather than omitting
    // stages entirely — `runs === 0` is the authoritative empty signal.
    const zeroStages = STAGE_KEYS_IN_ORDER.map((key) => ({ key, label: key, survivors: 0, dropped: 0 }));
    const tree = renderFunnel({ stages: zeroStages, windowDays: 30, runs: 0, bought: 0 });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('No options passes yet in this window');
    expect(barStageOrder(tree)).toEqual([]);
  });

  it('does not show the dropped column for the first (baseline) stage', () => {
    // Isolated from BOUGHT_STAGES on purpose: that fixture's own
    // iv_present row (3 -> 3) legitimately renders "−0" further down
    // (see the next test), so asserting its absence there would be
    // testing the wrong thing. This fixture's only zero-drop stage is
    // at index 0, so "−0" must not appear anywhere in it.
    const firstStageDropsNothingElseDoes: FunnelStageDto[] = [
      { key: 'total', label: 'Contracts in chain', survivors: 10, dropped: 0 },
      { key: 'contract_type', label: 'Calls (or puts)', survivors: 6, dropped: 4 },
      { key: 'dte_window', label: '10–45 DTE', survivors: 2, dropped: 4 },
    ];
    const tree = renderFunnel({ stages: firstStageDropsNothingElseDoes });
    const text = JSON.stringify(tree.toJSON());
    expect(text).not.toContain('−0');
  });

  it('renders "−0" for a real (non-first) stage that dropped nothing', () => {
    const soleZeroDrop: FunnelStageDto[] = [
      { key: 'total', label: 'Contracts in chain', survivors: 10, dropped: 0 },
      { key: 'contract_type', label: 'Calls (or puts)', survivors: 10, dropped: 0 },
    ];
    const tree = renderFunnel({ stages: soleZeroDrop });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('−0');
  });

  it('omits the aggregate "Buy decisions ·" footer on a single-run render', () => {
    const tree = renderFunnel({ stages: HELD_STAGES, rejectionReason: 'no_delta_in_band' });
    const text = JSON.stringify(tree.toJSON());
    expect(text).not.toContain('Buy decisions ·');
  });

  it('shows the aggregate "Buy decisions ·" footer with the given count', () => {
    const tree = renderFunnel({ stages: BOUGHT_STAGES, windowDays: 30, runs: 14, bought: 3 });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('Buy decisions · 3');
  });
});

const UNIVERSE: ScanFunnelUniverseDto = {
  eligibleCount: 1024,
  examinedCount: 178,
  refreshedAt: '2026-09-02T04:00:00Z',
};

const SWEEP_BASELINE: ScanFunnelSweepDto = {
  kind: 'baseline',
  watchlistSize: 110,
  clearedMath: 34,
  admittedToLlm: 20,
  cappedBreakdown: { llm_daily_symbol_cap_reached: 14 },
  generatedAt: '2026-09-02T15:00:00Z',
};

function renderScanFunnel(props: ScanFunnelProps): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<ScanFunnel {...props} />);
  });
  return tree;
}

describe('ScanFunnel', () => {
  it('renders all four tiers in order with the correct dropped counts', () => {
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep: SWEEP_BASELINE });
    expect(barStageOrder(tree)).toEqual([
      'eligible_universe',
      'examined_this_sweep',
      'cleared_math',
      'admitted_to_llm',
    ]);

    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('1,024');
    // examined_this_sweep: 1024 -> 110, dropped 914
    expect(text).toContain('−914');
    // cleared_math: 110 -> 34, dropped 76
    expect(text).toContain('−76');
    // admitted_to_llm: 34 -> 20, dropped 14
    expect(text).toContain('−14');
  });

  it('gives the base (first) tier no minWidth floor requirement but a real bar', () => {
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep: SWEEP_BASELINE });
    const first = bar(tree, 'eligible_universe');
    expect(fillStyle(first).width).not.toBe('0%');
  });

  it('captions the first bar with the once-daily examinedCount and refresh time, not a 5th bar', () => {
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep: SWEEP_BASELINE });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('178 examined in the most recent daily refresh');
    expect(barStageOrder(tree)).toHaveLength(4);
  });

  it('lists the capped breakdown with a known reason\'s plain-English label', () => {
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep: SWEEP_BASELINE });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('Daily LLM symbol cap reached');
    expect(text).toContain('14');
  });

  it('formats unmapped reasons as readable text', () => {
    const sweep: ScanFunnelSweepDto = { ...SWEEP_BASELINE, cappedBreakdown: { some_future_reason: 3 } };
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('Some future reason');
  });

  it('captions a triggered sweep\'s narrow sample distinctly from a baseline one', () => {
    const triggered: ScanFunnelSweepDto = { ...SWEEP_BASELINE, kind: 'triggered', watchlistSize: 2, clearedMath: 1, admittedToLlm: 1 };
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep: triggered });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('TRIGGERED');
    expect(text).toContain('NARROW SAMPLE');
  });

  it('labels a baseline sweep as such', () => {
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep: SWEEP_BASELINE });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('BASELINE SWEEP');
  });

  it('never fabricates a zero eligible-universe bar when the universe refresh has not run', () => {
    const noUniverse: ScanFunnelUniverseDto = { eligibleCount: null, examinedCount: null, refreshedAt: null };
    const tree = renderScanFunnel({ universe: noUniverse, sweep: SWEEP_BASELINE });

    // No eligible_universe bar at all -- not a real bar, and not a
    // zero-width fake one either. examined_this_sweep becomes the base.
    expect(barStageOrder(tree)).toEqual(['examined_this_sweep', 'cleared_math', 'admitted_to_llm']);
    const base = bar(tree, 'examined_this_sweep');
    // As the base tier it drops nothing (there is nothing earlier to
    // compare against), so its own bar renders full width, not "−110".
    const text = JSON.stringify(tree.toJSON());
    expect(text).not.toContain('−110');
    expect(fillStyle(base).width).toBe('100%');
  });

  it('shows an explicit empty state when no sweep has completed yet, never a funnel of zeroes', () => {
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep: null });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('No sweep has completed yet');
    expect(barStageOrder(tree)).toEqual([]);
  });

  it('shows shimmer rows while loading, not the empty state', () => {
    const tree = renderScanFunnel({ universe: UNIVERSE, sweep: null, loading: true });
    const text = JSON.stringify(tree.toJSON());
    expect(text).not.toContain('No sweep has completed yet');
    expect(tree.root.findAll((node) => (node.type as unknown) === 'Skeleton')).toHaveLength(4);
  });
});
