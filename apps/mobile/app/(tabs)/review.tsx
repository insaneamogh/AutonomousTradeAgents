import { StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import { Animated, Text, View, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card, EmptyState, ErrorState, SkeletonCardStack } from '@app/ui';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { BentoQuiet, HeroHeadline, Tile, TileLabel } from '@/components/bento';
import { Feedback, blank, feedback } from '@/components/daybook/Learning';
import { ReportCard } from '@/components/daybook/ReportCard';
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
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.page, wide ? styles.desktop : styles.phone]}
        onLayout={(e) => setWide(e.nativeEvent.layout.width >= 888)}
      >
        <View style={[type.row, styles.wrap]}>
          <HeroHeadline>Trade review</HeroHeadline>
          <BentoQuiet label="My grades & learning" onPress={() => router.push('/calibration')} />
        </View>
        <ReportCard />
        <Text accessibilityRole="header" style={[styles.ownVerdict, { color: ink.textPrimary }]}>
          Your own verdict
        </Text>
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
  const ink = useInk();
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
          <View
            style={[styles.emptyCard, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
          >
            <EmptyState
              title="Nothing to review yet"
              description={`Closed trades from the last ${WINDOW_DAYS} days show up here. Grade a decision once the trade closes.`}
            />
          </View>
        </>
      );
    }
    return (
      <>
        {refreshNotice}
        {handOff}
        {savedNotice}
        <View
          style={[styles.emptyCard, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
        >
          <EmptyState
            title="All caught up"
            description={`You've graded all ${graded} closed trades in the last ${WINDOW_DAYS} days. Come back tomorrow.`}
          />
        </View>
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
          <View
            style={[styles.verdictCard, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
          >
            <View style={styles.verdictHeader}>
              <Text style={[styles.verdictTitle, { color: ink.textPrimary }]}>Your verdict</Text>
              <Text style={[styles.verdictPrompt, { color: ink.textSecondary }]}>
                Given what the agent knew at entry, was this a good decision?
              </Text>
            </View>
            {!isDemo && (
              <Feedback
                key={item.decisionId}
                draft={draft.id === item.decisionId ? draft : blank}
                change={(next) => setDraft({ id: item.decisionId, ...next })}
              />
            )}
            <View style={[styles.verdictDivider, { backgroundColor: ink.hairline }]} />
            <GradeButtons disabled={disabled} submit={submit} />
            <Text
              accessibilityLiveRegion="polite"
              style={[
                styles.verdictStatus,
                {
                  color: grade.isError ? ink.rose : ink.textSecondary,
                },
              ]}
            >
              {isDemo
                ? DEMO_DISABLED_REASON
                : grade.isPending
                  ? 'Saving review…'
                  : grade.isError
                    ? 'Couldn’t save. Tap your grade to retry.'
                    : 'Grades save your feedback. They never place orders.'}
            </Text>
          </View>
        </View>
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  ownVerdict: { fontFamily: 'Newsreader', fontSize: 25, marginTop: 4 },
  canvas: { flex: 1 },
  desktop: { paddingHorizontal: 32, paddingTop: 30 },
  phone: { paddingHorizontal: 20, paddingTop: 18 },
  page: { width: '100%', maxWidth: 1140, alignSelf: 'center', paddingBottom: 120, gap: 20 },
  emptyCard: {
    borderRadius: 22,
    borderWidth: 1,
    paddingVertical: 48,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  wrap: { flexWrap: 'wrap' },
  sideBySide: { flexDirection: 'row' },
  vertical: { flexDirection: 'column' },
  panels: { alignItems: 'flex-start', gap: 18 },
  summary: { flex: 1.12, minWidth: 0 },
  stack: { width: '100%' },
  feedback: { flex: 1, minWidth: 0 },
  verdictCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    gap: 16,
  },
  verdictHeader: { gap: 4 },
  verdictTitle: {
    fontFamily: 'Newsreader',
    fontSize: 27,
    lineHeight: 33,
    letterSpacing: -0.5,
  },
  verdictPrompt: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 21,
  },
  verdictDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  verdictStatus: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
});
