import { decisionText, strategyLabel } from '@/lib/decisionText';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { Paper } from '@/components/daybook/Paper';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { currencyOf, money, signedMoney } from '@/lib/format';
// Review — Phase 4 month-1 hand-grading.
//
// One card at a time. Swipe right = good, swipe left = bad, swipe up =
// skip. The action bar mirrors the swipes for discoverability + a11y.
//
// Cold-start UX: no completed trades in window → friendly empty state
// explaining what gets here (closed trades that haven't been graded by
// the caller yet). Day-1-of-Phase-4 reality is the operator opens this
// tab and sees the empty state until trades start closing.

import { Text, View, ScrollView, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  Card,
  ConfidenceBar,
  EmptyState,
  ErrorState,
  SkeletonCardStack,
  SwipeDeck,
  cn,
  formatRelative,
} from '@app/ui';

import { BentoQuiet, HeroHeadline, Tile, TileLabel, TileValue } from '@/components/bento';
import type { Grade, ReviewQueueItem } from '@/hooks/useReview';
import { Feedback, blank, feedback } from '@/components/daybook/Learning';
import { useGradeDecision, useReviewQueue } from '@/hooks/useReview';

const WINDOW_DAYS = 30;

export default function ReviewScreen() {
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView contentContainerClassName="grow w-full max-w-[760px] self-center px-5 pt-5 pb-12 gap-4">
        <View className="gap-3">
          <Header />
        </View>
        <View className="grow min-h-[480px]">
          <Body />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Header — bento stat tiles over the swipe deck.
// ─────────────────────────────────────────────────────────────────────

function Header() {
  const router = useRouter();
  const { data } = useReviewQueue(WINDOW_DAYS);

  const total = data?.totalInWindow ?? 0;
  const graded = data?.gradedInWindow ?? 0;
  const remaining = total - graded;
  const pct = total > 0 ? Math.round((graded / total) * 100) : 0;

  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between">
        <HeroHeadline>Trade review</HeroHeadline>
        <BentoQuiet label="My grades & learning" onPress={() => router.push('/calibration')} />
      </View>
      <Text className="font-sans text-[14px] leading-[20px] text-text-secondary dark:text-text-secondary-dark">
        Was the decision sound given what was known at entry? Your grade records feedback. It never
        places an order.
      </Text>
      {total > 0 ? (
        <View className="flex-row gap-2">
          <Tile inset className="flex-1 gap-0.5 p-2.5">
            <TileLabel>Graded</TileLabel>
            <TileValue>{graded}</TileValue>
          </Tile>
          <Tile inset className="flex-1 gap-0.5 p-2.5">
            <TileLabel>Left</TileLabel>
            <TileValue>{remaining}</TileValue>
          </Tile>
          <Tile inset className="flex-1 gap-0.5 p-2.5">
            <TileLabel>Progress</TileLabel>
            <TileValue tone={pct >= 100 ? 'mint' : 'default'}>{pct}%</TileValue>
          </Tile>
        </View>
      ) : null}
      {total > 0 ? <ReviewProgress total={total} graded={graded} percentage={pct} /> : null}
    </View>
  );
}

function ReviewProgress({
  total,
  graded,
  percentage,
}: {
  total: number;
  graded: number;
  percentage: number;
}) {
  const progress = useSharedValue(percentage);
  useEffect(() => {
    progress.value = withTiming(percentage, {
      duration: 300,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [percentage, progress]);
  const progressStyle = useAnimatedStyle(() => ({ width: `${progress.value}%` }));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Review progress"
      accessibilityValue={{ min: 0, max: total, now: graded }}
      className="h-2 overflow-hidden rounded-full bg-bg-tile-inset dark:bg-bg-tile-inset-dark"
    >
      <Animated.View
        style={progressStyle}
        className="h-2 rounded-full bg-accent-primary dark:bg-accent-primary-dark"
      />
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Body — deck OR empty/error/loading state
// ─────────────────────────────────────────────────────────────────────

function Body() {
  const { data, isLoading, isError, refetch } = useReviewQueue(WINDOW_DAYS);
  const grade = useGradeDecision(WINDOW_DAYS);
  const router = useRouter();
  const { decisionId } = useLocalSearchParams<{ decisionId?: string }>();
  const isDemo = useIsDemoSession();
  const [saved, setSaved] = useState<{ id: string; symbol: string } | null>(null);
  const [reviewedTarget, setReviewedTarget] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState({ id: '', ...blank });

  if (isLoading) {
    return (
      <Card variant="default" className="flex-1">
        <SkeletonCardStack rows={4} />
      </Card>
    );
  }

  if (isError && !data) {
    return (
      <Card variant="default">
        <ErrorState
          title="Couldn't load the review queue"
          description="The agent server isn't reachable. Try again in a moment."
          onRetry={() => refetch()}
        />
      </Card>
    );
  }

  const items = (data?.items ?? []).filter((i) => i.decisionId !== saved?.id);
  const requested = items.find((item) => item.decisionId === decisionId);
  const deck = requested ? [requested, ...items.filter((item) => item !== requested)] : items;
  const targetUnavailable = decisionId && !requested && reviewedTarget !== decisionId;
  const handOff = targetUnavailable ? (
    <Tile inset className="gap-2">
      <TileLabel>This decision is outside the current review queue</TileLabel>
      <BentoQuiet
        label="View decision history"
        onPress={() => router.push(`/decision/${decisionId}`)}
      />
    </Tile>
  ) : null;
  const refreshNotice = isError ? (
    <BentoQuiet label="Couldn’t refresh queue · Retry" onPress={() => void refetch()} />
  ) : null;
  const savedNotice = saved ? (
    <View key={saved.id}>
      <Tile inset>
        <Text
          accessibilityLiveRegion="polite"
          className="text-text-primary dark:text-text-primary-dark"
        >
          ✓ {saved.symbol} review saved
        </Text>
      </Tile>
    </View>
  ) : null;

  if (items.length === 0) {
    const graded = data?.gradedInWindow ?? 0;
    if ((data?.totalInWindow ?? 0) === 0) {
      return (
        <>
          {refreshNotice}
          {handOff}
          <Card variant="default" className="flex-1 items-center justify-center overflow-hidden">
            <Paper tone="cyan" />
            <EmptyState
              title="Nothing to review yet"
              description={`Closed trades from the last ${WINDOW_DAYS} days show up here. Grade a decision once the trade closes.`}
            />
          </Card>
        </>
      );
    }
    return (
      <>
        {refreshNotice}
        {handOff}
        {savedNotice}
        <Card variant="default" className="flex-1 items-center justify-center overflow-hidden">
          <Paper tone="cyan" />
          <EmptyState
            title="All caught up"
            description={`You've graded all ${graded} closed trades in the last ${WINDOW_DAYS} days. Come back tomorrow.`}
          />
        </Card>
      </>
    );
  }

  const onAction = (direction: 'left' | 'right' | 'up', item: ReviewQueueItem) => {
    const g: Grade = direction === 'right' ? 'good' : direction === 'left' ? 'bad' : 'skip';
    if (inFlight.current || isDemo) return;
    inFlight.current = true;
    setSaved(null);
    grade.mutate(
      {
        decisionId: item.decisionId,
        grade: g,
        notes: draft.id === item.decisionId ? feedback(draft) : undefined,
      },
      {
        onSuccess: () => {
          setSaved({ id: item.decisionId, symbol: item.symbol });
          if (item.decisionId === decisionId) setReviewedTarget(decisionId);
        },
        onSettled: () => {
          inFlight.current = false;
        },
      },
    );
  };

  return (
    <>
      {refreshNotice}
      {handOff}
      {deck[0] && !isDemo && (
        <Feedback
          draft={draft.id === deck[0].decisionId ? draft : blank}
          change={(next) => setDraft({ id: deck[0].decisionId, ...next })}
        />
      )}
      <SwipeDeck
        key={deck[0]?.decisionId}
        items={deck}
        awaitAction
        disabled={grade.isPending || isDemo}
        keyFor={(i) => i.decisionId}
        renderItem={(i) => <ReviewCardBody item={i} />}
        onAction={onAction}
        actions={[
          {
            direction: 'left',
            label: 'Bad call',
            tone: 'loss',
            icon: '✗',
            accessibilityLabel: 'Mark as bad call',
          },
          {
            direction: 'up',
            label: 'Skip',
            tone: 'neutral',
            icon: '↻',
            accessibilityLabel: 'Skip this trade',
          },
          {
            direction: 'right',
            label: 'Good call',
            tone: 'gain',
            icon: '✓',
            accessibilityLabel: 'Mark as good call',
          },
        ]}
      />
      <View className="min-h-[46px]">
        {grade.isPending || grade.isError || isDemo ? (
          <Text
            accessibilityLiveRegion="polite"
            className="text-[14px] text-text-secondary dark:text-text-secondary-dark"
          >
            {isDemo
              ? DEMO_DISABLED_REASON
              : grade.isPending
                ? 'Saving ' + deck[0]?.symbol + '…'
                : 'Couldn’t save this review. Try again.'}
          </Text>
        ) : (
          savedNotice
        )}
      </View>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Card body — what each swipeable card shows
// ─────────────────────────────────────────────────────────────────────

function ReviewCardBody({ item }: { item: ReviewQueueItem }) {
  const compact = useWindowDimensions().height < 760;
  const pnl = item.realizedPnl;
  const router = useRouter();
  const sideTone = item.side === 'BUY' ? 'gain' : item.side === 'SELL' ? 'loss' : 'neutral';

  return (
    <View className="flex-1 gap-2">
      {/* Header: symbol + side + relative time */}
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <CompanyLogo size={36} symbol={item.symbol} />
          <Text
            className="font-sans text-[22px] font-bold text-text-primary dark:text-text-primary-dark"
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {item.symbol}
          </Text>
          <Text
            className={cn(
              'text-[14px] font-semibold',
              sideTone === 'gain' && 'text-gain dark:text-gain-dark',
              sideTone === 'loss' && 'text-loss dark:text-loss-dark',
              sideTone === 'neutral' && 'text-text-tertiary dark:text-text-tertiary-dark',
            )}
          >
            {item.side}
          </Text>
        </View>
        <Text className="font-sans text-[13px] text-text-tertiary dark:text-text-tertiary-dark">
          {item.closedAt ? 'Closed ' : 'Decided '}
          {formatRelative(item.closedAt ?? item.triggeredAt)}
        </Text>
      </View>

      {/* Realized P&L pill */}
      <View className="flex-row items-center justify-between">
        <View className="gap-1">
          <TileLabel>Gross realized P&L</TileLabel>
          <TileValue tone={pnl == null ? 'default' : pnl < 0 ? 'rose' : 'mint'}>
            {signedMoney(pnl, currencyOf(item.symbol), 2)}
          </TileValue>
        </View>
        {item.fillQty != null && item.fillAvgPrice != null ? (
          <Text
            className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark"
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {item.fillQty} @ {money(item.fillAvgPrice, currencyOf(item.symbol), 2)}
          </Text>
        ) : null}
      </View>

      <Text className="font-sans text-[13px] text-text-secondary dark:text-text-secondary-dark">
        Decided {new Date(item.triggeredAt).toLocaleString()}
      </Text>
      {/* Strategy + confidence */}
      {item.selectedStrategy ? (
        <View className="gap-1.5 pt-1">
          <View className="flex-row flex-wrap items-baseline justify-between">
            <Text className="font-sans text-[13px] font-semibold text-text-secondary dark:text-text-secondary-dark">
              Strategy · {strategyLabel(item.selectedStrategy)}
            </Text>
            {item.regime ? (
              <Text className="font-sans text-[13px] text-text-tertiary dark:text-text-tertiary-dark">
                regime: {item.regime}
              </Text>
            ) : null}
          </View>
          <ConfidenceBar value={item.selectorConfidence} />
        </View>
      ) : null}

      {/* Bull / bear narrative — the operator's main signal for grading */}
      <View className="flex-1 gap-3 overflow-hidden">
        {!compact && item.bullCase ? (
          <CaseBlock label="Bull case" tone="gain" text={decisionText(item.bullCase)} />
        ) : null}
        {!compact && item.bearCase ? (
          <CaseBlock label="Bear case" tone="loss" text={decisionText(item.bearCase)} />
        ) : null}
      </View>
      <BentoQuiet
        label="Full decision"
        onPress={() => router.push(`/decision/${item.decisionId}`)}
      />
    </View>
  );
}

function CaseBlock({ label, tone, text }: { label: string; tone: 'gain' | 'loss'; text: string }) {
  return (
    <View className="gap-1">
      <Text
        className={cn(
          'text-[12px] font-bold',
          tone === 'gain' && 'text-gain dark:text-gain-dark',
          tone === 'loss' && 'text-loss dark:text-loss-dark',
        )}
      >
        {label}
      </Text>
      <Text
        numberOfLines={3}
        className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark"
      >
        {text}
      </Text>
    </View>
  );
}
