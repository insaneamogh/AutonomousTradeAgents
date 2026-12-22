/**
 * The two funnels, as stepped bars (no Sankey: it needs a layout library and
 * reads worse at 7 stages). Presentational only, no fetching.
 *
 *  - ContractFunnel: which options contract survived each selection stage
 *    (engine/options/selection.py::select_contract), for the window or for
 *    one run that ended in a HOLD.
 *  - ScanFunnel: how many SYMBOLS ever reach a paid LLM pass (eligible
 *    universe -> examined -> cleared the math -> admitted).
 */
import { MotionReveal } from '../MotionReveal';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { FunnelStageDto, ScanFunnelSweepDto, ScanFunnelUniverseDto } from '@app/shared-types';
import { Skeleton } from '@app/ui';

import { Tile, TileLabel } from '@/components/bento';
import { ago, humanize } from '@/lib/format';

import { useInk } from './style';
import { PressScale } from '@app/ui/press';

export type FunnelScale = 'linear' | 'log';

interface FunnelRow {
  key: string;
  label: string;
  survivors: number;
  dropped: number;
}

export const fmtInt = (n: number) => n.toLocaleString('en-US');

export function barWidthPct(survivors: number, base: number, scale: FunnelScale): number {
  if (base <= 0 || survivors <= 0) return 0;
  if (scale === 'log') {
    const denom = Math.log(base + 1);
    return denom > 0 ? Math.min(100, (Math.log(survivors + 1) / denom) * 100) : 0;
  }
  return Math.min(100, (survivors / base) * 100);
}

/** The first stage with no survivors: where the funnel actually died. */
export const firstZeroStageKey = (rows: FunnelRow[]): string | null =>
  rows.find((r) => r.survivors === 0)?.key ?? null;

function FunnelBarRow({
  stage,
  index,
  base,
  scale,
  isZero,
}: {
  stage: FunnelRow;
  index: number;
  base: number;
  scale: FunnelScale;
  isZero: boolean;
}) {
  const ink = useInk();
  const color = isZero ? ink.rose : ink.textPrimary;
  return (
    <View
      accessible
      accessibilityLabel={`${stage.label}: ${fmtInt(stage.survivors)} of ${fmtInt(base)}${
        index === 0 ? '' : `, ${fmtInt(stage.dropped)} dropped`
      }`}
      className="gap-1"
    >
      <View className="flex-row items-center gap-2">
        <Text
          numberOfLines={2}
          className="flex-1 text-[12px] leading-[16px]"
          style={{ color: isZero ? ink.rose : ink.textSecondary }}
        >
          {stage.label}
        </Text>
        <Text className="text-right text-[13px]" style={[styles.figure, { color }]}>
          {fmtInt(stage.survivors)}
        </Text>
        <Text
          className="text-right text-[12px]"
          style={[styles.figure, { color: ink.textTertiary }]}
        >
          {index === 0 ? '' : `−${fmtInt(stage.dropped)}`}
        </Text>
      </View>
      <View
        className="h-3 overflow-hidden rounded-full"
        style={{ backgroundColor: ink.bgTileInset }}
      >
        <MotionReveal key={scale} bar delay={Math.min(index * 8, 240)}>
          <View
            testID={`funnel-bar-${stage.key}`}
            style={{
              ...styles.bar,
              ...(stage.survivors > 0 ? styles.barVisible : styles.barEmpty),
              width: `${barWidthPct(stage.survivors, base, scale)}%`,
              backgroundColor: isZero ? ink.rose : ink.accentPrimary,
            }}
          />
        </MotionReveal>
      </View>
    </View>
  );
}

function Note({ title, body }: { title: string; body: string }) {
  const ink = useInk();
  return (
    <View className="gap-1 py-2">
      <Text className="text-[15px] font-semibold" style={{ color: ink.textPrimary }}>
        {title}
      </Text>
      <Text className="text-[14px] leading-[20px]" style={{ color: ink.textSecondary }}>
        {body}
      </Text>
    </View>
  );
}

function Skeletons({ rows }: { rows: number }) {
  return (
    <View className="gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-4 w-full" />
      ))}
    </View>
  );
}

// ── Contract funnel ───────────────────────────────────────────────────

// Keyed on the exact `rejection_reason` strings `_STAGE_REJECTION_REASONS`
// emits; the count is the dropped stage's own figure, which equals the
// preceding stage's survivors.
const REASON_STAGE_KEY: Record<string, string> = {
  no_matching_contract_type: 'contract_type',
  no_expiry_in_window: 'dte_window',
  no_delta_in_band: 'delta_band',
  no_liquid_contract: 'liquidity',
  no_iv: 'iv_present',
  iv_outside_plausible_band: 'iv_realized_vol_band',
};

const REJECTION_SENTENCE: Record<string, (n: number) => string> = {
  no_matching_contract_type: (n) =>
    `${fmtInt(n)} contracts were in the chain; none matched the contract type this thesis wanted (a call for bullish, a put for bearish).`,
  no_expiry_in_window: (n) =>
    `${fmtInt(n)} contracts were the right type; none had an expiry in the 10–45 day window.`,
  no_delta_in_band: (n) =>
    `${fmtInt(n)} contracts were in the DTE window; none had a delta in the target band (0.35–0.75 for high-conviction setups, 0.25–0.65 otherwise).`,
  no_liquid_contract: (n) =>
    `${fmtInt(n)} contracts were in the delta band; none cleared the liquidity floor (open interest of at least 100, spread no wider than 12%).`,
  no_iv: (n) => `${fmtInt(n)} contracts were liquid; none had implied volatility reported.`,
  iv_outside_plausible_band: (n) =>
    `${fmtInt(n)} contracts had IV reported; none fell inside a plausible band versus realized volatility.`,
};

function rejectionSentence(reason: string, stages: FunnelStageDto[]): string {
  if (reason === 'no_candidates')
    return 'The options chain fetch returned no candidates at all, so nothing reached the first filter.';
  const stage = stages.find((s) => s.key === REASON_STAGE_KEY[reason]);
  const build = REJECTION_SENTENCE[reason];
  return stage && build ? build(stage.dropped) : 'No contract cleared every filter this pass.';
}

export interface ContractFunnelProps {
  /** Fixed order, rendered exactly as given. */
  stages: FunnelStageDto[];
  loading?: boolean;
  /** Window aggregate: pass these three. Omit them for a single run. */
  windowDays?: number;
  runs?: number;
  bought?: number;
  reasons?: Array<{ reason: string; count: number }>;
  /** Single run that ended in a HOLD. */
  rejectionReason?: string | null;
  rejectionStage?: string | null;
  symbol?: string;
  selectedOcc?: string | null;
}

export function ContractFunnel({
  stages,
  loading = false,
  windowDays,
  runs,
  bought,
  reasons,
  rejectionReason,
  rejectionStage,
  symbol,
  selectedOcc,
}: ContractFunnelProps) {
  const ink = useInk();
  const [scale, setScale] = useState<FunnelScale>('linear');
  const aggregate = windowDays != null;
  const empty = !loading && (stages.length === 0 || (aggregate && (runs ?? 0) === 0));
  const base = stages[0]?.survivors ?? 0;
  const zeroKey = rejectionStage ?? firstZeroStageKey(stages);

  return (
    <Tile className="gap-3">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <TileLabel>
          {aggregate
            ? 'Contracts considered'
            : symbol
              ? `Contract funnel · ${symbol}`
              : 'Contract funnel'}
        </TileLabel>
        {aggregate && !loading ? (
          <Text className="text-[12px]" style={{ color: ink.textTertiary }}>
            {`${windowDays}d · ${runs ?? 0} run${(runs ?? 0) === 1 ? '' : 's'}`}
          </Text>
        ) : null}
      </View>
      {!empty && !loading && base > 0 ? (
        <View className="flex-row gap-2" accessibilityRole="tablist">
          {(['linear', 'log'] as const).map((s) => (
            <PressScale
              key={s}
              onPress={() => setScale(s)}
              accessibilityRole="tab"
              accessibilityState={{ selected: scale === s }}
              accessibilityLabel={`${s === 'linear' ? 'Linear' : 'Log'} scale`}
              className="min-h-[44px] justify-center rounded-full px-4"
              style={{ backgroundColor: scale === s ? ink.bgTileInset : ink.bgCanvas }}
            >
              <Text
                className="text-[13px] font-medium"
                style={{ color: scale === s ? ink.textPrimary : ink.textSecondary }}
              >
                {s === 'linear' ? 'Linear' : 'Log'}
              </Text>
            </PressScale>
          ))}
        </View>
      ) : null}
      {loading ? (
        <Skeletons rows={7} />
      ) : empty ? (
        <Note
          title="No options passes yet in this window."
          body="Nothing has run the contract funnel here yet. Approve an options watchlist symbol or wait for the next sweep."
        />
      ) : (
        <>
          <Text style={{ color: ink.textSecondary }} className="text-[13px] leading-[18px]">
            {base === 0
              ? 'No contracts were returned by the options chain.'
              : `Each row shows contracts left after a filter and how many dropped out. ${scale === 'log' ? 'Log scale makes small groups easier to see.' : 'Bar lengths show the share remaining.'}`}
          </Text>
          {rejectionReason ? (
            <View
              accessibilityRole="alert"
              className="gap-1 rounded-2xl p-3"
              style={{ backgroundColor: ink.roseSubtle }}
            >
              <Text
                className="text-[13px] font-semibold"
                style={{ color: ink.rose }}
              >{`HELD · ${humanize(rejectionReason)}`}</Text>
              <Text className="text-[14px] leading-[20px]" style={{ color: ink.textPrimary }}>
                {rejectionSentence(rejectionReason, stages)}
              </Text>
            </View>
          ) : null}
          {base > 0 && (
            <View className="gap-2.5">
              {stages.map((s, i) => (
                <FunnelBarRow
                  key={s.key}
                  stage={s}
                  index={i}
                  base={base}
                  scale={scale}
                  isZero={s.key === zeroKey}
                />
              ))}
            </View>
          )}
          {reasons?.slice(0, 3).map(({ reason, count }) => (
            <View key={reason} className="flex-row justify-between gap-2">
              <Text className="flex-1 text-[13px]" style={{ color: ink.textSecondary }}>
                {humanize(reason)}
              </Text>
              <Text style={{ color: ink.textPrimary }}>
                {count} {count === 1 ? 'run' : 'runs'}
              </Text>
            </View>
          ))}
          {aggregate ? (
            <Text
              className="self-end text-[13px] font-semibold"
              style={[styles.contract, { color: ink.textPrimary }]}
            >
              {`Buy decisions · ${bought ?? 0} (before fills)`}
            </Text>
          ) : selectedOcc ? (
            <Text className="self-end text-[13px]" style={[styles.contract, { color: ink.mint }]}>
              {selectedOcc}
            </Text>
          ) : null}
        </>
      )}
    </Tile>
  );
}

// ── Symbol scan funnel ────────────────────────────────────────────────

// Future reasons also get readable labels.
const CAPPED_REASON_LABEL: Record<string, string> = {
  below_min_llm_score: 'Below the minimum LLM score',
  llm_symbol_cap_reached: 'Per-sweep LLM symbol cap reached',
  llm_daily_symbol_cap_reached: 'Daily LLM symbol cap reached',
  llm_hourly_symbol_cap_reached: 'Hourly LLM symbol cap reached',
  llm_daily_budget_exhausted: 'Daily LLM budget exhausted',
  recently_decided: 'Already decided today (or in options cooldown)',
};

export interface ScanFunnelProps {
  universe: ScanFunnelUniverseDto;
  sweep: ScanFunnelSweepDto | null;
  loading?: boolean;
}

export function ScanFunnel({ universe, sweep, loading = false }: ScanFunnelProps) {
  const ink = useInk();
  // The eligible universe can be absent while sweeps keep running; never
  // draw it as a zero-width bar, start from the sweep's own base instead.
  const bars: { key: string; label: string; value: number }[] = [];
  if (universe.eligibleCount != null)
    bars.push({
      key: 'eligible_universe',
      label: 'Eligible universe',
      value: universe.eligibleCount,
    });
  if (sweep) {
    bars.push(
      { key: 'examined_this_sweep', label: 'Examined this sweep', value: sweep.watchlistSize },
      { key: 'cleared_math', label: 'Cleared the math', value: sweep.clearedMath },
      { key: 'admitted_to_llm', label: 'Admitted to the LLM', value: sweep.admittedToLlm },
    );
  }
  const rows: FunnelRow[] = bars.map((b, i) => ({
    key: b.key,
    label: b.label,
    survivors: b.value,
    dropped: i === 0 ? 0 : Math.max(0, bars[i - 1].value - b.value),
  }));
  const base = rows[0]?.survivors ?? 0;
  const zeroKey = firstZeroStageKey(rows);
  const capped = sweep ? Object.entries(sweep.cappedBreakdown) : [];

  return (
    <Tile className="gap-3">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <TileLabel>Symbol scan funnel</TileLabel>
        {sweep?.kind === 'triggered' ? (
          <Text className="text-[12px]" style={{ color: ink.textTertiary }}>
            TRIGGERED · NARROW SAMPLE
          </Text>
        ) : sweep?.kind === 'baseline' ? (
          <Text className="text-[12px]" style={{ color: ink.textTertiary }}>
            BASELINE SWEEP
          </Text>
        ) : null}
      </View>
      {loading ? (
        <Skeletons rows={4} />
      ) : sweep === null ? (
        <Note
          title="No sweep has completed yet."
          body="Nothing has scored a watchlist here yet. Check the next sweep in System status."
        />
      ) : (
        <>
          <View className="gap-2.5">
            {rows.map((r, i) => (
              <FunnelBarRow
                key={r.key}
                stage={r}
                index={i}
                base={base}
                scale="linear"
                isZero={r.key === zeroKey}
              />
            ))}
            {universe.eligibleCount != null && universe.examinedCount != null ? (
              <Text className="text-[12px] leading-[17px]" style={{ color: ink.textTertiary }}>
                {`${fmtInt(universe.examinedCount)} examined in the most recent daily refresh · refreshed ${ago(universe.refreshedAt)}`}
              </Text>
            ) : null}
          </View>
          {capped.length > 0 ? (
            <View className="gap-1.5 border-t pt-3" style={{ borderColor: ink.hairline }}>
              <Text className="text-[12px]" style={{ color: ink.textTertiary }}>
                Cleared the math but didn’t reach the LLM
              </Text>
              {capped.map(([reason, count]) => (
                <View key={reason} className="flex-row justify-between gap-3">
                  <Text className="flex-1 text-[14px]" style={{ color: ink.textPrimary }}>
                    {CAPPED_REASON_LABEL[reason] ?? humanize(reason)}
                  </Text>
                  <Text
                    className="text-[14px]"
                    style={[styles.figure, { color: ink.textTertiary }]}
                  >
                    {fmtInt(count)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </>
      )}
    </Tile>
  );
}

const styles = StyleSheet.create({
  bar: { height: 12 },
  barVisible: { minWidth: 2 },
  barEmpty: { minWidth: 0 },
  contract: { fontFamily: 'Figtree' },
  figure: { fontFamily: 'Figtree', fontVariant: ['tabular-nums'] },
});
