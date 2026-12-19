import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ShieldAlert, TrendingDown, TrendingUp } from 'lucide-react-native';
import type { TimelineEventDto } from '@app/shared-types';
import { paperTones } from '@app/ui/tokens';

import { MotionReveal } from '@/components/MotionReveal';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { instrument } from '@/components/daybook/companies';
import { AnimatedBar, SlidingSegmentedControl } from '@/components/daybook/MotionPrimitives';
import { Paper } from '@/components/daybook/Paper';
import { useInk, useIsDark } from '@/components/daybook/style';
import { recordedExecution } from '@/lib/decisionMotion';
import { decisionText, strategyLabel } from '@/lib/decisionText';

export interface LimitComparison {
  actualText: string;
  limitText: string;
  actualAbs: number;
  limitAbs: number;
  actualLabel: string;
  limitLabel: string;
  breached: boolean;
  /** Width % for the filled actual bar (0–100). */
  actualPct: number;
  /** Horizontal % position for the threshold marker tick (0–100). */
  limitPct: number;
}

/**
 * Extracts a threshold vs. actual percentage comparison from a risk veto detail
 * such as "drawdown -3.01% breached halt threshold -3.00%".
 */
export function extractLimitComparison(detail?: string | null): LimitComparison | null {
  if (!detail) return null;
  const matches = [...detail.matchAll(/(-?\d+(?:\.\d+)?)\s*%/g)];
  if (matches.length < 2) return null;
  const first = matches[0];
  const second = matches[1];
  const actualVal = Number(first[1]);
  const limitVal = Number(second[1]);
  if (!Number.isFinite(actualVal) || !Number.isFinite(limitVal)) return null;
  const actualAbs = Math.abs(actualVal);
  const limitAbs = Math.abs(limitVal);
  const scaleMax = Math.max(actualAbs, limitAbs, 0.01);
  const breached =
    /breach|exceed|halt|above|over|beyond|hit/i.test(detail) || actualAbs > limitAbs;
  const isDrawdown = /drawdown/i.test(detail);
  const isHalt = /halt/i.test(detail);
  const actualLabel = isDrawdown ? 'Drawdown' : 'Actual';
  const limitLabel = isHalt ? 'Halt limit' : /threshold/i.test(detail) ? 'Threshold' : 'Limit';
  const fmt = (raw: string) => `${raw}%`;
  return {
    actualText: fmt(first[1]),
    limitText: fmt(second[1]),
    actualAbs,
    limitAbs,
    actualLabel,
    limitLabel,
    breached,
    actualPct: Math.min(100, (actualAbs / scaleMax) * 100),
    limitPct: Math.min(98, Math.max(6, (limitAbs / scaleMax) * 100)),
  };
}

export function LimitComparisonCard({
  comparison,
  title = 'Limit check',
}: {
  comparison: LimitComparison;
  title?: string;
}) {
  const ink = useInk();
  const dark = useIsDark();
  const p = paperTones[dark ? 'dark' : 'light'].peach;
  const barColor = comparison.breached ? ink.rose : ink.accentPrimary;

  return (
    <View
      style={[
        styles.limitCard,
        { backgroundColor: ink.bgTile, borderColor: ink.hairline },
      ]}
    >
      <View style={styles.limitHeaderRow}>
        <Text style={[styles.limitTitle, { color: ink.textSecondary }]}>{title}</Text>
        <View
          style={[
            styles.limitPill,
            { backgroundColor: comparison.breached ? p.badgeBg : ink.bgTileInset },
          ]}
        >
          <Text
            style={[
              styles.limitPillText,
              { color: comparison.breached ? ink.rose : ink.textSecondary },
            ]}
          >
            {comparison.breached ? 'Limit breached' : 'Within limit'}
          </Text>
        </View>
      </View>

      <View style={styles.limitBarWrap}>
        <AnimatedBar
          pct={comparison.actualPct}
          color={barColor}
          trackColor={ink.bgTileInset}
          height={10}
          delay={120}
        />
        <View
          pointerEvents="none"
          style={[
            styles.limitMarker,
            {
              left: `${comparison.limitPct}%`,
              backgroundColor: ink.textPrimary,
            },
          ]}
        />
      </View>

      <View style={styles.limitMetaRow}>
        <View style={styles.limitMetaCol}>
          <Text style={[styles.limitMetaLabel, { color: ink.textTertiary }]}>
            {comparison.actualLabel}
          </Text>
          <Text
            style={[
              styles.limitMetaValue,
              { color: comparison.breached ? ink.rose : ink.textPrimary },
            ]}
          >
            {comparison.actualText}
          </Text>
        </View>
        <View style={styles.limitMetaColRight}>
          <Text style={[styles.limitMetaLabel, { color: ink.textTertiary }]}>
            {comparison.limitLabel}
          </Text>
          <Text style={[styles.limitMetaValue, { color: ink.textPrimary }]}>
            {comparison.limitText}
          </Text>
        </View>
      </View>
    </View>
  );
}

export function RiskExplanation({
  symbol,
  verdict,
}: {
  symbol: string;
  verdict: TimelineEventDto;
}) {
  const dark = useIsDark();
  const p = paperTones[dark ? 'dark' : 'light'].peach;
  const company = instrument(symbol).company;
  const rule =
    typeof verdict?.data?.vetoRule === 'string' ? strategyLabel(verdict.data.vetoRule) : null;
  const comparison = extractLimitComparison(verdict?.detail);

  return (
    <MotionReveal>
      <View style={styles.stackGap}>
        <View style={[styles.heroCard, { borderColor: p.border }]}>
          <Paper tone="peach" variant="waveA" />
          <View style={styles.heroTopRow}>
            <CompanyLogo symbol={symbol} size={44} />
            <View style={styles.heroIdentity}>
              <Text numberOfLines={1} style={[styles.heroName, { color: p.ink }]}>
                {company?.name ?? symbol}
              </Text>
              <Text numberOfLines={1} style={[styles.heroTicker, { color: p.muted }]}>
                {company ? symbol : 'Risk verdict'}
              </Text>
            </View>
            <View
              style={[
                styles.statusBadge,
                { backgroundColor: p.badgeBg, borderColor: p.border },
              ]}
            >
              <ShieldAlert size={13} color={p.badgeInk} strokeWidth={2.2} />
              <Text style={[styles.statusBadgeText, { color: p.badgeInk }]}>Blocked</Text>
            </View>
          </View>

          <Text style={[styles.heroHeadline, { color: p.ink }]}>Why the agent stopped</Text>

          {rule ? (
            <View style={[styles.ruleChip, { backgroundColor: p.badgeBg }]}>
              <Text style={[styles.ruleChipText, { color: p.badgeInk }]}>{rule}</Text>
            </View>
          ) : null}

          {verdict.detail ? (
            <Text style={[styles.heroDetail, { color: p.muted }]}>
              {decisionText(verdict.detail)}
            </Text>
          ) : null}
        </View>

        {comparison ? <LimitComparisonCard comparison={comparison} /> : null}
      </View>
    </MotionReveal>
  );
}

export function ExecutionProgress({ events }: { events: TimelineEventDto[] }) {
  const dark = useIsDark();
  const p = paperTones[dark ? 'dark' : 'light'].blue;
  const safeEvents = Array.isArray(events)
    ? events
        .filter((e): e is TimelineEventDto => e != null && typeof e === 'object')
        .map((e) => ({ ...e, data: e.data && typeof e.data === 'object' ? e.data : {} }))
    : [];
  const execution = recordedExecution(safeEvents);
  if (!execution) return null;
  const { confirmed, requested, remaining, fills, unit } = execution;

  return (
    <View style={[styles.execCard, { borderColor: p.border }]}>
      <Paper tone="blue" variant="waveB" />
      <View style={styles.execHeader}>
        <Text style={[styles.execLabel, { color: p.muted }]}>Order status</Text>
        {execution.orderStatus ? (
          <View
            style={[
              styles.statusBadge,
              { backgroundColor: p.badgeBg, borderColor: p.border },
            ]}
          >
            <Text style={[styles.statusBadgeText, styles.capitalize, { color: p.badgeInk }]}>
              {execution.orderStatus}
            </Text>
          </View>
        ) : null}
      </View>
      <Text accessibilityLiveRegion="polite" style={[styles.execFigure, { color: p.ink }]}>
        {requested === null
          ? `${confirmed} ${unit} filled`
          : `${confirmed} of ${requested} ${unit} filled`}
      </Text>
      <View accessible={false} style={styles.execTrack}>
        {fills.map((fill, i) => (
          <View
            key={fill.key}
            style={[
              styles.execSegment,
              { flex: fill.qty, backgroundColor: p.badgeBg },
            ]}
          >
            {fill.broker ? (
              <MotionReveal bar delay={Math.min(i, 6) * 90}>
                <View style={[styles.execFill, { backgroundColor: p.badgeInk }]} />
              </MotionReveal>
            ) : (
              <View style={[styles.execFill, { backgroundColor: p.badgeInk }]} />
            )}
          </View>
        ))}
        {remaining > 0 ? (
          <View
            style={[
              styles.execSegment,
              { flex: remaining, backgroundColor: p.badgeBg },
            ]}
          />
        ) : null}
      </View>
    </View>
  );
}

export function AgentCases({ bull, bear }: { bull: string; bear: string }) {
  const ink = useInk();
  const [selected, setSelected] = useState<'bull' | 'bear'>('bull');
  const textColor = ink.textPrimary;

  return (
    <View
      style={[
        styles.casesCard,
        { backgroundColor: ink.bgTile, borderColor: ink.hairline },
      ]}
    >
      <SlidingSegmentedControl
        value={selected}
        onChange={setSelected}
        testIDPrefix="agent-case"
        options={[
          { value: 'bull', label: 'Bull case', icon: TrendingUp },
          { value: 'bear', label: 'Bear case', icon: TrendingDown },
        ]}
      />
      <MotionReveal key={selected} horizontal={selected === 'bull' ? -22 : 22}>
        <Text style={[styles.casesBody, { color: textColor }]}>
          {decisionText(selected === 'bull' ? bull : bear)}
        </Text>
      </MotionReveal>
    </View>
  );
}

const styles = StyleSheet.create({
  stackGap: { gap: 12 },
  heroCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 12,
    overflow: 'hidden',
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroIdentity: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  heroName: {
    fontFamily: 'Figtree',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
  },
  heroTicker: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  statusBadgeText: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  capitalize: { textTransform: 'capitalize' },
  heroHeadline: {
    fontFamily: 'Newsreader',
    fontSize: 32,
    lineHeight: 36,
    letterSpacing: -0.9,
    paddingTop: 2,
  },
  ruleChip: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ruleChipText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  heroDetail: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 22,
  },
  limitCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  limitHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  limitTitle: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  limitPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  limitPillText: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  limitBarWrap: {
    position: 'relative',
    justifyContent: 'center',
    paddingVertical: 3,
  },
  limitMarker: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    borderRadius: 1,
  },
  limitMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  limitMetaCol: { gap: 2 },
  limitMetaColRight: { gap: 2, alignItems: 'flex-end' },
  limitMetaLabel: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  limitMetaValue: {
    fontFamily: 'Figtree',
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  execCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 12,
    overflow: 'hidden',
  },
  execHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  execLabel: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  execFigure: {
    fontFamily: 'Figtree',
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  execTrack: {
    height: 10,
    flexDirection: 'row',
    gap: 4,
  },
  execSegment: {
    height: 10,
    borderRadius: 999,
    overflow: 'hidden',
  },
  execFill: {
    height: 10,
    borderRadius: 999,
  },
  casesCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  casesBody: {
    minHeight: 48,
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 22,
  },
});
