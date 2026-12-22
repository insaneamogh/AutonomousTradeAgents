import { goBack } from '@/lib/navigation';
import { decisionText, strategyLabel } from '@/lib/decisionText';
import { AgentCases } from '@/components/daybook/DecisionMotion';
import { useApprovalWindow } from '@/hooks/useApprovalWindow';
import { useDecisionTimeline } from '@/hooks/useDecisionTimeline';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { MotionReveal } from '@/components/MotionReveal';
import { Paper } from '@/components/daybook/Paper';
import { Columns } from '@/components/Columns';
import { useTradingMode } from '@/hooks/useTradingMode';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import type { ApprovalProposalDto, DecisionResponse, ExitMode } from '@app/shared-types';
import { EmptyState, ErrorState, cn } from '@app/ui';

import {
  BentoQuiet,
  DirectionPill,
  HeroHeadline,
  HeroSub,
  Tile,
  TileLabel,
  levelLabel,
} from '@/components/bento';
import { useInk } from '@/components/daybook/style';
import { OrderButton } from '@/components/daybook/OrderButton';
import { Sheet } from '@/components/daybook/Sheet';
import { haptic } from '@app/ui/press';
import { approvePhase } from '@/lib/orderState';
import { useDecideApproval, usePendingApprovals } from '@/hooks/useApprovals';
import { useBrokerConnections } from '@/hooks/useBrokerConnections';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { PressScale } from '@app/ui/press';

/** ISO 8601 date ("2026-10-16") -> "Oct 16" for a compact contract label. */
function formatExpiry(iso: string): string {
  if (!iso) return '—';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

const FLAG_COPY: Record<string, string> = {
  wash_sale_warning: 'IRS wash-sale risk on this name',
  sector_unknown: 'Sector classification missing',
};

export default function PickDetailScreen() {
  const { id: rawId } = useLocalSearchParams<{ id?: string | string[] }>();
  const id = (Array.isArray(rawId) ? rawId[0] : rawId) ?? undefined;
  const router = useRouter();
  const ink = useInk();
  const { height } = useWindowDimensions();
  const { data: pending, isError, isLoading, refetch } = usePendingApprovals();
  const { data: connections } = useBrokerConnections();
  const decide = useDecideApproval();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exitMode, setExitMode] = useState<ExitMode>('agent');
  const isDemo = useIsDemoSession();

  const [feedback, setFeedback] = useState<string | null>(null);
  const [result, setResult] = useState<DecisionResponse | null>(null);
  const [reviewed, setReviewed] = useState<ApprovalProposalDto>();
  const [reviewAgain, setReviewAgain] = useState(false);
  const mode = useTradingMode();
  const connected = (Array.isArray(connections) ? connections : []).filter((c) => c?.status === 'active');
  const brokerLabel =
    connected.map((c) => `${c.broker} (${c.isPaper ? 'paper' : 'live'})`).join(', ') ||
    'No verified connection';
  const pendingList = Array.isArray(pending) ? pending : [];
  const current = id ? pendingList.find((x) => x?.id === id) : undefined;
  const p = current ?? (id && reviewed?.id === id ? reviewed : undefined);
  const window = useApprovalWindow(p?.expiresAt);
  const archiveId = p?.decisionId ?? null;
  const timeline = useDecisionTimeline(window.closed || !current ? archiveId : null);
  const expired = timeline.data?.status === 'expired';
  const riskBlocked = result?.riskBlocked === true;
  const disabled = isDemo || decide.isPending || window.closed || !current;
  const phase = approvePhase({
    pending: decide.isPending && decide.variables?.outcome === 'approved',
    result,
    failed: decide.isError && decide.variables?.outcome === 'approved',
  });
  // Leave the server's "Accepted" on screen long enough to read before moving on.
  const accepted = phase.kind === 'accepted';
  useEffect(() => {
    if (!accepted) return;
    const timer = setTimeout(
      () => (archiveId ? router.replace(`/decision/${archiveId}`) : goBack(router)),
      900,
    );
    return () => clearTimeout(timer);
  }, [accepted, archiveId, router]);
  if (
    current &&
    (current.id !== reviewed?.id ||
      current.decisionId !== reviewed?.decisionId ||
      current.expiresAt !== reviewed?.expiresAt ||
      current.estimatedNotional !== reviewed?.estimatedNotional ||
      current.qty !== reviewed?.qty)
  ) {
    setReviewed(current);
  }
  useEffect(() => {
    if (!window.closed) return;
    void refetch();
  }, [window.closed, refetch]);
  if (!p) {
    return (
      <SafeAreaView
        className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark"
        style={{ backgroundColor: ink.bgCanvas }}
      >
        <View className="flex-1 items-center justify-center px-4">
          {isLoading || decide.isPending ? (
            <ActivityIndicator accessibilityLabel="Loading proposal" />
          ) : isError ? (
            <ErrorState title="Couldn’t load proposals" onRetry={() => refetch()} />
          ) : (
            <EmptyState
              title={feedback ? 'Order update' : 'Pick not available'}
              description={feedback ?? 'It may have been decided already or expired.'}
            />
          )}
          <View className="mt-4 w-full">
            <BentoQuiet label="Back to ledger" onPress={() => goBack(router)} />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const isBuy = p.side === 'BUY';
  // Options (Phase A) are always a BUY — `side`/`isBuy` can't tell a bullish
  // call from a bearish put apart, so every option-aware branch below reads
  // isOption/contractType instead of reusing isBuy for direction/tone.
  const isOption = p.isOption === true;
  const contractLabel = isOption ? (p.contractType ?? '').toUpperCase() : '';
  const estimatedNotional = Number.isFinite(p.estimatedNotional) ? p.estimatedNotional : 0;
  const qty = Number.isFinite(p.qty) ? p.qty : 0;
  const entry = qty > 0 ? estimatedNotional / qty : 0;
  const timeStopDays = p.timeStopDays ?? 5;

  const decline = () => {
    if (disabled || window.isClosed()) return;
    // Light impact — a low-stakes dismissal (DESIGN.md §9).
    haptic('light');
    setFeedback(null);
    decide.mutate(
      { proposalId: p.id, outcome: 'declined' },
      {
        onSuccess: () => goBack(router),
        onError: () =>
          setFeedback(
            'Couldn’t confirm that the proposal was declined. Check the ledger before retrying.',
          ),
      },
    );
  };

  // Approve now EXECUTES server-side — surface what actually happened:
  // placed (executed), refused by the last-line risk check (stays pending),
  // or recorded-but-unexecuted (no broker connection).
  const approveAndExecute = async () => {
    if (disabled || window.isClosed() || mode.isFetching) return;
    setConfirmOpen(false);
    setFeedback(null);
    // Medium impact — committing to a real (paper) order (DESIGN.md §9).
    haptic('medium');
    try {
      const res = await decide.mutateAsync({
        proposalId: p.id,
        outcome: 'approved',
        exitMode,
      });
      setResult(res);
      setReviewAgain(false);
      if (res.riskBlocked) {
        // Risk breach → warning haptic (DESIGN.md §9).
        haptic('warning');

        void refetch();
        return;
      }
      if (res.executed === false) {
        setFeedback(
          `Approved without execution. ${res.riskReason ?? 'No available broker connection.'}`,
        );
        return;
      }
      haptic('success');
    } catch {
      setFeedback('Approval could not be confirmed. Check the ledger before retrying.');
    }
  };

  return (
    <SafeAreaView
      edges={['top']}
      className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark"
      style={{ backgroundColor: ink.bgCanvas }}
    >
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <PressScale
          onPress={() => goBack(router)}
          accessibilityRole="button"
          accessibilityLabel="Back to ledger"
          className="min-h-[44px] justify-center"
        >
          <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
            ← Ledger
          </Text>
        </PressScale>

        {feedback && (
          <Text
            accessibilityRole="alert"
            className="font-sans text-[15px] text-rose dark:text-rose-dark"
          >
            {feedback}
          </Text>
        )}
        <MotionReveal>
          <Tile className="gap-3 overflow-hidden">
            <Paper />
            <View className="flex-row flex-wrap items-center gap-2">
              <CompanyLogo symbol={p.symbol} size={46} />
              <HeroHeadline>{p.symbol}</HeroHeadline>
            </View>
            <View>
              <HeroSub>
                {isOption ? (
                  <>
                    {contractLabel} ${p.strike?.toFixed(2) ?? '—'} · {p.qty} contract
                    {p.qty === 1 ? '' : 's'}
                    {p.expiryDate ? ` · exp ${formatExpiry(p.expiryDate)}` : ''}
                  </>
                ) : (
                  <>
                    {p.opensShort ? 'Sell short' : isBuy ? 'Buy' : 'Sell'} · {p.qty} sh ·{' '}
                    {p.orderType === 'LIMIT' && p.limitPrice
                      ? `limit $${p.limitPrice.toFixed(2)}`
                      : 'market'}
                  </>
                )}
              </HeroSub>
            </View>
            <DirectionPill
              label={
                isOption
                  ? `${contractLabel} · ${levelLabel(p.convictionLevel)}`
                  : `${levelLabel(p.convictionLevel)} CONVICTION`
              }
              tone={
                isOption ? (p.contractType === 'put' ? 'rose' : 'mint') : isBuy ? 'mint' : 'rose'
              }
            />
          </Tile>
        </MotionReveal>

        {window.label && (
          <Tile inset className="flex-row items-center justify-between gap-3">
            <TileLabel>{expired ? 'Approval expired' : window.closed ? 'Approval window closed' : 'Approval window'}</TileLabel>
            <Text className="font-mono text-text-primary dark:text-text-primary-dark">{window.label}</Text>
          </Tile>
        )}
        {riskBlocked && (
          <MotionReveal duration={200} vertical={-6}>
            <Tile className="gap-2 border border-rose dark:border-rose-dark">
              <Text accessibilityRole="alert" className="font-semibold text-rose dark:text-rose-dark">Order blocked at review</Text>
              {result.riskVetoRule && <TileLabel>{strategyLabel(result.riskVetoRule)}</TileLabel>}
              <HeroSub>{result.riskReason ?? 'The risk check refused this order.'}</HeroSub>
              <HeroSub>No order was sent.</HeroSub>
            </Tile>
          </MotionReveal>
        )}
        <Columns
          evidenceFirstWhenStacked
          evidence={
            <>
              <AgentCases bull={p.bullCase} bear={p.bearCase} />

              <Tile className="gap-1.5">
                <TileLabel>Why now</TileLabel>
                <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
                  {decisionText(p.rationale)}
                </Text>
              </Tile>
            </>
          }
          primary={
            <>
              <Tile className="gap-2">
                <TileLabel>{isOption ? 'Contract' : 'Exit plan'}</TileLabel>
                {isOption ? (
                  <>
                    <Row k="Contract" v={`${contractLabel} $${p.strike?.toFixed(2) ?? '—'}`} />
                    <Row k="Expiry" v={p.expiryDate ? formatExpiry(p.expiryDate) : '—'} />
                    <Row k="Est. cost per contract" v={`$${entry.toFixed(2)}`} />
                    <Row
                      k="Time stop"
                      v={`${timeStopDays} trading day${timeStopDays === 1 ? '' : 's'}`}
                    />
                    <Text className="font-sans text-[13px] leading-[18px] text-text-tertiary dark:text-text-tertiary-dark">
                      Alpaca has no bracket order for options - there is no stop/target leg. The agent’s
                      expiry sweep and time stop own the close instead.
                    </Text>
            </>
          ) : (
            <>
                    <Row k="Entry (approx)" v={`$${entry.toFixed(2)}`} />
                    {p.stopLoss != null && <Row k="Stop loss" v={`$${p.stopLoss.toFixed(2)}`} />}
                    {p.targetPrice != null && <Row k="Target" v={`$${p.targetPrice.toFixed(2)}`} />}
                    {p.rMultiple != null && <Row k="Reward : risk" v={`${p.rMultiple.toFixed(1)}R`} />}
                    <Row
                      k="Time stop"
                      v={`${timeStopDays} trading day${timeStopDays === 1 ? '' : 's'}`}
                    />
                    <Text className="font-sans text-[13px] leading-[18px] text-text-tertiary dark:text-text-tertiary-dark">
                      If you delegate the close, stop &amp; target sit at the broker as a bracket and the
                      agent exits after {timeStopDays}d (or earlier on a council SELL) - even while
                      you&apos;re away from the phone.
                    </Text>
            </>
          )}
        </Tile>

        <Tile className="gap-2">
          <TileLabel>Risk check</TileLabel>
          <Row k="Risk level" v={levelLabel(p.riskLevel)} />
          <Row
            k={isOption ? 'Premium at risk' : 'Notional'}
            v={`$${Math.round(estimatedNotional).toLocaleString('en-US')}`}
          />
          {(p.informationalFlags ?? []).map((f) => (
            <Text key={f} className="font-sans text-[13px] text-warning dark:text-warning-dark">
              ⚠ {FLAG_COPY[f] ?? f}
            </Text>
          ))}
          {(p.informationalFlags ?? []).length === 0 && (
            <Text className="font-sans text-[13px] text-text-tertiary dark:text-text-tertiary-dark">
              No additional flags. Risk checks run again on approval.
            </Text>
          )}
        </Tile>

        <View className="flex-row gap-3">
          <View className="flex-1">
            <OrderButton
              action="approve"
              // A blocked order can be reviewed again; the refusal stays above.
              phase={phase.kind === 'blocked' && reviewAgain ? { kind: 'idle' } : phase}
              idleLabel={window.closed ? 'Window closed' : riskBlocked && !reviewAgain ? 'Review again' : 'Approve'}
              onPress={() => {
                if (disabled || window.isClosed()) return;
                setReviewAgain(true);
                void mode.refetch();
                setConfirmOpen(true);
              }}
              disabled={disabled}
              accessibilityLabel={
                (isOption
                  ? `Approve ${p.symbol} ${contractLabel} $${p.strike ?? ''}`
                  : `Approve ${p.symbol} ${isBuy ? 'buy' : 'sell'}`) +
                (isDemo ? ` — ${DEMO_DISABLED_REASON}` : '')
              }
            />
          </View>
          <View className="flex-1">
            <BentoQuiet
              label={decide.isPending && decide.variables?.outcome === 'declined' ? 'Passing…' : 'Pass'}
              onPress={decline}
              disabled={disabled}
              accessibilityLabel={`Decline ${p.symbol} pick${isDemo ? ` — ${DEMO_DISABLED_REASON}` : ''}`}
            />
          </View>
        </View>
            </>
          }
        />

        {archiveId && (window.closed || !current || riskBlocked) && (
          <BentoQuiet label="Open decision trace" onPress={() => router.push(`/decision/${archiveId}`)} />
        )}
        {isDemo ? (
          <Text className="text-center text-[13px] text-text-tertiary dark:text-text-tertiary-dark">
            {DEMO_DISABLED_REASON}.
          </Text>
        ) : null}
      </ScrollView>

      {confirmOpen && !window.closed && !!current ? (
        <Sheet onClose={() => setConfirmOpen(false)}>
            <ScrollView style={{ maxHeight: height * 0.88 }} contentContainerStyle={styles.modalContent}>
              <Text className="font-serif text-[30px] text-text-primary dark:text-text-primary-dark">
                Confirm {p.symbol} order
              </Text>
              <View className="mt-3 gap-2">
                <Row
                  k={isOption ? `Buy ${contractLabel}` : isBuy ? 'Buy' : 'Sell'}
                  v={
                    isOption
                      ? `${qty} contract${qty === 1 ? '' : 's'} · ~$${Math.round(estimatedNotional).toLocaleString('en-US')}`
                      : `${qty} sh · ~$${Math.round(estimatedNotional).toLocaleString('en-US')}`
                  }
                />
                {isOption && (
                  <Row
                    k="Strike / expiry"
                    v={`$${p.strike?.toFixed(2) ?? '—'} · ${p.expiryDate ? formatExpiry(p.expiryDate) : '—'}`}
                  />
                )}
                <Row
                  k="Trading mode"
                  v={
                    mode.isFetching
                      ? 'Checking…'
                      : mode.isError
                        ? 'Unverified'
                        : (mode.data?.mode.toUpperCase() ?? 'Unknown')
                  }
                />
                <Row k="Connected" v={brokerLabel} />
              </View>

              <Text className="mt-4 text-[14px] font-medium text-text-secondary dark:text-text-secondary-dark">
                Who closes this position?
              </Text>
              <View className="mt-2 flex-row gap-2">
                <ExitModeOption
                  label="Agent closes it"
                  detail={`${isOption ? 'No bracket' : 'Broker bracket'} · ${timeStopDays}d time stop`}
                  selected={exitMode === 'agent'}
                  onPress={() => setExitMode('agent')}
                  accessibilityLabel="Delegate the close to the agent"
                />
                <ExitModeOption
                  label="I'll close manually"
                  detail="No brackets · agent never exits"
                  selected={exitMode === 'manual'}
                  onPress={() => setExitMode('manual')}
                  accessibilityLabel="Keep the close manual"
                />
              </View>


              <MotionReveal key={exitMode} horizontal={exitMode === 'manual' ? 18 : -18}>
                <View className="mt-3 gap-2 rounded-xl bg-bg-tile-inset p-3 dark:bg-bg-tile-inset-dark">
                  {exitMode === 'manual' ? (
                    <>
                      <TileLabel>You manage the exit</TileLabel>
                      <HeroSub>You will close the position. No stop, target, or timed exit will be placed by the agent.</HeroSub>
                    </>
                  ) : (
                    <>
                      <TileLabel>Agent exit plan</TileLabel>
                      {p.stopLoss != null && <Row k="Stop loss" v={`$${p.stopLoss.toFixed(2)}`} />}
                      {p.targetPrice != null && <Row k="Target" v={`$${p.targetPrice.toFixed(2)}`} />}
                      <Row k="Time stop" v={`${timeStopDays} trading days`} />
                      {isOption && <HeroSub>The agent manages the options exit without broker brackets.</HeroSub>}
                    </>
                  )}
                </View>
              </MotionReveal>

              <View className="mt-4 gap-2">
                <OrderButton
                  action="approve"
                  phase={decide.isPending ? { kind: 'checking' } : { kind: 'idle' }}
                  idleLabel={mode.data?.mode === 'live' ? 'Confirm live order' : 'Confirm & execute'}
                  onPress={approveAndExecute}
                  disabled={disabled || mode.isFetching}
                  accessibilityLabel={`Confirm approval of ${p.symbol} order${isDemo ? ` — ${DEMO_DISABLED_REASON}` : ''}`}
                />
                <BentoQuiet label="Cancel" onPress={() => setConfirmOpen(false)} />
              </View>
              <Text className="mt-3 text-center text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
                Approval executes server-side and is audit-logged with your user id, timestamp, and
                exit mode.
              </Text>
            </ScrollView>
        </Sheet>
      ) : null}
    </SafeAreaView>
  );
}

function ExitModeOption({
  label,
  detail,
  selected,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  detail: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  return (
    <PressScale
      containerStyle={styles.fill}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      className={cn(
        'min-h-[56px] justify-center rounded-lg border px-3 py-2',
        selected
          ? 'border-cta bg-cta/10 dark:border-cta-dark dark:bg-cta-dark/10'
          : 'border-hairline dark:border-hairline-dark',
      )}
    >
      <Text
        className={cn(
          'text-[14px] font-semibold',
          selected
            ? 'text-cta dark:text-cta-dark'
            : 'text-text-primary dark:text-text-primary-dark',
        )}
      >
        {label}
      </Text>
      <Text className="mt-0.5 text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
        {detail}
      </Text>
    </PressScale>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-2">
      <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
        {k}
      </Text>
      <Text
        className="shrink text-right text-[14px] font-medium text-text-primary dark:text-text-primary-dark"
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {v}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 64,
    paddingTop: 16,
    gap: 16,
  },
  modalContent: {
    paddingHorizontal: 20,
    paddingBottom: 24,
    paddingTop: 20,
  },
});
