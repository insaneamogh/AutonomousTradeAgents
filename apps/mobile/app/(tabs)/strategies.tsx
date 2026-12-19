import { useRouter } from 'expo-router';
import {
  BarChart3,
  ChevronDown,
  GitCompare,
  Layers,
  ListFilter,
  Radar,
  Scale,
  ShieldAlert,
} from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ConfidenceBar, ErrorState, Skeleton, formatRelative } from '@app/ui';

import { DirectionPill, HeroHeadline, HeroSub } from '@/components/bento';
import { AgentActivity } from '@/components/daybook/AgentActivity';
import { MarketScan } from '@/components/daybook/AgentProgress';
import { PaperComparison } from '@/components/daybook/PaperComparison';
import { PaperPerformance } from '@/components/daybook/PaperPerformance';
import { StrategyLab } from '@/components/daybook/StrategyLab';
import { driver, ease, useInk, useReduced } from '@/components/daybook/style';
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
            onPress={() => router.push('/watchlist')}
          />
          <QuickChip
            icon={ShieldAlert}
            label="Ledger"
            onPress={() => router.push('/approvals')}
          />
          <QuickChip
            icon={Scale}
            label="Calibration"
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
          <SectionAccordion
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
                {strategies.map((s) => (
                  <StrategyRow key={s.strategyId} s={s} />
                ))}
              </View>
            )}
          </SectionAccordion>

          {/* Strategy lab (already collapsible) */}
          <StrategyLab />

          {/* Paper performance */}
          <SectionAccordion
            icon={BarChart3}
            title="Paper performance"
            summary="Alpaca strategies, entries, exits & Gemini pairs"
          >
            <PaperPerformance />
          </SectionAccordion>

          {/* Market scan */}
          <SectionAccordion
            icon={Radar}
            title="Market scan"
            summary="Latest screening funnel across the watchlist"
          >
            <MarketScan />
          </SectionAccordion>

          {/* Paper comparison */}
          <SectionAccordion
            icon={GitCompare}
            title="Paper comparison"
            summary="Compare Quant, Hybrid & SPY on a single ticker"
          >
            <PaperComparison />
          </SectionAccordion>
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
  onPress,
}: {
  icon: ComponentType<{ size?: number; color?: string }>;
  label: string;
  onPress: () => void;
}) {
  const ink = useInk();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.quickChip,
        {
          backgroundColor: pressed ? ink.bgTileInset : ink.bgTile,
          borderColor: ink.hairline,
        },
      ]}
    >
      <Icon size={15} color={ink.accentPrimary} />
      <Text style={[styles.quickChipLabel, { color: ink.textPrimary }]}>{label}</Text>
    </Pressable>
  );
}

function SectionAccordion({
  icon: Icon,
  title,
  summary,
  badge,
  children,
}: {
  icon: ComponentType<{ size?: number; color?: string }>;
  title: string;
  summary: string;
  badge?: string;
  children: ReactNode;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const [open, setOpen] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const toValue = open ? 1 : 0;
    if (reduced !== false) {
      progress.setValue(toValue);
      return;
    }
    Animated.timing(progress, {
      toValue,
      duration: 190,
      easing: ease,
      useNativeDriver: driver,
    }).start();
  }, [open, reduced, progress]);

  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] });

  return (
    <View style={[styles.accordion, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}. ${summary}`}
        onPress={() => setOpen((v) => !v)}
        style={({ pressed }) => [
          styles.accordionHeader,
          { backgroundColor: pressed ? ink.bgTileInset : 'transparent' },
        ]}
      >
        <View style={[styles.iconBadge, { backgroundColor: ink.bgTileInset }]}>
          <Icon size={16} color={ink.accentPrimary} />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>{title}</Text>
          <Text numberOfLines={1} style={[styles.caption, { color: ink.textSecondary }]}>
            {summary}
          </Text>
        </View>
        {badge ? (
          <Text style={[styles.badgeValue, { color: ink.textSecondary }]}>{badge}</Text>
        ) : null}
        <Animated.View style={{ transform: [{ rotate }] }}>
          <ChevronDown size={18} color={ink.textTertiary} />
        </Animated.View>
      </Pressable>
      {open ? (
        <Animated.View
          style={[
            styles.accordionBody,
            {
              borderTopColor: ink.hairline,
              opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
            },
          ]}
        >
          {children}
        </Animated.View>
      ) : null}
    </View>
  );
}

function StrategyRow({ s }: { s: StrategyPerformance }) {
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
        styles.strategyCard,
        { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
      ]}
    >
      <View style={styles.strategyTop}>
        <Text style={[styles.strategyTitle, styles.flex, { color: ink.textPrimary }]}>
          {s.displayName}
        </Text>
        <DirectionPill label={chip.label} tone={chip.tone} />
      </View>

      <ConfidenceBar value={s.confidence} />

      <View style={styles.statGrid}>
        <View style={[styles.statCell, { backgroundColor: ink.bgTile }]}>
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
        <View style={[styles.statCell, { backgroundColor: ink.bgTile }]}>
          <Text style={[styles.statLabel, { color: ink.textTertiary }]}>Realized</Text>
          <Text
            style={[styles.statValue, { color: pnlPositive ? ink.mint : ink.rose }]}
          >
            {pnlPositive ? '+' : '−'}$
            {Math.abs(s.realizedPnl).toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </Text>
        </View>
        <View style={[styles.statCell, { backgroundColor: ink.bgTile }]}>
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
      <View style={styles.statGrid}>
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
    paddingBottom: 96,
    gap: 16,
  },
  header: { gap: 4 },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  quickChipLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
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
  accordionGroup: { gap: 12 },
  accordion: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  accordionHeader: {
    minHeight: 62,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accordionBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 12,
  },
  strategyList: { gap: 12 },
  strategyCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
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
  statGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  statCell: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
    gap: 2,
  },
  statLabel: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '500',
  },
  statValue: {
    fontFamily: 'Figtree',
    fontSize: 17,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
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
  },
  badgeValue: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  bodyStrong: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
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
  skeletonWrap: { gap: 12 },
  flex: { flex: 1, minWidth: 0 },
});
