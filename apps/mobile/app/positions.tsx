import { goBack } from '@/lib/navigation';
import { MotionReveal } from '@/components/MotionReveal';
import { Paper } from '@/components/daybook/Paper';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
// Positions — open agent-managed holdings + a manual "Close now" control.
//
// Each row is an open agent decision (approved + filled + not closed). It
// shows the disclosed exit plan (who closes it + when) and unrealized P&L
// from the latest reconciler mark. "Close now" flattens the position via
// the server's risk-gated close — the in-app counterpart to letting the
// agent handle the exit. Entries are never auto-placed; this is exit-only.

import { useState } from 'react';
import { FlashList } from '@shopify/flash-list';
import { StyleSheet, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';

import { ApiError, runErrorMessage } from '@/lib/api';
import { EmptyState, ErrorState, Skeleton, cn } from '@app/ui';
import type { ClosedPositionDto, ClosePositionResponse } from '@app/shared-types';

import {
  BentoQuiet,
  DirectionPill,
  HeroHeadline,
  HeroSub,
  Tile,
  TileLabel,
  TileValue,
} from '@/components/bento';
import { CircuitBreakerBanner } from '@/components/CircuitBreakerBanner';
import { SlidingSegmentedControl } from '@/components/daybook/MotionPrimitives';
import { ClosePositionButton } from '@/components/ClosePositionButton';
import {
  useCloseUnmanagedPosition,
  useClosePosition,
  useFlattenAll,
  useOpenPositions,
} from '@/hooks/usePositions';
import { useCloseReview } from '@/hooks/useCloseReview';
import { currencyOf, flattenSummary, money as formatMoney, signedMoney } from '@/lib/format';
import { confirmAction, notify } from '@/lib/dialog';
import { closePhase } from '@/lib/orderState';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { PressScale } from '@app/ui/press';

function money(n: number | null): string {
  if (n == null) return '—';
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

/** What actually closed the position, in plain English — mirrors the
 * backend's own `_CLOSE_REASON_LABEL` (position_manager.py) plus the two
 * reasons stamped elsewhere (`user_manual` by close_position_now,
 * `external_broker` by order_sync). Duplicated client-side rather than
 * sent as display text from the API — same convention this screen
 * already uses for CLOSE_ERROR_COPY below. */
const CLOSE_REASON_COPY: Record<string, string> = {
  agent_time: 'time stop reached',
  agent_signal: 'council flipped to SELL',
  agent_expiry: 'closed ahead of expiry',
  option_take_profit: 'premium take-profit hit',
  option_stop_loss: 'premium stop-loss hit',
  option_trail_stop: 'trailing stop hit',
  user_manual: 'closed in the app',
  external_broker: 'closed directly at the broker',
};

function closeReasonLabel(reason: string | null): string {
  if (!reason) return 'reason unknown';
  return CLOSE_REASON_COPY[reason] ?? reason.replace(/_/g, ' ');
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return `${date} · ${time}`;
}

/** 409 error codes from /positions/{id}/close, in plain English. A close
 * and a cancel share this one endpoint (the server decides which based
 * on whether the entry filled), so this covers both outcomes. */
const CLOSE_ERROR_COPY: Record<string, string> = {
  not_found: "That position or order isn't there any more.",
  not_owner: "That position or order isn't there any more.",
  already_closed: 'Already closed.',
  no_open_position: 'This position was already closed.',
  no_pending_order: 'The order already filled or was already cancelled.',
  close_in_flight: 'A close is already in progress for this position.',
  risk_vetoed: 'A risk rule blocked the close — try again shortly.',
};

function apiCode(err: unknown): string | null {
  return err instanceof ApiError && typeof (err.body as { detail?: string })?.detail === 'string'
    ? (err.body as { detail: string }).detail
    : null;
}

function closeErrorDetail(err: unknown): string {
  const code = apiCode(err);
  if (code && CLOSE_ERROR_COPY[code]) return CLOSE_ERROR_COPY[code];
  if (code) return code;
  return runErrorMessage(err);
}

export default function PositionsScreen() {
  const router = useRouter();
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const { data, isLoading, isError, error, refetch } = useOpenPositions();
  const closeReview = useCloseReview();
  const closedQuery = closeReview.history;
  const close = useClosePosition();
  const closeUnmanaged = useCloseUnmanagedPosition();
  const flattenAll = useFlattenAll();
  const [flattenNote, setFlattenNote] = useState<string | null>(null);
  const isDemo = useIsDemoSession();
  const list = (data ?? []).filter(
    (position) => position.decisionId !== closeReview.result?.decisionId,
  );
  const closedList = closedQuery.data?.positions ?? [];

  // Two close mutations, one confirm flow. `target` picks which one fires:
  // a decisionId-keyed row uses the decision route (also doubles as
  // "cancel" for a not-yet-filled order); a decisionId-less (unmanaged) row
  // has no decision to close "through", so it uses the symbol-keyed route.
  const confirmClose = async (
    target: { kind: 'decision'; decisionId: string } | { kind: 'unmanaged'; symbol: string },
    symbol: string,
    qty: number,
    pending: boolean,
  ) => {
    const ok = await confirmAction({
      title: pending ? `Cancel the ${symbol} order?` : `Close ${qty} ${symbol}?`,
      message: pending
        ? 'This cancels the order at the broker before it fills. Nothing was ever bought or sold.'
        : target.kind === 'unmanaged'
          ? 'This position has no council decision behind it. Closing places a market sell now, through the same risk checks as any other close. Resting stop/target orders are cancelled first.'
          : 'This places a market sell now, through the same risk checks the agent uses. Resting stop/target orders are cancelled first.',
      cancelLabel: pending ? 'Keep order' : 'Cancel',
      confirmLabel: pending ? 'Cancel order' : 'Close position',
      destructive: true,
    });
    if (!ok) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const onSuccess = (res: ClosePositionResponse) => {
      if (!res.closed) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        notify(
          pending ? 'Not cancelled' : 'Not closed',
          res.detail ?? CLOSE_ERROR_COPY[res.error ?? ''] ?? 'Try again shortly.',
        );
      } else if (!pending && target.kind === 'decision') {
        closeReview.follow(target.decisionId, symbol);
      }
    };
    const onError = (err: unknown) => {
      notify(pending ? 'Cancel failed' : 'Close failed', closeErrorDetail(err));
    };
    if (target.kind === 'decision') {
      close.mutate(target.decisionId, { onSuccess, onError });
    } else {
      closeUnmanaged.mutate(target.symbol, { onSuccess, onError });
    }
  };

  // The kill switch. The prompt names both effects: the second one, turning
  // auto-approve off, outlives this tap.
  const confirmFlattenAll = async (count: number) => {
    const ok = await confirmAction({
      title: `Close all ${count} position${count === 1 ? '' : 's'}?`,
      message:
        'Every position gets a market close through the same risk checks as a single close, working entry orders are cancelled, and auto-approve is turned off. It stays off until you turn it back on in Settings.',
      confirmLabel: 'Close all and stop auto-approve',
      destructive: true,
    });
    if (!ok) return;
    setFlattenNote(null);
    flattenAll.mutate(undefined, {
      onSuccess: (res) => setFlattenNote(flattenSummary(res)),
      onError: (err) => setFlattenNote(`Flatten failed: ${runErrorMessage(err)}`),
    });
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <FlashList<(typeof list)[number] | ClosedPositionDto>
        key={tab}
        data={
          tab === 'open'
            ? isError || isLoading
              ? []
              : list
            : closedQuery.isError || closedQuery.isLoading
              ? []
              : closedList
        }
        keyExtractor={(item) => item.decisionId ?? `broker:${item.symbol}`}
        contentContainerStyle={styles.positions}
        ItemSeparatorComponent={PositionGap}
        refreshControl={
          <RefreshControl
            refreshing={tab === 'closed' ? closedQuery.isRefetching : isLoading}
            onRefresh={() => {
              if (tab === 'closed') void closedQuery.refetch();
              else void refetch();
            }}
          />
        }
        ListHeaderComponent={
          <View className="gap-4 pb-4">
            <PressScale
              onPress={() => goBack(router)}
              accessibilityRole="button"
              accessibilityLabel="Back"
              className="min-h-[44px] justify-center"
            >
              <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
                ← Back
              </Text>
            </PressScale>

            <CircuitBreakerBanner />

            <View>
              <HeroHeadline>Positions</HeroHeadline>
              <HeroSub>
                {tab === 'closed'
                  ? closedList.length > 0
                    ? `${closedQuery.data?.total ?? closedList.length} closed position${(closedQuery.data?.total ?? closedList.length) === 1 ? '' : 's'} — what was opened, closed, and what it realized.`
                    : 'Nothing has closed yet.'
                  : isDemo
                    ? `${DEMO_DISABLED_REASON} — closing and cancelling are turned off.`
                    : list.length > 0
                      ? `${list.length} open position${list.length === 1 ? '' : 's'} the agent is managing.`
                      : 'No open agent positions right now.'}
              </HeroSub>
            </View>

            <SlidingSegmentedControl
              value={tab}
              onChange={setTab}
              options={[
                { value: 'open', label: 'Open' },
                { value: 'closed', label: 'Closed' },
              ]}
            />

            {closeReview.result ? (
              <ClosedTradeReview
                key={closeReview.result.decisionId}
                position={closeReview.result}
              />
            ) : closeReview.submitted ? (
              <Tile inset className="gap-2">
                <TileLabel>{closeReview.submitted.symbol} · Close submitted</TileLabel>
                <Text
                  accessibilityLiveRegion="polite"
                  className="text-text-secondary dark:text-text-secondary-dark"
                >
                  {closedQuery.isError
                    ? 'Couldn’t check the closed-position history.'
                    : closeReview.checking
                      ? 'Waiting for broker confirmation.'
                      : 'A confirmed close is still unavailable. Check history for the latest status.'}
                </Text>
                {!closeReview.checking || closedQuery.isError ? (
                  <BentoQuiet
                    label="Check for confirmation"
                    onPress={() => void closedQuery.refetch()}
                  />
                ) : null}
              </Tile>
            ) : null}

            {tab === 'open' && list.length > 0 ? (
              <PressScale
                onPress={() => void confirmFlattenAll(list.length)}
                disabled={flattenAll.isPending || isDemo}
                accessibilityRole="button"
                accessibilityLabel={
                  isDemo
                    ? `Close all positions and turn auto-approve off — ${DEMO_DISABLED_REASON}`
                    : 'Close all positions and turn auto-approve off'
                }
                className={cn(
                  'min-h-[44px] items-center justify-center rounded-full border border-hairline px-4 dark:border-hairline-dark',
                  (flattenAll.isPending || isDemo) && 'opacity-50',
                )}
              >
                <Text className="text-[14px] font-semibold text-rose dark:text-rose-dark">
                  {flattenAll.isPending ? 'Closing everything…' : 'Flatten all'}
                </Text>
              </PressScale>
            ) : null}
            {flattenNote ? (
              <Text
                accessibilityLiveRegion="polite"
                className="text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark"
              >
                {flattenNote}
              </Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          tab === 'open' ? (
            isLoading ? (
              <Tile className="gap-3">
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-2/3" />
              </Tile>
            ) : isError ? (
              <Tile>
                <ErrorState
                  title="Couldn't load positions"
                  description={runErrorMessage(error)}
                  onRetry={() => refetch()}
                />
              </Tile>
            ) : list.length === 0 ? (
              <Tile>
                <EmptyState
                  title="Nothing open"
                  description="When you approve a trade, it shows here with its exit plan and a close-now control."
                />
                <View className="gap-2">
                  <BentoQuiet label="Open the ledger" onPress={() => router.push('/approvals')} />
                  <BentoQuiet label="See the agents" onPress={() => router.push('/strategies')} />
                </View>
              </Tile>
            ) : null
          ) : closedQuery.isLoading ? (
            <Tile className="gap-3">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-2/3" />
            </Tile>
          ) : closedQuery.isError ? (
            <Tile>
              <ErrorState
                title="Couldn't load closed positions"
                description={runErrorMessage(closedQuery.error)}
                onRetry={() => closedQuery.refetch()}
              />
            </Tile>
          ) : closedList.length === 0 ? (
            <Tile>
              <EmptyState
                title="Nothing closed yet"
                description="Once a position closes — by the agent, by you, or directly at the broker — it shows here with what it realized."
              />
            </Tile>
          ) : null
        }
        renderItem={({ item: p }) => {
          if (!('closedAt' in p)) {
            const pnl = p.unrealizedPnl;
            const pnlClass =
              pnl == null
                ? 'text-text-tertiary dark:text-text-tertiary-dark'
                : pnl >= 0
                  ? 'text-gain dark:text-gain-dark'
                  : 'text-rose dark:text-rose-dark';
            // This row's own request, whichever of the two close routes it used.
            const mine = p.decisionId
              ? close.variables === p.decisionId
                ? close
                : null
              : closeUnmanaged.variables === p.symbol
                ? closeUnmanaged
                : null;
            const phase = closePhase({
              action: p.status === 'pending_fill' ? 'cancel' : 'close',
              pending: mine?.isPending ?? false,
              response: mine?.data,
              failed: mine?.isError,
              errorCode: apiCode(mine?.error),
              awaitingBroker:
                closeReview.checking && closeReview.submitted?.decisionId === p.decisionId,
            });
            // Options are always `side: BUY` (Phase A never sells to open),
            // so the header reads the contract instead of a side that
            // can't tell a call from a put apart.
            const isOption = p.isOption === true;
            return (
              <Tile key={p.decisionId ?? `broker:${p.symbol}`} className="gap-2">
                <View className="flex-row flex-wrap items-center gap-2">
                  <CompanyLogo symbol={p.symbol} size={38} />
                  <Text
                    className="font-sans text-[16px] font-semibold text-text-primary dark:text-text-primary-dark"
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {isOption
                      ? `${p.symbol} $${p.strike?.toFixed(2) ?? '—'} ${(p.contractType ?? '').toUpperCase()} x${p.qty}`
                      : `${p.side} ${p.qty} ${p.symbol}`}
                  </Text>
                  <View className="flex-row items-center gap-2">
                    {/* Broker side, not thesis direction — a bearish options
                        bet is a LONG put, and Alpaca calls it Long. Badging it
                        "SHORT" collided with that (verified live 2026-09-01).
                        PUT/CALL in the title already conveys the thesis. */}
                    <DirectionPill
                      label={p.side === 'SELL' ? 'SHORT' : 'LONG'}
                      tone={p.side === 'SELL' ? 'rose' : 'mint'}
                    />
                    <View
                      className={cn(
                        'rounded-full px-2 py-0.5',
                        'border border-hairline dark:border-hairline-dark',
                      )}
                    >
                      <Text className="font-sans text-[12px] text-text-secondary dark:text-text-secondary-dark">
                        {p.status === 'pending_fill'
                          ? 'Awaiting fill'
                          : !p.managed
                            ? p.symbol === 'SPY'
                              ? 'Idle cash'
                              : 'Unmanaged'
                            : p.exitMode === 'agent'
                              ? 'Agent exit'
                              : 'Manual exit'}
                      </Text>
                    </View>
                  </View>
                </View>

                <View className="flex-row justify-between">
                  <TileLabel>Entry</TileLabel>
                  <Text
                    className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark"
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {p.status === 'pending_fill'
                      ? 'order working — not filled yet'
                      : `${money(p.avgEntryPrice)} → ${money(p.lastPrice)}`}
                  </Text>
                </View>

                <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
                  {p.entryFilledAt ? 'Filled' : p.managed ? 'Decision / approval' : 'Broker snapshot'} · {formatDateTime(p.entryFilledAt ?? p.openedAt)}
                </Text>
                {p.status !== 'pending_fill' && (
                  <View className="flex-row justify-between">
                    <TileLabel>Unrealized</TileLabel>
                    <Text
                      className={cn('text-[14px] font-medium', pnlClass)}
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {money(pnl)}
                    </Text>
                  </View>
                )}

                {isOption ? (
                  <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
                    {p.expiryDate ? `Expires ${p.expiryDate}` : 'Expiry unknown'} · no bracket on
                    options — expiry sweep + time-stop own the close
                    {p.timeStopDays != null ? ` · time-stop ${p.timeStopDays}d` : ''}
                  </Text>
                ) : (
                  (p.stopLoss != null || p.targetPrice != null || p.timeStopDays != null) && (
                    <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
                      Plan: stop {money(p.stopLoss)} · target {money(p.targetPrice)}
                      {p.timeStopDays != null ? ` · time-stop ${p.timeStopDays}d` : ''}
                    </Text>
                  )
                )}

                {!p.managed && (
                  <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
                    Held at the broker with no council decision behind it.
                  </Text>
                )}

                {p.decisionId ? (
                  <ClosePositionButton
                    symbol={p.symbol}
                    qty={p.qty}
                    pending={p.status === 'pending_fill'}
                    phase={phase}
                    disabledForDemo={isDemo}
                    onPress={() =>
                      void confirmClose(
                        { kind: 'decision', decisionId: p.decisionId! },
                        p.symbol,
                        p.qty,
                        p.status === 'pending_fill',
                      )
                    }
                  />
                ) : (
                  <ClosePositionButton
                    symbol={p.symbol}
                    qty={p.qty}
                    pending={false}
                    phase={phase}
                    disabledForDemo={isDemo}
                    onPress={() =>
                      void confirmClose(
                        { kind: 'unmanaged', symbol: p.symbol },
                        p.symbol,
                        p.qty,
                        false,
                      )
                    }
                  />
                )}
              </Tile>
            );
          }
          const pnl = p.realizedPnl;
          const pnlClass =
            pnl == null
              ? 'text-text-tertiary dark:text-text-tertiary-dark'
              : pnl >= 0
                ? 'text-gain dark:text-gain-dark'
                : 'text-rose dark:text-rose-dark';
          const isOption = p.isOption === true;
          return (
            <Tile key={p.decisionId} className="gap-2">
              <View className="flex-row flex-wrap items-center gap-2">
                <CompanyLogo symbol={p.symbol} size={38} />
                <Text
                  className="font-sans text-[16px] font-semibold text-text-primary dark:text-text-primary-dark"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {isOption
                    ? `${p.symbol} $${p.strike?.toFixed(2) ?? '—'} ${(p.contractType ?? '').toUpperCase()} x${p.qty}`
                    : `${p.side} ${p.qty} ${p.symbol}`}
                </Text>
                {/* Broker side, not thesis direction — see the comment above. */}
                <DirectionPill
                  label={p.side === 'SELL' ? 'SHORT' : 'LONG'}
                  tone={p.side === 'SELL' ? 'rose' : 'mint'}
                />
              </View>

              <View className="flex-row justify-between">
                <TileLabel>Entry → exit</TileLabel>
                <Text
                  className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {positionPrice(p.avgEntryPrice, p.symbol)} →{' '}
                  {positionPrice(p.exitPrice, p.symbol)}
                  {p.exitPriceSource === 'estimated_from_pnl' ? ' (est.)' : ''}
                </Text>
              </View>

              <View className="flex-row justify-between">
                <TileLabel>Gross realized P&L</TileLabel>
                <Text
                  className={cn('text-[14px] font-medium', pnlClass)}
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {signedMoney(pnl, currencyOf(p.symbol), 2)}
                </Text>
              </View>

              <View className="flex-row items-center justify-between">
                <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
                  {p.entryFilledAt ? 'Filled' : 'Decision / approval'} · {formatDateTime(p.entryFilledAt ?? p.openedAt)}{'\n'}Closed · {formatDateTime(p.closedAt)}
                </Text>
                <View className="rounded-full border border-hairline px-2 py-0.5 dark:border-hairline-dark">
                  <Text className="font-sans text-[12px] text-text-secondary dark:text-text-secondary-dark">
                    {p.exitMode === 'agent' ? 'Agent exit' : 'Manual exit'}
                  </Text>
                </View>
              </View>

              <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
                {closeReasonLabel(p.closeReason)} · Fees unavailable
              </Text>
              <BentoQuiet
                label="Review decision"
                onPress={() =>
                  router.push({ pathname: '/(tabs)/review', params: { decisionId: p.decisionId } })
                }
              />
            </Tile>
          );
        }}
      />
    </SafeAreaView>
  );
}

function positionPrice(price: number | null, symbol: string) {
  return price == null ? '—' : formatMoney(price, currencyOf(symbol), 2);
}

function ClosedTradeReview({ position }: { position: ClosedPositionDto }) {
  const router = useRouter();
  const gross = signedMoney(position.realizedPnl, currencyOf(position.symbol), 2);
  return (
    <MotionReveal>
      <View className="gap-3">
        <Tile className="gap-2 overflow-hidden">
          <Paper />
          <View className="flex-row items-center gap-2">
            <CompanyLogo symbol={position.symbol} size={36} />
            <TileLabel>{position.symbol} · Closed</TileLabel>
          </View>
          <TileLabel>Gross realized P&L</TileLabel>
          <TileValue size="lg">{gross}</TileValue>
          <TileLabel>
            {position.qty} {position.isOption ? 'contracts' : 'shares'} · Confirmed{' '}
            {formatDateTime(position.closedAt)}
          </TileLabel>
        </Tile>
        <Tile className="gap-3">
          <TileLabel>Trade review</TileLabel>
          <View className="flex-row justify-between">
            <View>
              <TileLabel>Entry</TileLabel>
              <TileValue>{positionPrice(position.avgEntryPrice, position.symbol)}</TileValue>
            </View>
            <View className="items-end">
              <TileLabel>
                Exit {position.exitPriceSource === 'estimated_from_pnl' ? '(est.)' : ''}
              </TileLabel>
              <TileValue>{positionPrice(position.exitPrice, position.symbol)}</TileValue>
            </View>
          </View>
          <View className="flex-row items-center justify-between gap-3">
            <TileLabel>Exit reason</TileLabel>
            <HeroSub>{closeReasonLabel(position.closeReason)}</HeroSub>
          </View>
          <View className="flex-row items-center justify-between gap-3">
            <TileLabel>Gross realized P&L</TileLabel>
            <TileValue
              tone={
                position.realizedPnl == null
                  ? 'default'
                  : position.realizedPnl < 0
                    ? 'rose'
                    : 'mint'
              }
            >
              {gross}
            </TileValue>
          </View>
          <HeroSub>Fees unavailable</HeroSub>
          <BentoQuiet
            label="Review decision"
            onPress={() =>
              router.push({
                pathname: '/(tabs)/review',
                params: { decisionId: position.decisionId },
              })
            }
          />
        </Tile>
      </View>
    </MotionReveal>
  );
}

function PositionGap() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  positions: { paddingHorizontal: 20, paddingBottom: 64, paddingTop: 16 },
  separator: { height: 16 },
});
