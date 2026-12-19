import { StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import { Animated, Text, View, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card, EmptyState, ErrorState, SkeletonCardStack } from '@app/ui';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { BentoQuiet, HeroHeadline, Tile, TileLabel } from '@/components/bento';
import { Paper } from '@/components/daybook/Paper';
import { Feedback, blank, feedback } from '@/components/daybook/Learning';
import { GradeButtons, Progress, Receipt, TradeSummary } from '@/components/daybook/TradeReview';
import { type, useInk, useReveal } from '@/components/daybook/style';
import { useGradeDecision, useReviewQueue, type Grade } from '@/hooks/useReview';

const WINDOW_DAYS = 30;

export default function ReviewScreen() {
  const { data } = useReviewQueue(WINDOW_DAYS);
  const router = useRouter();
  const ink = useInk();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [wide, setWide] = useState(false);
  return (
    <SafeAreaView edges={['top']} style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.page, wide ? styles.desktop : styles.phone]}
        onLayout={(e) => setWide(e.nativeEvent.layout.width >= 888)}
      >
        <View style={[type.row, styles.wrap]}>
          <HeroHeadline>Trade review</HeroHeadline>
          <BentoQuiet label="My grades & learning" onPress={() => router.push('/calibration')} />
        </View>
        <Progress graded={data?.gradedInWindow ?? 0} total={data?.totalInWindow ?? 0} />
        <Body wide={wide} onSaved={() => scroll.current?.scrollTo({ y: 0, animated: false })} />
      </ScrollView>
    </SafeAreaView>
  );
}

function Body({ wide, onSaved }: { wide: boolean; onSaved: () => void }) {
  const { data, isLoading, isError, refetch } = useReviewQueue(WINDOW_DAYS);
  const grade = useGradeDecision(WINDOW_DAYS);
  const router = useRouter();
  const { decisionId } = useLocalSearchParams<{ decisionId?: string }>();
  const isDemo = useIsDemoSession();
  const [saved, setSaved] = useState<{ id: string; symbol: string } | null>(null);
  const [reviewedTarget, setReviewedTarget] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState({ id: '', ...blank });

  const reveal = useReveal(data?.items[0]?.decisionId ?? 'empty', 210);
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
  const savedNotice = saved ? <Receipt key={saved.id} symbol={saved.symbol} /> : null;

  if (items.length === 0) {
    const graded = data?.gradedInWindow ?? 0;
    if ((data?.totalInWindow ?? 0) === 0) {
      return (
        <>
          {refreshNotice}
          {handOff}
          <Card variant="default" className="py-12 items-center justify-center overflow-hidden">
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
        <Card variant="default" className="py-12 items-center justify-center overflow-hidden">
          <Paper tone="cyan" />
          <EmptyState
            title="All caught up"
            description={`You've graded all ${graded} closed trades in the last ${WINDOW_DAYS} days. Come back tomorrow.`}
          />
        </Card>
      </>
    );
  }

  const item = deck[0];
  const disabled = grade.isPending || isDemo;
  function submit(g: Grade) {
    if (inFlight.current || disabled) return;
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
          onSaved();
          setSaved({ id: item.decisionId, symbol: item.symbol });
          if (item.decisionId === decisionId) setReviewedTarget(decisionId);
          setDraft({ id: '', ...blank });
        },
        onSettled: () => {
          inFlight.current = false;
        },
      },
    );
  }
  return (
    <>
      {refreshNotice}
      {handOff}
      {savedNotice}
      <Animated.View
        style={[
          styles.panels,
          wide ? styles.sideBySide : styles.vertical,
          {
            transform: [
              { translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [9, 0] }) },
            ],
          },
        ]}
      >
        <View style={wide ? styles.summary : styles.stack}>
          <TradeSummary key={item.decisionId} item={item} disabled={disabled} submit={submit} />
        </View>
        <View style={wide ? styles.feedback : styles.stack}>
          <Tile className="p-5 gap-3">
            <Text className="font-serif text-[26px] text-text-primary dark:text-text-primary-dark">
              Your verdict
            </Text>
            <Text className="font-sans text-[15px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
              Given what the agent knew at entry, was this a good decision?
            </Text>
            {!isDemo && (
              <Feedback
                key={item.decisionId}
                draft={draft.id === item.decisionId ? draft : blank}
                change={(next) => setDraft({ id: item.decisionId, ...next })}
              />
            )}
            <GradeButtons disabled={disabled} submit={submit} />
            <Text
              accessibilityLiveRegion="polite"
              className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark"
            >
              {isDemo
                ? DEMO_DISABLED_REASON
                : grade.isPending
                  ? 'Saving review…'
                  : grade.isError
                    ? 'Couldn’t save. Tap your grade to retry.'
                    : 'Grades save your feedback. They never place orders.'}
            </Text>
          </Tile>
        </View>
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1 },
  desktop: { paddingHorizontal: 32, paddingTop: 30 },
  phone: { paddingHorizontal: 16, paddingTop: 14 },
  page: { width: '100%', maxWidth: 1140, alignSelf: 'center', paddingBottom: 48, gap: 20 },
  wrap: { flexWrap: 'wrap' },
  sideBySide: { flexDirection: 'row' },
  vertical: { flexDirection: 'column' },
  panels: { alignItems: 'flex-start', gap: 18 },
  summary: { flex: 1.12, minWidth: 0 },
  stack: { width: '100%' },
  feedback: { flex: 1, minWidth: 0 },
});
