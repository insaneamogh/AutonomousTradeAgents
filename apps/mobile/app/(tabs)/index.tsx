import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, ChevronDown, Moon, Settings, Sun } from 'lucide-react-native';

import { Skeleton } from '@app/ui';

import { AutoApprovePill } from '@/components/AutoApprovePill';
import { Columns } from '@/components/Columns';
import { CircuitBreakerBanner } from '@/components/CircuitBreakerBanner';
import { ModeBadges } from '@/components/ModeBadges';
import { MotionReveal } from '@/components/MotionReveal';
import { DirectionPill } from '@/components/bento';
import { AgentDots, DecisionDeck, EquityChart, PressScale } from '@/components/daybook';
import { collapseOut, expandIn, layoutShift } from '@/components/daybook/MotionPrimitives';
import { RollingNumber } from '@/components/daybook/RollingNumber';
import { ExitNotices } from '@/components/daybook/ExitNotices';
import { JournalCover } from '@/components/daybook/JournalCover';
import { JournalOverview, RecentActivity } from '@/components/daybook/JournalOverview';
import { useInk, useIsDark, useReduced } from '@/components/daybook/style';
import { AutonomyTile } from '@/components/home/AutonomyTile';
import { TradingModeTile } from '@/components/home/TradingModeTile';
import { formatMoney } from '@/components/home/format';
import { useAccount } from '@/hooks/useAccount';
import { useActivity } from '@/hooks/useActivity';
import { useAutonomy } from '@/hooks/useAutonomy';
import type { ComponentHealth } from '@/hooks/useHealthFull';
import { useHealthFull } from '@/hooks/useHealthFull';
import { useVetoLedger } from '@/hooks/useInsights';
import { useReviewAgreement } from '@/hooks/useReview';
import type { ScanSignalDto } from '@/hooks/useScannerStatus';
import { useScannerStatus } from '@/hooks/useScannerStatus';
import { request } from '@/lib/api';
import { useIsDemoSession } from '@/lib/demoSession';
import { signedMoney } from '@/lib/format';
import { useIsWide } from '@/lib/layout';
import { useAuthStore } from '@/stores/authStore';
import { useThemeStore } from '@/stores/themeStore';

interface PaperExitPreview {
  id: string;
  symbol: string;
  closedAt: string;
  signal: string;
  exit: string;
  pnl: number;
}

const ACTIVITY_KIND: Record<string, string> = {
  proposal: 'Proposed',
  approved: 'Approved',
  declined: 'Declined',
  filled: 'Filled',
  vetoed: 'Blocked',
  hold: 'Held',
};

const AUTONOMY_LABEL: Record<string, string> = {
  running: 'Running',
  idle: 'Idle',
  blocked: 'Blocked',
};

export default function HomeScreen() {
  const router = useRouter();
  const ink = useInk();
  const dark = useIsDark();
  const wide = useIsWide();
  const setTheme = useThemeStore((s) => s.setPreference);
  const ThemeIcon = dark ? Sun : Moon;

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Summary hooks (React Query deduplicates these with child views).
  const user = useAuthStore((s) => s.user?.userId);
  const demo = useIsDemoSession();
  const account = useAccount();
  const vetoLedger = useVetoLedger(30, 'US');
  const activity = useActivity(6);
  const autonomy = useAutonomy();
  const health = useHealthFull();
  const paperExits = useQuery({
    queryKey: ['paper-exits', user],
    queryFn: ({ signal }) =>
      request<PaperExitPreview[]>('/api/v1/notifications/paper-exits', { signal }),
    enabled: !!user && !demo,
    refetchInterval: 60000,
    retry: false,
  });

  // ── Live 1-line summaries for collapsed disclosure rows ──────────────
  const connected = account.data?.status === 'connected' ? account.data : null;
  const snapshot = connected && !connected.snapshotPending && !account.isError ? connected : null;
  const equity = snapshot && Number.isFinite(snapshot.equity)
    ? formatMoney(snapshot.equity, snapshot.currency ?? 'USD', 2) : null;
  const movement = snapshot && Number.isFinite(snapshot.todayPnl)
    ? (snapshot.todayPnl > 0 ? '+' : snapshot.todayPnl < 0 ? '−' : '') +
      formatMoney(Math.abs(snapshot.todayPnl), snapshot.currency ?? 'USD', 2) + ' today' : null;
  const equityFigure = equity && snapshot ? { text: equity, value: snapshot.equity } : null;
  const movementFigure = movement && snapshot ? { text: movement, value: snapshot.todayPnl } : null;

  // ── Collapsing header ────────────────────────────────────────────────
  const reduced = useReduced();
  const scrollY = useSharedValue(0);
  const coverEnd = useSharedValue(Number.MAX_SAFE_INTEGER);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  const compact = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, (scrollY.value - coverEnd.value + 72) / 32));
    const shown = reduced === false ? t : t > 0.5 ? 1 : 0;
    return { opacity: shown, transform: [{ translateY: (shown - 1) * 10 }] };
  }, [reduced]);
  const portfolioSummary = (() => {
    if (account.isLoading) return 'Loading account…';
    if (account.isError) return 'Account unavailable';
    if (!connected) return 'Connect a broker in Settings';
    if (connected.snapshotPending) return 'Waiting for first sync';
    return [equity, movement].filter(Boolean).join(' · ') || 'Account unavailable';
  })();
  const portfolioTone =
    connected && !connected.snapshotPending
      ? connected.todayPnl > 0
        ? ink.mint
        : connected.todayPnl < 0
          ? ink.rose
          : ink.textSecondary
      : ink.textSecondary;

  const counts = vetoLedger.data?.decisionCounts;
  const mixSummary = (() => {
    if (vetoLedger.isLoading) return 'Loading 30-day outcomes…';
    if (vetoLedger.isError) return 'Outcomes unavailable';
    if (counts) return `${counts.total} decisions · 30d`;
    return `${vetoLedger.data?.totalVetoes ?? 0} blocked · 30d`;
  })();

  const rules = vetoLedger.data?.rules ?? [];
  const avoided = rules.reduce((s, r) => s + (r.lossAvoidedUsd ?? 0), 0);
  const missed = rules.reduce((s, r) => s + (r.upsideBlockedUsd ?? 0), 0);
  const hasMarks = rules.some((r) => r.lossAvoidedUsd != null || r.upsideBlockedUsd != null);
  const blockedNet = avoided - missed;
  const blockedCur = vetoLedger.data?.currency ?? 'USD';
  const blockedSummary = (() => {
    if (vetoLedger.isLoading) return 'Loading refusals…';
    if (vetoLedger.isError) return 'Refusal ledger unavailable';
    if (hasMarks) {
      const sign = blockedNet > 0 ? '+' : blockedNet < 0 ? '−' : '';
      return `${sign}${formatMoney(Math.abs(blockedNet), blockedCur, 0)} net impact · excluded from P&L`;
    }
    return `${vetoLedger.data?.totalVetoes ?? 0} blocked · hypothetical ghost P&L`;
  })();

  const exitsList = !user || demo ? undefined : paperExits.data;
  const latestExit = exitsList?.[0];
  const exitsSummary = latestExit
    ? `${exitsList.length} closed · latest ${latestExit.symbol} ${signedMoney(latestExit.pnl, 'USD', 2)}`
    : '';
  const exitsTone = latestExit
    ? latestExit.pnl > 0
      ? ink.mint
      : latestExit.pnl < 0
        ? ink.rose
        : ink.textSecondary
    : ink.textSecondary;

  const latestAct = activity.data?.[0];
  const activitySummary = (() => {
    if (activity.isLoading) return 'Loading activity…';
    if (activity.isError) return 'Activity unavailable';
    if (!latestAct) return 'No recent agent activity';
    const label = ACTIVITY_KIND[latestAct.kind] ?? latestAct.kind;
    return `${latestAct.symbol} · ${label}`;
  })();

  const failingChecks = autonomy.data?.checks?.filter((c) => !c.ok).length ?? 0;
  const systemSummary = (() => {
    if (autonomy.isLoading) return 'Checking desk health…';
    if (autonomy.isError || !autonomy.data) {
      return health.isError ? 'Status unavailable' : 'View checks and scanner';
    }
    const word = AUTONOMY_LABEL[autonomy.data.state] ?? autonomy.data.state;
    const checksText =
      failingChecks > 0
        ? `${failingChecks} check${failingChecks === 1 ? '' : 's'} need attention`
        : `${autonomy.data.checks.length} checks ok`;
    return `${word} · ${checksText}`;
  })();
  const systemDot =
    autonomy.data?.state === 'running'
      ? ink.mint
      : autonomy.data?.state === 'blocked'
        ? ink.rose
        : ink.textTertiary;
  const systemSummaryColor =
    autonomy.data && failingChecks === 0 && autonomy.data.state !== 'blocked'
      ? ink.gain
      : autonomy.data?.state === 'blocked' || failingChecks > 0
        ? ink.rose
        : ink.textSecondary;

  const dateLabel = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const disclosures = (
    <View
      style={[
        styles.disclosureGroup,
        { borderTopColor: ink.hairline, borderBottomColor: ink.hairline },
      ]}
    >
      <DisclosureSection
        title="Portfolio"
        summary={portfolioSummary}
        summaryColor={portfolioTone}
        open={Boolean(openSections.portfolio)}
        onToggle={() => toggleSection('portfolio')}
      >
        <View style={styles.sectionBody}>
          <PressScale
            accessibilityRole="button"
            onPress={() => router.push('/positions')}
            containerStyle={styles.inlineLinkWrap}
            style={styles.inlineLink}
          >
            <Text style={[styles.inlineLinkText, { color: ink.accentText }]}>All holdings</Text>
            <ArrowUpRight size={15} color={ink.accentText} />
          </PressScale>
          <EquityChart />
          <TradingModeTile />
        </View>
      </DisclosureSection>

      <DisclosureSection
        title="Decision mix"
        summary={mixSummary}
        open={Boolean(openSections.mix)}
        onToggle={() => toggleSection('mix')}
        divider
      >
        <View style={styles.sectionBody}>
          <AgentDots onPress={() => router.push('/approvals')} />
        </View>
      </DisclosureSection>

      <DisclosureSection
        title="Blocked trades"
        summary={blockedSummary}
        open={Boolean(openSections.blocked)}
        onToggle={() => toggleSection('blocked')}
        divider
      >
        <View style={styles.sectionBody}>
          <Text style={[styles.helperCopy, { color: ink.textSecondary }]}>
            {hasMarks
              ? `${formatMoney(avoided, blockedCur, 2)} avoided losses and ${formatMoney(missed, blockedCur, 2)} missed gains across hypothetical trades. Refusal impact is tracked separately from account P&L.`
              : 'Inspect every trade declined by risk checks alongside its hypothetical ghost P&L.'}
          </Text>
          <PressScale
            accessibilityRole="button"
            onPress={() => router.push('/vetoes')}
            containerStyle={styles.inlineLinkWrap}
            style={styles.inlineLink}
          >
            <Text style={[styles.inlineLinkText, { color: ink.accentText }]}>
              Blocked trades &amp; ghost P&amp;L
            </Text>
            <ArrowUpRight size={15} color={ink.accentText} />
          </PressScale>
        </View>
      </DisclosureSection>

      {exitsList && exitsList.length > 0 ? (
        <DisclosureSection
          title="Recent exits"
          summary={exitsSummary}
          summaryColor={exitsTone}
          open={Boolean(openSections.exits)}
          onToggle={() => toggleSection('exits')}
          divider
        >
          <View style={styles.sectionBody}>
            <ExitNotices />
          </View>
        </DisclosureSection>
      ) : null}

      <DisclosureSection
        title="Recent activity"
        summary={activitySummary}
        open={Boolean(openSections.activity)}
        onToggle={() => toggleSection('activity')}
        divider
      >
        <View style={styles.sectionBody}>
          <RecentActivity
            onLedger={() => router.push('/approvals')}
            onDecision={(id) => router.push(`/decision/${id}`)}
          />
        </View>
      </DisclosureSection>

      <DisclosureSection
        title="System & autonomy"
        summary={systemSummary}
        summaryColor={systemSummaryColor}
        dotColor={systemDot}
        open={Boolean(openSections.system)}
        onToggle={() => toggleSection('system')}
        divider
      >
        <View style={styles.systemBody}>
          <AutonomyTile />
          <AgreementRow />
          <HealthSection />
          <ScannerSection />
        </View>
      </DisclosureSection>
    </View>
  );

  return (
    <SafeAreaView edges={['top']} style={[styles.safe, { backgroundColor: ink.bgCanvas }]}>
      <View style={styles.safe}>
      <Animated.ScrollView
        contentContainerStyle={[styles.scroll, wide && styles.scrollWide]}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        {/* Calm editorial header */}
        <View style={styles.header}>
          <Text style={[styles.date, { color: ink.textSecondary }]} numberOfLines={1}>
            {dateLabel}
          </Text>
          <View style={styles.headerActions}>
            <AutoApprovePill compact />
            {wide ? null : (
              <>
                <PressScale
                  accessibilityRole="button"
                  accessibilityLabel="Toggle appearance"
                  onPress={() => setTheme(dark ? 'light' : 'dark')}
                  haptic="selection"
                  style={[
                    styles.iconButton,
                    {
                      backgroundColor: ink.bgTile,
                      borderColor: ink.hairline,
                    },
                  ]}
                >
                  <ThemeIcon size={18} color={ink.textPrimary} strokeWidth={1.8} />
                </PressScale>
                <PressScale
                  accessibilityRole="button"
                  accessibilityLabel="Open settings"
                  onPress={() => router.push('/settings')}
                  style={[
                    styles.iconButton,
                    {
                      backgroundColor: ink.bgTile,
                      borderColor: ink.hairline,
                    },
                  ]}
                >
                  <Settings size={18} color={ink.textPrimary} strokeWidth={1.8} />
                </PressScale>
              </>
            )}
          </View>
        </View>

        {wide ? null : <ModeBadges />}

        <CircuitBreakerBanner onReviewPositions={() => router.push('/positions')} />

        <View
          onLayout={(e) => {
            coverEnd.value = e.nativeEvent.layout.y + e.nativeEvent.layout.height;
          }}
        >
          <JournalCover
            equity={equityFigure}
            movement={movementFigure}
            scrollY={scrollY}
            onChat={() => router.push('/chat')}
          />
        </View>

        <Columns
          gap={24}
          primary={
            <>
              <MotionReveal delay={50} duration={240} vertical={6}>
                <JournalOverview
                  onApprovals={() => router.push('/approvals')}
                  onPortfolio={() => router.push('/positions')}
                  onAgents={() => router.push('/strategies')}
                />
              </MotionReveal>

              <MotionReveal delay={100} duration={260} vertical={8}>
                <View style={styles.deckSection}>
                  <View style={styles.sectionHeader}>
                    <Text
                      accessibilityRole="header"
                      style={[styles.sectionTitle, { color: ink.textPrimary }]}
                    >
                      Latest decisions
                    </Text>
                    <PressScale
                      accessibilityRole="button"
                      accessibilityLabel="Open full ledger"
                      onPress={() => router.push('/approvals')}
                      style={styles.headerLink}
                    >
                      <Text style={[styles.headerLinkText, { color: ink.accentText }]}>
                        Ledger
                      </Text>
                      <ArrowUpRight size={14} color={ink.accentText} />
                    </PressScale>
                  </View>
                  <DecisionDeck
                    onPick={(id) => router.push(`/pick/${id}`)}
                    onDecision={(id) => router.push(`/decision/${id}`)}
                    onLedger={() => router.push('/approvals')}
                  />
                </View>
              </MotionReveal>

              {wide ? null : disclosures}
            </>
          }
          evidence={wide ? disclosures : null}
        />
      </Animated.ScrollView>
      {equityFigure ? (
        // A visual echo of the cover; screen readers already have the value.
        <Animated.View
          pointerEvents="none"
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.compact,
            { backgroundColor: ink.bgCanvas, borderBottomColor: ink.hairline },
            compact,
          ]}
        >
          <Text style={[styles.compactTitle, { color: ink.textPrimary }]}>Journal</Text>
          <RollingNumber
            text={equityFigure.text}
            value={equityFigure.value}
            style={[styles.compactValue, { color: ink.textPrimary }]}
          />
        </Animated.View>
      ) : null}
      </View>
    </SafeAreaView>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Hairline collapsible disclosure row
// ─────────────────────────────────────────────────────────────────────

function DisclosureSection({
  title,
  summary,
  summaryColor,
  dotColor,
  open,
  onToggle,
  divider = false,
  children,
}: {
  title: string;
  summary: string;
  summaryColor?: string;
  dotColor?: string;
  open: boolean;
  onToggle: () => void;
  divider?: boolean;
  children: ReactNode;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const turn = useSharedValue(open ? 180 : 0);

  useEffect(() => {
    turn.value = reduced === false ? withTiming(open ? 180 : 0, { duration: 200 }) : open ? 180 : 0;
  }, [open, reduced, turn]);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));

  return (
    <Animated.View
      layout={reduced === false ? layoutShift : undefined}
      style={
        divider ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline } : undefined
      }
    >
      <PressScale
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}. ${summary}. ${open ? 'Collapse' : 'Expand'}`}
        onPress={onToggle}
        haptic="selection"
        style={styles.disclosureTrigger}
      >
        <View style={styles.disclosureCopy}>
          <Text style={[styles.disclosureTitle, { color: ink.textPrimary }]}>{title}</Text>
          <View style={styles.disclosureSummaryRow}>
            {dotColor ? <View style={[styles.summaryDot, { backgroundColor: dotColor }]} /> : null}
            <Text
              style={[
                styles.disclosureSummary,
                { color: summaryColor ?? ink.textSecondary },
              ]}
              numberOfLines={1}
            >
              {summary}
            </Text>
          </View>
        </View>
        <Animated.View style={chevron}>
          <ChevronDown size={18} color={ink.textTertiary} strokeWidth={1.8} />
        </Animated.View>
      </PressScale>
      {open ? (
        <Animated.View
          entering={reduced === false ? expandIn : undefined}
          exiting={reduced === false ? collapseOut : undefined}
          style={styles.disclosureContent}
        >
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Unboxed secondary rows inside System & autonomy disclosure
// ─────────────────────────────────────────────────────────────────────

function AgreementRow() {
  const router = useRouter();
  const ink = useInk();
  const { data, isLoading } = useReviewAgreement(30);
  if (isLoading || !data || data.totalReviewed === 0) return null;

  const pct = Math.round(data.agreementPct);
  const toneColor = pct >= 65 ? ink.mint : pct >= 45 ? ink.textPrimary : ink.rose;

  return (
    <PressScale
      onPress={() => router.push('/calibration')}
      accessibilityRole="button"
      accessibilityLabel="Open the calibration scorecard"
      style={[styles.subSection, styles.agreementRow, { borderTopColor: ink.hairline }]}
    >
      <View style={styles.agreementCopy}>
        <Text style={[styles.subLabel, { color: ink.textTertiary }]}>
          REVIEW AGREEMENT · 30D
        </Text>
        <Text style={[styles.helperCopy, { color: ink.textSecondary }]}>
          Across {data.totalReviewed} review{data.totalReviewed === 1 ? '' : 's'}
        </Text>
      </View>
      <Text style={[styles.agreementPct, { color: toneColor }]}>{pct}%</Text>
    </PressScale>
  );
}

function HealthSection() {
  const ink = useInk();
  const { data, isLoading, isError } = useHealthFull();

  return (
    <View style={[styles.subSection, { borderTopColor: ink.hairline }]}>
      <Text style={[styles.subLabel, { color: ink.textTertiary }]}>SYSTEM CHECKS</Text>
      {isLoading || isError || !data ? (
        <Text style={[styles.helperCopy, { color: ink.textSecondary }]}>
          {isLoading ? 'Loading checks…' : 'System checks unavailable'}
        </Text>
      ) : (
        <View style={styles.healthGrid}>
          <View style={styles.healthCell}>
            <HealthCell label="COUNCIL" h={data.council} />
          </View>
          <View style={styles.healthCell}>
            <HealthCell label="APPROVALS" h={data.approvals} />
          </View>
          <View style={styles.healthCell}>
            <HealthCell label="BROKER" h={data.broker} />
          </View>
          <View style={styles.healthCell}>
            <HealthCell label="RECONCILER" h={data.reconciler} />
          </View>
          <View style={styles.healthFull}>
            <HealthCell label="LLM COST" h={data.llmCost} />
          </View>
        </View>
      )}
    </View>
  );
}

function HealthCell({ label, h }: { label: string; h: ComponentHealth }) {
  const ink = useInk();
  const healthy = label === 'BROKER' || label === 'RECONCILER' ? ink.mint : ink.gain;
  const color = h.status === 'ok' ? healthy
    : h.status === 'warning' ? ink.warning
    : h.status === 'danger' ? ink.rose : ink.textTertiary;
  return (
    <MotionReveal vertical={4} duration={180} key={h.status}>
      <View style={styles.healthSignal} accessibilityLabel={label + ', ' + h.status + ', ' + h.label}>
        <Text style={[styles.healthLabel, { color }]}>
          ● {label}
        </Text>
        <Text style={[styles.helperCopy, { color: ink.textSecondary }]}>{h.label}</Text>
      </View>
    </MotionReveal>
  );
}

function ScannerSection() {
  const ink = useInk();
  const { data, isLoading } = useScannerStatus();

  return (
    <View style={[styles.subSection, { borderTopColor: ink.hairline }]}>
      <Text style={[styles.subLabel, { color: ink.textTertiary }]}>SCANNER</Text>
      {isLoading || !data ? (
        <View style={styles.skeletonGroup}>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </View>
      ) : !data.schedulerEnabled ? (
        <Text style={[styles.helperCopy, { color: ink.textTertiary }]}>
          Off · set COUNCIL_SCHEDULER_ENABLED=1 to arm the scheduler.
        </Text>
      ) : !data.triggerLoopArmed ? (
        <Text style={[styles.helperCopy, { color: ink.textTertiary }]}>
          {data.scannerEnabledFlag
            ? 'SCANNER_ENABLED=1 but Alpaca data keys are missing — not started.'
            : 'Baseline sweep only · set SCANNER_ENABLED=1 to scan between sweeps.'}
        </Text>
      ) : data.signals.length === 0 ? (
        <Text style={[styles.helperCopy, { color: ink.textSecondary }]}>
          Watching {data.watchlistSize} symbol{data.watchlistSize === 1 ? '' : 's'} · no triggers
          right now.
        </Text>
      ) : (
        <View style={styles.signalList}>
          {data.signals.slice(0, 4).map((s: ScanSignalDto, i: number) => (
            <View key={`${s.symbol}-${s.rule}-${i}`} style={styles.signalRow}>
              <Text style={[styles.signalSymbol, { color: ink.textPrimary }]}>{s.symbol}</Text>
              <DirectionPill
                label={s.direction === 'bullish' ? 'BULL' : 'BEAR'}
                tone={s.direction === 'bullish' ? 'mint' : 'rose'}
              />
              <Text
                style={[styles.signalRule, { color: ink.textSecondary }]}
                numberOfLines={1}
              >
                {s.rule.replace(/_/g, ' ')}
              </Text>
            </View>
          ))}
          {data.signals.length > 4 ? (
            <Text style={[styles.moreText, { color: ink.textTertiary }]}>
              +{data.signals.length - 4} more
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  compact: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  compactTitle: { fontFamily: 'Newsreader', fontSize: 20 },
  compactValue: { fontFamily: 'Figtree', fontSize: 17, lineHeight: 22, fontWeight: '600' },
  scroll: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 120,
    gap: 18,
  },
  scrollWide: {
    paddingHorizontal: 28,
    paddingTop: 12,
    gap: 24,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 44,
  },
  date: {
    flex: 1,
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    letterSpacing: 0.2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deckSection: { gap: 12 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionTitle: {
    fontFamily: 'Newsreader',
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.6,
  },
  headerLink: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingLeft: 8,
  },
  headerLinkText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  disclosureGroup: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  disclosureTrigger: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 14,
  },
  disclosureCopy: { flex: 1, gap: 3 },
  disclosureTitle: {
    fontFamily: 'Figtree',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  disclosureSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryDot: { width: 6, height: 6, borderRadius: 3 },
  disclosureSummary: {
    flex: 1,
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  disclosureContent: { paddingBottom: 18 },
  sectionBody: { gap: 12 },
  systemBody: { gap: 12 },
  inlineLinkWrap: {
    alignSelf: 'flex-start',
  },
  inlineLink: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  inlineLinkText: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  helperCopy: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
  },
  subSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 14,
    gap: 10,
  },
  subLabel: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.7,
  },
  agreementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  agreementCopy: { flex: 1, gap: 2 },
  agreementPct: {
    fontFamily: 'Figtree',
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  healthSignal: { gap: 4 },
  healthLabel: { fontFamily: 'Figtree', fontSize: 12, fontWeight: '600', letterSpacing: 0.8 },
  healthGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  healthCell: { width: '50%', paddingRight: 8 },
  healthFull: { width: '100%' },
  skeletonGroup: { gap: 8 },
  signalList: { gap: 8 },
  signalRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  signalSymbol: {
    width: 48,
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  signalRule: { flex: 1, fontFamily: 'Figtree', fontSize: 12, lineHeight: 16 },
  moreText: { fontFamily: 'Figtree', fontSize: 11, lineHeight: 14 },
});
