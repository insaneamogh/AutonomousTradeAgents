import { useRouter } from 'expo-router';
import {
  BarChart3,
  GitCompare,
  Layers,
  ListFilter,
  Radar,
  Scale,
  ShieldAlert,
} from 'lucide-react-native';
import type { ComponentType } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ConfidenceBar, ErrorState, Skeleton, formatRelative } from '@app/ui';
import { paperTones, type PaperTone } from '@app/ui/tokens';

import { DirectionPill, HeroHeadline, HeroSub } from '@/components/bento';
import { AgentActivity } from '@/components/daybook/AgentActivity';
import { MarketScan } from '@/components/daybook/AgentProgress';
import {
  GradientAccordionCard,
  IconSquircle,
  PressScale,
} from '@/components/daybook/MotionPrimitives';
import { PaperComparison } from '@/components/daybook/PaperComparison';
import { PaperPerformance } from '@/components/daybook/PaperPerformance';
import { StrategyLab } from '@/components/daybook/StrategyLab';
import { useInk, useIsDark } from '@/components/daybook/style';
import type { StrategyPerformance } from '@/hooks/useStrategiesPerformance';
import { useStrategiesPerformance } from '@/hooks/useStrategiesPerformance';

export default function StrategiesScreen() {
  const router = useRouter();
  const ink = useInk();
  const { data, isLoading, isError, refetch } = useStrategiesPerformance(30);

  const strategies = data?.strategies ?? [];
  const windowDays = data?.windowDays ?? 30;
  const activeCount = strategies.filter((s) => s.decisionsInWindow > 0).length;
  const strategySummary = isLoading
    ? 'Loading strategies…'
    : isError
      ? 'Unavailable · tap to retry'
      : strategies.length === 0
        ? 'No strategies configured'
        : `${activeCount} active of ${strategies.length} · ${windowDays}d window`;

  return (
    <SafeAreaView edges={['top']} style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.header}>
          <HeroHeadline>Agents</HeroHeadline>
          <HeroSub>
            Rules screen every setup. Open a section below to inspect exits, spend, or strategy
            results.
          </HeroSub>
        </View>

        {/* Quick actions */}
        <View style={styles.quickRow}>
          <QuickChip
            icon={ListFilter}
            label="Watchlist"
            tone="blue"
            onPress={() => router.push('/watchlist')}
          />
          <QuickChip
            icon={ShieldAlert}
            label="Ledger"
            tone="peach"
            onPress={() => router.push('/approvals')}
          />
          <QuickChip
            icon={Scale}
            label="Calibration"
            tone="cyan"
            onPress={() => router.push('/calibration')}
          />
        </View>

        {/* Primary overview + collapsible activity sections */}
        <AgentActivity />

        <Text style={[styles.groupLabel, { color: ink.textTertiary }]}>
          Strategies & research
        </Text>

        <View style={styles.accordionGroup}>
          {/* Active strategies */}
          <GradientAccordionCard
            tone="blue"
            variant="waveA"
            icon={Layers}
            title="Active strategies"
            summary={strategySummary}
            badge={strategies.length > 0 ? String(strategies.length) : undefined}
          >
            {isLoading ? (
              <TileSkeleton />
            ) : isError ? (
              <ErrorState
                title="Couldn't load strategies"
                description="The agent server isn't reachable. Try again in a moment."
                onRetry={() => refetch()}
              />
            ) : strategies.length === 0 ? (
              <Text style={[styles.caption, { color: ink.textSecondary }]}>
                No strategy metrics recorded in the last {windowDays} days.
              </Text>
            ) : (
              <View style={styles.strategyList}>
                {strategies.map((s, index) => (
                  <StrategyRow key={s.strategyId} s={s} isFirst={index === 0} />
                ))}
              </View>
            )}
          </GradientAccordionCard>

          {/* Strategy lab */}
          <StrategyLab />

          {/* Paper performance */}
          <GradientAccordionCard
            tone="mint"
            variant="waveB"
            icon={BarChart3}
            title="Paper performance"
            summary="Alpaca strategies, entries, exits & Gemini pairs"
          >
            <PaperPerformance />
          </GradientAccordionCard>

          {/* Market scan */}
          <GradientAccordionCard
            tone="cyan"
            variant="waveC"
            icon={Radar}
            title="Market scan"
            summary="Latest screening funnel across the watchlist"
          >
            <MarketScan />
          </GradientAccordionCard>

          {/* Paper comparison */}
          <GradientAccordionCard
            tone="pink"
            variant="banner"
            icon={GitCompare}
            title="Paper comparison"
            summary="Compare Quant, Hybrid & SPY on a single ticker"
          >
            <PaperComparison />
          </GradientAccordionCard>
        </View>

        <Text style={[styles.footnote, { color: ink.textTertiary }]}>
          Confidence drifts ±0.10 per Reflection cycle. Cold-start prior is 0.50.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function QuickChip({
  icon: Icon,
  label,
  tone,
  onPress,
}: {
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  label: string;
  tone: PaperTone;
  onPress: () => void;
}) {
  const dark = useIsDark();
  const p = paperTones[dark ? 'dark' : 'light'][tone];
  return (
    <PressScale
      haptic="selection"
      scaleTo={0.96}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[
        styles.quickChip,
        {
          backgroundColor: p.start,
          borderColor: p.border,
        },
      ]}
    >
      <IconSquircle
        icon={Icon}
        color={p.badgeInk}
        bg={p.badgeBg}
        borderColor={p.border}
        size={28}
        iconSize={15}
        radius={10}
      />
      <Text style={[styles.quickChipLabel, { color: p.ink }]}>{label}</Text>
    </PressScale>
  );
}

function StrategyRow({ s, isFirst }: { s: StrategyPerformance; isFirst: boolean }) {
  const ink = useInk();
  const completed = s.wins + s.losses;
  const winRate = completed > 0 ? (s.wins / completed) * 100 : null;
  const pnlPositive = s.realizedPnl >= 0;

  const chip =
    s.decisionsInWindow === 0
      ? { label: 'IDLE', tone: 'muted' as const }
      : completed === 0
        ? { label: 'UNGRADED', tone: 'muted' as const }
        : winRate !== null && winRate >= 50
          ? { label: 'ACTIVE', tone: 'mint' as const }
          : { label: 'ACTIVE', tone: 'rose' as const };

  return (
    <View
      style={[
        styles.strategyRow,
        !isFirst && styles.strategyRowDivided,
        !isFirst && {
          borderTopColor: ink.hairline,
        },
      ]}
    >
      <View style={styles.strategyTop}>
        <Text style={[styles.strategyTitle, styles.flex, { color: ink.textPrimary }]}>
          {s.displayName}
        </Text>
        <DirectionPill label={chip.label} tone={chip.tone} />
      </View>

      <ConfidenceBar value={s.confidence} />

      <View
        style={[
          styles.statStrip,
          {
            borderTopColor: ink.hairline,
            borderBottomColor: ink.hairline,
          },
        ]}
      >
        <View style={styles.statCell}>
          <Text style={[styles.statLabel, { color: ink.textTertiary }]}>Win rate</Text>
          <Text
            style={[
              styles.statValue,
              {
                color:
                  winRate === null ? ink.textPrimary : winRate >= 50 ? ink.mint : ink.rose,
              },
            ]}
          >
            {winRate === null ? '—' : `${winRate.toFixed(0)}%`}
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: ink.hairline }]} />
        <View style={styles.statCell}>
          <Text style={[styles.statLabel, { color: ink.textTertiary }]}>Realized</Text>
          <Text style={[styles.statValue, { color: pnlPositive ? ink.mint : ink.rose }]}>
            {pnlPositive ? '+' : '−'}$
            {Math.abs(s.realizedPnl).toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: ink.hairline }]} />
        <View style={styles.statCell}>
          <Text style={[styles.statLabel, { color: ink.textTertiary }]}>Decisions</Text>
          <Text style={[styles.statValue, { color: ink.textPrimary }]}>
            {s.decisionsInWindow}
          </Text>
        </View>
      </View>

      <View style={styles.metaRow}>
        <Meta
          label="Last decision"
          value={s.lastDecisionAt ? formatRelative(s.lastDecisionAt) : 'never'}
        />
        <Meta
          label="Last reflection"
          value={s.lastReflectionAt ? formatRelative(s.lastReflectionAt) : 'never'}
        />
        {s.avgWinnerPct !== null ? (
          <Meta label="Avg winner" value={`+${s.avgWinnerPct.toFixed(1)}%`} />
        ) : null}
      </View>
    </View>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  const ink = useInk();
  return (
    <View style={styles.metaItem}>
      <Text style={[styles.metaLabel, { color: ink.textTertiary }]}>{label}</Text>
      <Text style={[styles.metaValue, { color: ink.textSecondary }]}>{value}</Text>
    </View>
  );
}

function TileSkeleton() {
  return (
    <View style={styles.skeletonWrap}>
      <Skeleton className="h-5 w-36" />
      <Skeleton className="h-2 w-full" />
      <View style={styles.skeletonStats}>
        <Skeleton className="h-14 flex-1" />
        <Skeleton className="h-14 flex-1" />
        <Skeleton className="h-14 flex-1" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1 },
  page: {
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 120,
    gap: 18,
  },
  header: { gap: 4 },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  quickChip: {
    minHeight: 44,
    paddingLeft: 8,
    paddingRight: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  quickChipLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 18,
  },
  groupLabel: {
    marginTop: 6,
    paddingHorizontal: 4,
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  accordionGroup: { gap: 14 },
  strategyList: { gap: 16 },
  strategyRow: {
    gap: 12,
    paddingBottom: 2,
  },
  strategyTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  strategyTitle: {
    fontFamily: 'Newsreader',
    fontSize: 22,
    lineHeight: 26,
  },
  statStrip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
  },
  statCell: {
    flex: 1,
    paddingHorizontal: 10,
    gap: 3,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
  },
  statLabel: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '500',
  },
  statValue: {
    fontFamily: 'Figtree',
    fontSize: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.2,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 18,
    paddingHorizontal: 4,
  },
  metaItem: { gap: 2 },
  metaLabel: {
    fontFamily: 'Figtree',
    fontSize: 11,
    fontWeight: '600',
  },
  metaValue: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  caption: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  footnote: {
    marginTop: 6,
    textAlign: 'center',
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 17,
  },
  strategyRowDivided: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 16,
  },
  skeletonWrap: { gap: 12 },
  skeletonStats: {
    flexDirection: 'row',
    gap: 10,
  },
  flex: { flex: 1, minWidth: 0 },
});
