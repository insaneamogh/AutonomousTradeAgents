import {MarketScan} from '@/components/daybook/AgentProgress';
import { Paper } from '@/components/daybook/Paper';
import { MotionReveal } from '@/components/MotionReveal';
import { useRouter } from 'expo-router';
import { PaperComparison } from '@/components/daybook/PaperComparison';
import { StrategyLab } from '@/components/daybook/StrategyLab';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ConfidenceBar, ErrorState, Skeleton, formatRelative } from '@app/ui';

import {
  BentoQuiet,
  DirectionPill,
  HeroHeadline,
  HeroSub,
  Tile,
  TileLabel,
  TileValue,
} from '@/components/bento';
import type { StrategyPerformance } from '@/hooks/useStrategiesPerformance';
import { useStrategiesPerformance } from '@/hooks/useStrategiesPerformance';

export default function StrategiesScreen() {
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useStrategiesPerformance(30);

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView contentContainerClassName="px-5 pb-20 pt-5 gap-3">
        <View>
          <HeroHeadline>Agents</HeroHeadline>
          <HeroSub>Review the council’s strategies and test your own rules.</HeroSub>
        </View>
        <MotionReveal>
          <Tile className="gap-4 overflow-hidden p-5">
            <Paper tone="lilac" />
            <Text className="font-serif text-[27px] text-text-primary dark:text-text-primary-dark">
              Agent council
            </Text>
            <Text className="font-sans text-[15px] leading-[22px] text-text-secondary dark:text-text-secondary-dark">
              Analysts study your watchlist. The council weighs each case, then checks risk before
              sending a proposal.
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <BentoQuiet label="Watchlist" onPress={() => router.push('/watchlist')} />
              <BentoQuiet label="Decisions" onPress={() => router.push('/approvals')} />
            </View>
          </Tile>
        </MotionReveal>
        <MarketScan />
        <StrategyLab />
        <PaperComparison />
        <Text className="font-serif text-[27px] text-text-primary dark:text-text-primary-dark">
          {data?.windowDays ?? 30} days of decisions
        </Text>
        {isLoading ? (
          <>
            <TileSkeleton />
            <TileSkeleton />
          </>
        ) : isError ? (
          <Tile>
            <ErrorState
              title="Couldn't load strategies"
              description="The agent server isn't reachable. Try again in a moment."
              onRetry={() => refetch()}
            />
          </Tile>
        ) : (
          (data?.strategies ?? []).map((s, i) => (
            <MotionReveal key={s.strategyId} delay={Math.min(i, 4) * 40}>
              <StrategyTile s={s} />
            </MotionReveal>
          ))
        )}

        <BentoQuiet
          label="Compare grades with the council"
          onPress={() => router.push('/calibration')}
        />
        <Text className="mt-1 text-center text-[12px] leading-[16px] text-text-tertiary dark:text-text-tertiary-dark">
          Confidence drifts ±0.10 per Reflection cycle. Cold-start prior is 0.50.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function StrategyTile({ s }: { s: StrategyPerformance }) {
  const completed = s.wins + s.losses;
  const winRate = completed > 0 ? (s.wins / completed) * 100 : null;
  const pnlPositive = s.realizedPnl >= 0;

  const chip =
    s.decisionsInWindow === 0
      ? { label: 'IDLE', tone: 'muted' as const }
      : completed === 0
        ? { label: `UNGRADED`, tone: 'muted' as const }
        : winRate !== null && winRate >= 50
          ? { label: 'ACTIVE', tone: 'mint' as const }
          : { label: 'ACTIVE', tone: 'rose' as const };

  return (
    <Tile className="gap-4">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 font-serif text-[24px] text-text-primary dark:text-text-primary-dark">
          {s.displayName}
        </Text>
        <DirectionPill label={chip.label} tone={chip.tone} />
      </View>

      <ConfidenceBar value={s.confidence} />

      <View className="flex-row flex-wrap gap-2">
        <Tile inset className="min-w-[90px] flex-grow gap-1 p-3">
          <TileLabel>Win rate</TileLabel>
          <TileValue tone={winRate === null ? 'default' : winRate >= 50 ? 'mint' : 'rose'}>
            {winRate === null ? '—' : `${winRate.toFixed(0)}%`}
          </TileValue>
        </Tile>
        <Tile inset className="min-w-[90px] flex-grow gap-1 p-3">
          <TileLabel>Realized</TileLabel>
          <TileValue tone={pnlPositive ? 'mint' : 'rose'}>
            {pnlPositive ? '+' : '−'}$
            {Math.abs(s.realizedPnl).toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </TileValue>
        </Tile>
        <Tile inset className="min-w-[90px] flex-grow gap-1 p-3">
          <TileLabel>Decisions</TileLabel>
          <TileValue>{s.decisionsInWindow}</TileValue>
        </Tile>
      </View>

      <View className="flex-row flex-wrap gap-4">
        <Foot
          label="Last decision"
          value={s.lastDecisionAt ? formatRelative(s.lastDecisionAt) : 'never'}
        />
        <Foot
          label="Last reflection"
          value={s.lastReflectionAt ? formatRelative(s.lastReflectionAt) : 'never'}
        />
        {s.avgWinnerPct !== null && (
          <Foot label="Avg winner" value={`+${s.avgWinnerPct.toFixed(1)}%`} />
        )}
      </View>
    </Tile>
  );
}

function Foot({ label, value }: { label: string; value: string }) {
  return (
    <View className="gap-0.5">
      <Text className="font-sans text-[14px] font-semibold text-text-tertiary dark:text-text-tertiary-dark">
        {label}
      </Text>
      <Text className="font-sans text-[13px] text-text-secondary dark:text-text-secondary-dark">
        {value}
      </Text>
    </View>
  );
}

function TileSkeleton() {
  return (
    <Tile className="gap-3">
      <View className="flex-row items-center justify-between">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-4 w-14" />
      </View>
      <Skeleton className="h-2 w-full" />
      <View className="flex-row gap-2">
        <Skeleton className="h-12 flex-1" />
        <Skeleton className="h-12 flex-1" />
        <Skeleton className="h-12 flex-1" />
      </View>
    </Tile>
  );
}
