import { goBack } from '@/lib/navigation';
import { InputCoverage } from '@/components/daybook/InputCoverage';
import { decisionEvidence, decisionText, eventTitle, fitReasons, strategyLabel } from '@/lib/decisionText';
import { ExecutionProgress, RiskExplanation } from '@/components/daybook/DecisionMotion';
import { riskVerdict } from '@/lib/decisionMotion';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { Paper } from '@/components/daybook/Paper';
import { Columns } from '@/components/Columns';
import { ContractFunnel } from '@/components/daybook/Funnels';
import { useFunnel } from '@/hooks/useFunnel';
import { MotionReveal } from '@/components/MotionReveal';
//
// Every closed (or vetoed, or pending) trade as a story: proposed →
// risk verdict → your decision → fills → close → grade. Pure read view
// over /api/v1/decisions/{id}/timeline.

import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import type { TimelineEventDto } from '@app/shared-types';
import { EmptyState, ErrorState, Skeleton, cn, formatRelative } from '@app/ui';

import { DirectionPill, HeroHeadline, HeroSub, Tile } from '@/components/bento';
import { useDecisionTimeline } from '@/hooks/useDecisionTimeline';

const STATUS_PILL: Record<string, { label: string; tone: 'mint' | 'rose' | 'muted' }> = {
  pending: { label: 'PENDING', tone: 'muted' },
  approved: { label: 'APPROVED', tone: 'mint' },
  declined: { label: 'PASSED', tone: 'muted' },
  expired: { label: 'EXPIRED', tone: 'muted' },
  vetoed: { label: 'VETOED', tone: 'rose' },
  closed: { label: 'CLOSED', tone: 'mint' },
};

export default function DecisionBiographyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { data, isLoading, isError, error, refetch } = useDecisionTimeline(id ?? null);
  // request() throws with a status; a 404 means the decision is gone, anything else is a failure.
  const status = (error as { status?: number } | null)?.status;
  const veto = data ? riskVerdict(data.events) : undefined;
  const notFound = !id || status === 404 || (!isLoading && !isError && !data);

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView contentContainerClassName="px-5 pb-16 pt-4 gap-4">
        <Pressable
          onPress={() => goBack(router)}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          className="min-h-[44px] justify-center"
        >
          <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
            ← Back
          </Text>
        </Pressable>

        {isLoading ? (
          <View className="gap-3">
            <Skeleton className="h-9 w-32" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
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
            <Tile className="flex-row flex-wrap items-center gap-3 overflow-hidden">
              <Paper tone="blue" />
              <CompanyLogo symbol={data.symbol} size={44} />
              <View className="flex-1">
                <HeroHeadline>{data.symbol}</HeroHeadline>
                <HeroSub>Decision history</HeroSub>
              </View>
              <DirectionPill
                label={STATUS_PILL[data.status]?.label ?? data.status.toUpperCase()}
                tone={STATUS_PILL[data.status]?.tone ?? 'muted'}
              />
            </Tile>
            <Columns
              evidenceFirstWhenStacked
              primary={
                <View className="gap-0">
                  {data.events.map((e, i) => (
                    <MotionReveal key={`${e.kind}-${i}`} duration={220} delay={Math.min(i, 6) * 40}>
                      <EventRow e={e} isLast={i === data.events.length - 1} />
                    </MotionReveal>
                  ))}
                </View>
              }
              evidence={
                <>
                  {veto && <RiskExplanation symbol={data.symbol} verdict={veto} />}
                  <ExecutionProgress events={data.events} />
                  <DecisionFunnel decisionId={data.decisionId} />
                </>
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
  const run = funnel.data?.recent.find((r) => r.decisionId === decisionId);
  if (!run) return null;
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

const KIND_TONE: Record<string, 'mint' | 'rose' | 'default'> = {
  proposed: 'default',
  risk_verdict: 'default',
  user_decision: 'default',
  order_submitted: 'default',
  filled: 'mint',
  closed: 'default',
  review_grade: 'default',
  reflection: 'default',
  ghost: 'default',
};

function EventRow({ e, isLast }: { e: TimelineEventDto; isLast: boolean }) {
  const reasons = fitReasons(typeof e.data.selectorRationale === 'string' ? e.data.selectorRationale : null);
  const vetoed = e.kind === 'risk_verdict' && e.data.approved === false;
  const pnl = typeof e.data.realizedPnl === 'number' ? e.data.realizedPnl : null;
  const dotTone = vetoed
    ? 'bg-rose dark:bg-rose-dark'
    : KIND_TONE[e.kind] === 'mint'
      ? 'bg-mint dark:bg-mint-dark'
      : 'bg-text-tertiary dark:bg-text-tertiary-dark';

  return (
    <View className="flex-row gap-3">
      <View className="w-4 items-center">
        <View className={cn('mt-2 h-2.5 w-2.5 rounded-full', dotTone)} />
        {!isLast && <View className="w-[1.5px] flex-1 bg-hairline dark:bg-hairline-dark" />}
      </View>
      <Tile className="mb-3 flex-1 gap-1.5">
        <View className="flex-row items-baseline justify-between gap-2">
          <Text
            className={cn(
              'flex-1 text-[14px] font-medium',
              vetoed
                ? 'text-rose dark:text-rose-dark'
                : pnl != null
                  ? pnl >= 0
                    ? 'text-mint dark:text-mint-dark'
                    : 'text-rose dark:text-rose-dark'
                  : 'text-text-primary dark:text-text-primary-dark',
            )}
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {eventTitle(e.title, e.detail)}
          </Text>
          {e.at && (
            <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
              {formatRelative(e.at)}
            </Text>
          )}
        </View>
        {e.detail ? (
          <Text className="font-sans text-[14px] leading-[19px] text-text-secondary dark:text-text-secondary-dark">
            {decisionText(e.detail)}
          </Text>
        ) : null}
        {typeof e.data.decisionSource === 'string' && (
          <Text className="text-[13px] text-text-secondary dark:text-text-secondary-dark">{decisionEvidence(e.data)}</Text>
        )}
        <InputCoverage data={e.data} />
        {typeof e.data.selectedStrategy === 'string' && (
          <View className="gap-1 py-2">
            <Text className="font-sans font-medium text-text-primary dark:text-text-primary-dark">
              Strategy fit · {reasons.length > 1 ? reasons[0] : strategyLabel(e.data.selectedStrategy)}
            </Text>
            {reasons.slice(reasons.length > 1 ? 1 : 0).map((reason, index) => (
              <Text key={index} className="font-sans text-text-secondary dark:text-text-secondary-dark">• {reason}</Text>
            ))}
          </View>
        )}
        {e.kind === 'proposed' && Array.isArray(e.data.analysts) && (
          <View className="mt-1 gap-1">
            {(e.data.analysts as Array<Record<string, unknown>>).map((a) => (
              <View key={String(a.role)} className="gap-1 py-2">
                <View className="flex-row items-center justify-between">
                  <Text className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark">
                    {String(a.role)}
                  </Text>
                  <Text
                    className="font-sans text-[14px] font-medium text-text-primary dark:text-text-primary-dark"
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {typeof a.score === 'number' ? Math.round(a.score) : '—'}
                  </Text>
                </View>
                <Text className="font-sans text-[14px] leading-[20px] text-text-secondary dark:text-text-secondary-dark">
                  {typeof a.thesis === 'string' ? decisionText(a.thesis) : ''}
                </Text>
              </View>
            ))}
          </View>
        )}
        {vetoed && typeof e.data.vetoRule === 'string' ? (
          <Text className="font-sans text-[13px] font-medium text-rose dark:text-rose-dark">
            Rule: {strategyLabel(e.data.vetoRule)}
          </Text>
        ) : null}
      </Tile>
    </View>
  );
}
