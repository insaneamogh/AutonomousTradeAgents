import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, ShieldAlert } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { TimelineEventDto } from '@app/shared-types';
import { EmptyState, ErrorState, Skeleton } from '@app/ui';

import { Columns } from '@/components/Columns';
import { MotionReveal } from '@/components/MotionReveal';
import { Tile } from '@/components/bento';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import {
  ExecutionProgress,
  LimitComparisonCard,
  extractLimitComparison,
} from '@/components/daybook/DecisionMotion';
import { ContractFunnel } from '@/components/daybook/Funnels';
import { InputCoverage } from '@/components/daybook/InputCoverage';
import { PressScale } from '@/components/daybook/MotionPrimitives';
import { DecisionPaper, paperTones } from '@/components/daybook/DecisionPaper';
import { instrument } from '@/components/daybook/companies';
import { useInk, useIsDark } from '@/components/daybook/style';
import { useDecisionTimeline } from '@/hooks/useDecisionTimeline';
import { useFunnel } from '@/hooks/useFunnel';
import { riskVerdict } from '@/lib/decisionMotion';
import {
  decisionEvidence,
  decisionText,
  eventTitle,
  fitReasons,
  strategyLabel,
} from '@/lib/decisionText';
import { goBack } from '@/lib/navigation';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  approved: 'Approved',
  declined: 'Passed',
  expired: 'Expired',
  vetoed: 'Vetoed',
  filled: 'Filled',
  closed: 'Closed',
  hold: 'Hold',
};

function safeData(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Formats an ISO timestamp with both calendar date and compact relative age,
 * e.g. "Sep 11, 2026 · 100d ago" or "Today · 2h ago". Guards invalid dates.
 */
function formatEventDate(at: string): string {
  try {
    const d = new Date(at);
    const ms = d.getTime();
    if (!Number.isFinite(ms)) return '';
    const now = new Date();
    const isToday =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const datePart = isToday
      ? 'Today'
      : new Intl.DateTimeFormat(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }).format(d);
    const diffMs = now.getTime() - ms;
    if (diffMs < 0) return datePart;
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return `${datePart} · just now`;
    if (mins < 60) return `${datePart} · ${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${datePart} · ${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${datePart} · ${days}d ago`;
  } catch {
    return '';
  }
}

function resolveHeroHeadline({
  statusKey,
  hasVeto,
  hasFill,
}: {
  statusKey: string;
  hasVeto: boolean;
  hasFill: boolean;
}): string {
  if (hasVeto || statusKey === 'vetoed') return 'Why the agent stopped';
  if (statusKey === 'closed') return 'Closed trade';
  if (statusKey === 'filled' || hasFill) return 'Filled trade';
  if (statusKey === 'approved') return 'Approved trade';
  if (statusKey === 'hold') return 'Trade held';
  if (statusKey === 'pending') return 'Pending decision';
  return 'Decision history';
}

export default function DecisionBiographyScreen() {
  const { id: rawId } = useLocalSearchParams<{ id?: string | string[] }>();
  const id = (Array.isArray(rawId) ? rawId[0] : rawId) ?? null;
  const router = useRouter();
  const ink = useInk();
  const dark = useIsDark();
  const heroPaper = paperTones[dark ? 'dark' : 'light'].blue;
  const { data, isLoading, isError, error, refetch } = useDecisionTimeline(id);
  // request() throws with a status; a 404 means the decision is gone, anything else is a failure.
  const status = (error as { status?: number } | null)?.status;
  const events: TimelineEventDto[] = Array.isArray(data?.events)
    ? data.events
        .filter((e): e is TimelineEventDto => e != null && typeof e === 'object')
        .map((e) => ({ ...e, data: safeData(e.data) }))
    : [];
  const symbol = typeof data?.symbol === 'string' && data.symbol ? data.symbol : '—';
  const company = instrument(symbol).company;
  const statusKey = typeof data?.status === 'string' && data.status ? data.status : 'unknown';
  const veto = data ? riskVerdict(events) : undefined;
  const hasVeto = Boolean(veto) || statusKey === 'vetoed';
  const hasFill = events.some((e) => e.kind === 'filled');
  const heroHeadline = resolveHeroHeadline({ statusKey, hasVeto, hasFill });
  const statusLabel =
    hasVeto && statusKey !== 'vetoed'
      ? 'Blocked'
      : STATUS_LABEL[statusKey] ??
        (statusKey === 'unknown'
          ? 'Decision'
          : statusKey.charAt(0).toUpperCase() + statusKey.slice(1));
  const heroAt =
    veto?.at ??
    events[events.length - 1]?.at ??
    events[0]?.at ??
    '';
  const heroDate = heroAt ? formatEventDate(heroAt) : '';
  const vetoRule =
    typeof veto?.data?.vetoRule === 'string' ? strategyLabel(veto.data.vetoRule) : null;
  const limitComparison = veto ? extractLimitComparison(veto.detail) : null;
  const notFound = !id || status === 404 || (!isLoading && !isError && !data);

  const heroCard = data ? (
    <MotionReveal duration={240} vertical={6}>
      <View style={[styles.heroCard, { borderColor: heroPaper.border }]}>
        <DecisionPaper tone="blue" />
        <View style={styles.heroTopRow}>
          <CompanyLogo symbol={symbol} size={44} />
          <View style={styles.heroIdentity}>
            <Text numberOfLines={1} style={[styles.heroName, { color: heroPaper.ink }]}>
              {company?.name ?? symbol}
            </Text>
            <Text numberOfLines={1} style={[styles.heroMeta, { color: heroPaper.muted }]}>
              {[company ? symbol : null, heroDate || null].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <View
            style={[
              styles.statusPill,
              { backgroundColor: heroPaper.badgeBg, borderColor: heroPaper.border },
            ]}
          >
            {hasVeto ? <ShieldAlert size={13} color={heroPaper.badgeInk} strokeWidth={2.2} /> : null}
            <Text style={[styles.statusPillText, { color: heroPaper.badgeInk }]}>{statusLabel}</Text>
          </View>
        </View>

        <Text style={[styles.heroHeadline, { color: heroPaper.ink }]}>{heroHeadline}</Text>

        {hasVeto ? (
          <View style={styles.vetoBlock}>
            {vetoRule ? (
              <View
                style={[
                  styles.ruleChip,
                  { backgroundColor: heroPaper.badgeBg, borderColor: heroPaper.border },
                ]}
              >
                <Text style={[styles.ruleChipText, { color: heroPaper.badgeInk }]}>{vetoRule}</Text>
              </View>
            ) : null}
            {veto?.detail ? (
              <Text style={[styles.heroBody, { color: heroPaper.muted }]}>
                {decisionText(veto.detail)}
              </Text>
            ) : null}
          </View>
        ) : (
          <Text style={[styles.heroBody, { color: heroPaper.muted }]}>
            {events.length > 0
              ? `Decision history · ${events.length} recorded step${events.length === 1 ? '' : 's'}`
              : 'Decision history'}
          </Text>
        )}
      </View>
    </MotionReveal>
  ) : null;

  return (
    <SafeAreaView edges={['top']} style={[styles.safe, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <PressScale
          onPress={() => goBack(router)}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          haptic="light"
          containerStyle={styles.backWrap}
          style={styles.backBtn}
        >
          <ChevronLeft size={18} color={ink.textSecondary} strokeWidth={2} />
          <Text style={[styles.backLabel, { color: ink.textSecondary }]}>Back</Text>
        </PressScale>

        {isLoading ? (
          <View style={styles.skeletonStack}>
            <Skeleton className="h-40 w-full rounded-[24px]" />
            <Skeleton className="h-24 w-full rounded-[20px]" />
            <Skeleton className="h-24 w-full rounded-[20px]" />
          </View>
        ) : isError && !notFound ? (
          <Tile testID="decision-error">
            <ErrorState
              title="Couldn't load this trade"
              description="The agent server isn't reachable. Try again in a moment."
              onRetry={() => refetch()}
            />
          </Tile>
        ) : notFound || !data ? (
          <Tile testID="decision-not-found">
            <EmptyState
              title="Decision not found"
              description="It may predate the audit upgrade, or it was removed."
            />
          </Tile>
        ) : (
          <>
            {heroCard}
            <Columns
              evidenceFirstWhenStacked
              primary={
                <View style={styles.timelineSection}>
                  <Text style={[styles.sectionEyebrow, { color: ink.textTertiary }]}>
                    TIMELINE
                  </Text>
                  <View>
                    {events.map((e, i) => (
                      <MotionReveal
                        key={`${e.kind ?? 'event'}-${i}`}
                        duration={220}
                        delay={Math.min(i, 6) * 40}
                      >
                        <EventRow e={e} isLast={i === events.length - 1} />
                      </MotionReveal>
                    ))}
                  </View>
                </View>
              }
              evidence={
                limitComparison || events.some((e) => e.kind === 'filled' || e.kind === 'order_submitted') ? (
                  <View style={styles.evidenceStack}>
                    {limitComparison ? <LimitComparisonCard comparison={limitComparison} /> : null}
                    <ExecutionProgress events={events} />
                    <DecisionFunnel decisionId={data.decisionId} />
                  </View>
                ) : (
                  <DecisionFunnel decisionId={data.decisionId} />
                )
              }
            />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/**
 * The contract funnel for this one run, read from the window aggregate's
 * `recent` list (there is no per-decision endpoint). That list is bounded, so
 * an older decision, or any equity one, legitimately has no match: render
 * nothing rather than an empty card.
 */
function DecisionFunnel({ decisionId }: { decisionId: string | undefined }) {
  const funnel = useFunnel(30);
  if (!decisionId || !Array.isArray(funnel.data?.recent)) return null;
  const run = funnel.data.recent.find((r) => r?.decisionId === decisionId);
  if (!run || !Array.isArray(run.stages)) return null;
  return (
    <ContractFunnel
      stages={run.stages}
      rejectionReason={run.rejectionReason}
      rejectionStage={run.rejectionStage}
      symbol={run.symbol}
      selectedOcc={run.selectedOcc}
    />
  );
}

function EventRow({ e, isLast }: { e: TimelineEventDto; isLast: boolean }) {
  const ink = useInk();
  const eventData = safeData(e.data);
  const reasons = fitReasons(
    typeof eventData.selectorRationale === 'string' ? eventData.selectorRationale : null,
  );
  const vetoed = e.kind === 'risk_verdict' && eventData.approved === false;
  const filled = e.kind === 'filled';
  const pnl =
    typeof eventData.realizedPnl === 'number' && Number.isFinite(eventData.realizedPnl)
      ? eventData.realizedPnl
      : null;
  const stamp = e.at ? formatEventDate(e.at) : '';
  const routed = Array.isArray(eventData.analystSubset)
    ? eventData.analystSubset.filter((role): role is string => typeof role === 'string')
    : [];
  const quantitative = eventData.councilMode === 'quant' || eventData.councilMode === 'hybrid';
  const review = typeof eventData.entryReviewStatus === 'string' ? eventData.entryReviewStatus : '';
  const reviewReason = typeof eventData.entryReviewReason === 'string' ? decisionText(eventData.entryReviewReason) : '';
  const routerNote = typeof eventData.routerRationale === 'string' ? decisionText(eventData.routerRationale) : '';
  const analysts =
    e.kind === 'proposed' && Array.isArray(eventData.analysts)
      ? eventData.analysts.filter(
          (a): a is Record<string, unknown> => a != null && typeof a === 'object',
        )
      : [];
  const dotColor = vetoed ? ink.rose : filled ? ink.mint : ink.accentPrimary;
  const titleColor = vetoed
    ? ink.rose
    : pnl != null
      ? pnl >= 0
        ? ink.mint
        : ink.rose
      : ink.textPrimary;

  return (
    <View style={styles.eventRow}>
      <View style={styles.rail}>
        <View
          style={[
            styles.dot,
            {
              backgroundColor: dotColor,
              borderColor: ink.bgCanvas,
            },
          ]}
        />
        {!isLast ? (
          <View style={[styles.connector, { backgroundColor: ink.hairline }]} />
        ) : null}
      </View>

      <View
        style={[
          styles.eventBody,
          !isLast && {
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: ink.hairline,
          },
        ]}
      >
        <View style={styles.eventHeader}>
          <Text style={[styles.eventTitle, { color: titleColor }]}>
            {eventTitle(e.title ?? '', e.detail)}
          </Text>
          {stamp ? (
            <Text style={[styles.eventStamp, { color: ink.textTertiary }]}>{stamp}</Text>
          ) : null}
        </View>

        {e.detail ? (
          <Text style={[styles.eventDetail, { color: ink.textSecondary }]}>
            {decisionText(e.detail)}
          </Text>
        ) : null}

        {typeof eventData.decisionSource === 'string' ? (
          <Text style={[styles.eventEvidence, { color: ink.textSecondary }]}>
            {decisionEvidence(eventData)}
          </Text>
        ) : null}

        <InputCoverage data={eventData} />

        {typeof eventData.selectedStrategy === 'string' ? (
          <View style={[styles.strategyBlock, { backgroundColor: ink.bgTileInset }]}>
            <Text style={[styles.strategyHeading, { color: ink.textPrimary }]}>
              Strategy fit ·{' '}
              {reasons.length > 1 ? reasons[0] : strategyLabel(eventData.selectedStrategy)}
            </Text>
            {reasons.slice(reasons.length > 1 ? 1 : 0).map((reason, index) => (
              <Text key={index} style={[styles.strategyReason, { color: ink.textSecondary }]}>
                • {reason}
              </Text>
            ))}
          </View>
        ) : null}

        {e.kind === 'proposed' && (
          <MotionReveal duration={200} vertical={4}>
            <View style={[styles.strategyBlock, { backgroundColor: ink.bgTileInset }]}>
              <Text style={[styles.strategyHeading, { color: ink.textPrimary }]}>
                {review ? 'Entry review · ' + strategyLabel(review) : quantitative ? 'Quantitative screening' : 'Router'}
                {typeof eventData.regime === 'string' && eventData.regime ? ' · ' + strategyLabel(eventData.regime) : ''}
              </Text>
              {!!reviewReason && (
                <Text style={[styles.strategyReason, { color: ink.textPrimary }]}>{reviewReason}</Text>
              )}
              {!!routerNote && (
                <Text style={[styles.strategyReason, { color: ink.textSecondary }]}>Router · {routerNote}</Text>
              )}
              {routed.length > 0 && (
                <Text style={[styles.strategyReason, { color: ink.textSecondary }]}>
                  Selected · {routed.map(strategyLabel).join(' · ')}
                </Text>
              )}
              {!review && !routerNote && !analysts.length && (
                <Text style={[styles.strategyReason, { color: ink.textSecondary }]}>
                  {quantitative ? 'Rule-based screen. No separate analyst reports recorded.' : 'No analyst reports recorded.'}
                </Text>
              )}
            </View>
          </MotionReveal>
        )}
        {analysts.length > 0 ? (
          <View style={styles.analystList}>
            {analysts.map((a, idx) => {
              const role = typeof a.role === 'string' && a.role ? a.role : 'Analyst';
              return (
                <View
                  key={`${role}-${idx}`}
                  style={[
                    styles.analystRow,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: ink.hairline,
                    },
                  ]}
                >
                  <View style={styles.analystTop}>
                    <Text style={[styles.analystRole, { color: ink.textTertiary }]}>{strategyLabel(role)} analyst</Text>
                    <Text style={[styles.analystScore, { color: a.decision === 'VETO' ? ink.rose : a.decision === 'APPROVE' ? ink.mint : ink.textPrimary }]}>
                      {a.decision === 'VETO' ? 'Veto · ' : a.decision === 'APPROVE' ? 'Approve · ' : ''}
                      {typeof a.score === 'number' && Number.isFinite(a.score)
                        ? Math.round(a.score)
                        : 'Unscored'}
                    </Text>
                  </View>
                  <Text style={[styles.analystThesis, { color: ink.textSecondary }]}>
                    {typeof a.thesis === 'string' ? decisionText(a.thesis) : ''}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}

        {vetoed && typeof eventData.vetoRule === 'string' ? (
          <Text style={[styles.vetoRuleText, { color: ink.rose }]}>
            Rule: {strategyLabel(eventData.vetoRule)}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 120,
    paddingTop: 10,
    gap: 18,
  },
  backWrap: { alignSelf: 'flex-start' },
  backBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingRight: 12,
  },
  backLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
  },
  skeletonStack: { gap: 12 },
  heroCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 14,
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
  heroMeta: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  statusPillText: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  heroHeadline: {
    fontFamily: 'Newsreader',
    fontSize: 32,
    lineHeight: 36,
    letterSpacing: -0.9,
    paddingTop: 2,
  },
  vetoBlock: { gap: 10 },
  ruleChip: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  ruleChipText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  heroBody: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 22,
  },
  evidenceStack: { gap: 12 },
  timelineSection: { gap: 10 },
  sectionEyebrow: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.9,
  },
  eventRow: {
    flexDirection: 'row',
    gap: 14,
  },
  rail: {
    width: 14,
    alignItems: 'center',
  },
  dot: {
    marginTop: 18,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
  },
  connector: {
    width: StyleSheet.hairlineWidth,
    flex: 1,
    marginTop: 4,
  },
  eventBody: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 14,
    gap: 6,
  },
  eventHeader: {
    gap: 2,
  },
  eventTitle: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  eventStamp: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  eventDetail: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
  },
  eventEvidence: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  strategyBlock: {
    borderRadius: 14,
    padding: 12,
    marginTop: 2,
    gap: 4,
  },
  strategyHeading: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  strategyReason: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  analystList: {
    marginTop: 2,
  },
  analystRow: {
    paddingVertical: 8,
    gap: 3,
  },
  analystTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  analystRole: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  analystScore: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  analystThesis: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
  },
  vetoRuleText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
});
