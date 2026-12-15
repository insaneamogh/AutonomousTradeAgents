import { rangePct } from '../orderLabels';
/** Positions / portfolio — open agent-managed holdings + manual close +
 * closed-position history (what was opened, closed, and what it realized). */

import { CompanyLogo } from '@/components/daybook';
import { useAccount } from '@/hooks/useAccount';
import {
  useCloseUnmanagedPosition,
  useClosePosition,
  useFlattenAll,
  useOpenPositions,
} from '@/hooks/usePositions';
import { useCloseReview } from '@/hooks/useCloseReview';
import { runErrorMessage } from '@/lib/api';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import type { ClosedPositionDto, OpenPositionDto } from '@app/shared-types';

import { ago, currencyOf, flattenSummary, money, signedMoney, signedPct, tone } from '../format';
import {
  Button,
  Card,
  CardHead,
  Cell,
  DataStreamInterrupted,
  Label,
  Numeral,
  PageHead,
  Pill,
  Row,
  SkelRows,
  Stack,
  StatTile,
} from '../primitives';
import { useNav } from '../nav';
import { TimelineCard } from '../TradeBiography';
import { useState } from 'react';

/** What actually closed the position, in plain English — mirrors the
 * backend's own `_CLOSE_REASON_LABEL` (position_manager.py) plus the
 * reasons stamped elsewhere (`user_manual` by close_position_now,
 * `protective_stop`, `option_expired` / `_exercised` / `_assigned` /
 * `_settled` (an NSE option at expiry, india_expiry.py) and
 * `external_broker` by order_sync). Duplicated client-side rather than
 * sent as display text from the API — same convention this file already
 * uses for CLOSE_ERROR_COPY (further down, for close/cancel error codes). */
const CLOSE_REASON_LABEL: Record<string, string> = {
  agent_time: 'time stop reached',
  agent_signal: 'council flipped to SELL',
  agent_expiry: 'closed ahead of expiry',
  option_take_profit: 'premium take-profit hit',
  option_stop_loss: 'premium stop-loss hit',
  option_trail_stop: 'trailing stop hit',
  protective_stop: 'resting broker stop filled',
  option_expired: 'option expired',
  option_exercised: 'option exercised into stock',
  option_assigned: 'option assigned',
  option_settled: 'settled in cash at expiry',
  agent_stop: 'stop-loss hit',
  agent_target: 'target hit',
  bracket_stop: 'broker stop leg filled',
  bracket_target: 'broker take-profit leg filled',
  user_manual: 'closed in the app',
  user_kill_switch: 'flatten-all kill switch',
  external_broker: 'closed directly at the broker',
};

function closeReasonLabel(reason: string | null): string {
  if (!reason) return 'reason unknown';
  return CLOSE_REASON_LABEL[reason] ?? reason.replace(/_/g, ' ');
}

function StopTargetRange({
  stop,
  target,
  last,
  currency,
}: {
  stop?: number | null;
  target?: number | null;
  last?: number | null;
  currency: Parameters<typeof money>[1];
}) {
  const pct = rangePct(stop, target, last);
  const fmt = (v?: number | null) => (v != null ? money(v, currency, 2) : '—');
  if (pct == null) {
    return <span>{`${fmt(stop)} / ${fmt(target)}`}</span>;
  }
  return (
    <div style={{ minWidth: 150 }} title={`Stop ${fmt(stop)} · last ${fmt(last)} · target ${fmt(target)}`}>
      <div className="pg-range" role="img" aria-label={`${Math.round(pct)}% of the way from stop to target`}>
        <u style={{ width: `${pct}%` }} />
        <i style={{ left: `${pct}%` }} />
      </div>
      <div className="pg-range-labels">
        <span>{fmt(stop)}</span>
        <span>{fmt(target)}</span>
      </div>
    </div>
  );
}

export function PositionsScreen() {
  const [view, setView] = useState<'open' | 'closed'>('open');
  const positions = useOpenPositions();
  const closeReview = useCloseReview();
  const closedQuery = closeReview.history;
  const account = useAccount();
  const close = useClosePosition();
  const closeUnmanaged = useCloseUnmanagedPosition();
  const flattenAll = useFlattenAll();
  const [flattenNote, setFlattenNote] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const isDemo = useIsDemoSession();

  // A native confirm() before anything irreversible fires — same gate the
  // mobile app already applies via Alert.alert, just the web-native form
  // of it (no bespoke modal system exists in this desktop tree yet).
  const confirmAndClose = (p: OpenPositionDto) => {
    const pending = p.status === 'pending_fill';
    const message = pending
      ? `Cancel the working ${p.symbol} order? This cancels it at the broker before it fills — nothing was ever bought or sold.`
      : `Close ${p.qty} ${p.symbol} now? This places a market sell through the same risk checks the agent uses. Resting stop/target orders are cancelled first.`;
    if (!window.confirm(message)) return;
    if (p.decisionId == null) return;
    const decisionId = p.decisionId;
    close.mutate(decisionId, {
      onSuccess: (response) => {
        if (response.closed && !pending) closeReview.follow(decisionId, p.symbol);
      },
    });
  };

  const confirmAndCloseUnmanaged = (p: OpenPositionDto) => {
    const message = `Close ${p.qty} ${p.symbol} now? This position has no council decision behind it — closing places a market order directly, through the same risk checks as any other close.`;
    if (!window.confirm(message)) return;
    closeUnmanaged.mutate(p.symbol);
  };

  // The kill switch. Two things happen server-side, and the prompt names
  // both, because the second one outlives this click.
  const confirmAndFlattenAll = (count: number) => {
    const message =
      `Close ALL ${count} position${count === 1 ? '' : 's'} now, and turn auto-approve off?\n\n` +
      'Every position gets a market close through the same risk checks as a single Close. ' +
      'Working entry orders are cancelled. Auto-approve stays off until you turn it back on in Settings.';
    if (!window.confirm(message)) return;
    setFlattenNote(null);
    flattenAll.mutate(undefined, {
      onSuccess: (res) => setFlattenNote(flattenSummary(res)),
      onError: (err) => setFlattenNote(`Flatten failed: ${runErrorMessage(err)}`),
    });
  };

  if (view === 'open' && positions.isError) {
    return (
      <DataStreamInterrupted
        code="POSITIONS_READ_FAILED"
        node="api · /v1/positions"
        onRetry={() => void positions.refetch()}
      />
    );
  }
  if (view === 'closed' && closedQuery.isError) {
    return (
      <DataStreamInterrupted
        code="POSITIONS_HISTORY_READ_FAILED"
        node="api · /v1/positions/history"
        onRetry={() => void closedQuery.refetch()}
      />
    );
  }

  const rows = (positions.data ?? []).filter((position) => position.decisionId !== closeReview.result?.decisionId);
  const closedRows = closedQuery.data?.positions ?? [];
  const acct = account.data?.status !== 'connected' || account.data.snapshotPending ? undefined : account.data;
  // The tiles show one broker's book, in its currency. Dollars and rupees
  // are never added together: the other currency's unrealised P&L is a
  // caption, not part of the sum.
  const cur = account.data?.currency ?? 'USD';
  const unrealized = rows
    .filter((p) => currencyOf(p.symbol) === cur)
    .reduce((sum, p) => sum + (p.unrealizedPnl ?? 0), 0);
  const otherRows = rows.filter((p) => currencyOf(p.symbol) !== cur);
  const otherCur = cur === 'USD' ? 'INR' : 'USD';
  const otherUnrealized = otherRows.reduce((sum, p) => sum + (p.unrealizedPnl ?? 0), 0);

  return (
    <>
      <PageHead
        title="Portfolio"
        sub={
          view === 'closed'
            ? 'What was opened, closed, and what it realized.'
            : isDemo
              ? `${DEMO_DISABLED_REASON} — closing and cancelling are turned off.`
              : 'Everything the agent is holding, and who owns each exit.'
        }
        right={
          <Row gap={8} style={{flexWrap:"wrap"}}>
            <Button
              size="sm"
              kind={view === 'open' ? 'primary' : 'ghost'}
              onClick={() => setView('open')}
              ariaLabel="Show open positions"
            >
              Open
            </Button>
            <Button
              size="sm"
              kind={view === 'closed' ? 'primary' : 'ghost'}
              onClick={() => setView('closed')}
              ariaLabel="Show closed positions"
            >
              Closed
            </Button>
            {view === 'closed' ? (
              <Pill tone={closedRows.length > 0 ? 'bull' : 'neutral'}>
                {closedQuery.data?.total ?? closedRows.length} CLOSED
              </Pill>
            ) : (
              <Pill tone={rows.length > 0 ? 'bull' : 'neutral'}>{rows.length} OPEN</Pill>
            )}
            {view === 'open' && rows.length > 0 ? (
              <Button
                size="sm"
                kind="secondary"
                onClick={() => confirmAndFlattenAll(rows.length)}
                disabled={flattenAll.isPending || isDemo}
                title={isDemo ? DEMO_DISABLED_REASON : 'Close every position and turn auto-approve off'}
                ariaLabel="Flatten all: close every position and turn auto-approve off"
              >
                {flattenAll.isPending ? 'Flattening…' : 'Flatten all'}
              </Button>
            ) : null}
          </Row>
        }
      />

      {closeReview.result ? (
        <ClosedTradeReview key={closeReview.result.decisionId} position={closeReview.result} />
      ) : closeReview.submitted ? (
        <Card variant="dense">
          <Label>{closeReview.submitted.symbol} · Close submitted</Label>
          <p className="pg-body-sm" role="status">
            {closedQuery.isError
              ? 'Couldn’t check the closed-position history.'
              : closeReview.checking
                ? 'Waiting for broker confirmation.'
                : 'A confirmed close is still unavailable. Check history for the latest status.'}
          </p>
          {!closeReview.checking || closedQuery.isError ? (
            <Button size="sm" onClick={() => void closedQuery.refetch()}>Check for confirmation</Button>
          ) : null}
        </Card>
      ) : null}

      <div className="pg-grid pg-fade-up">
        {flattenNote ? (
          <Cell span={12}>
            <Card>
              <p className="pg-caption" role="status">{flattenNote}</p>
            </Card>
          </Cell>
        ) : null}
        <Cell span={3}>
          <StatTile label="Equity" value={acct ? money(acct.equity, cur) : '—'} caption={account.data?.snapshotPending ? 'Awaiting first broker sync' : acct?.brokerName} loading={account.isLoading} />
        </Cell>
        <Cell span={3}>
          <StatTile
            label="Today P&L"
            value={acct ? signedMoney(acct.todayPnl, cur) : '—'}
            caption={acct ? signedPct(acct.todayPnlPct) : undefined}
            tone={tone(acct?.todayPnl)}
            loading={account.isLoading}
          />
        </Cell>
        <Cell span={3}>
          <StatTile
            label="Unrealised"
            value={rows.length > otherRows.length ? signedMoney(unrealized, cur) : '—'}
            caption={
              otherRows.length > 0
                ? `${signedMoney(otherUnrealized, otherCur)} on ${otherCur === 'INR' ? 'NSE' : 'US'} positions`
                : 'Across open positions'
            }
            tone={tone(unrealized)}
            loading={positions.isLoading}
          />
        </Cell>
        <Cell span={3}>
          <StatTile label="Cash" value={acct ? money(acct.cash, cur) : '—'} caption={acct ? `${money(acct.buyingPower, cur)} buying power` : undefined} loading={account.isLoading} />
        </Cell>

        <Cell span={selected ? 8 : 12}>
          <Card>
            <CardHead label={view === 'closed' ? 'Closed positions' : 'Open positions'} />
            {view === 'closed' ? (
              closedQuery.isLoading ? (
                <SkelRows rows={5} h={20} />
              ) : closedRows.length === 0 ? (
                <div className="pg-empty">
                  <p className="pg-empty-title">Nothing closed yet</p>
                  <p className="pg-empty-body">
                    Once a position closes — by the agent, by you, or directly at the broker — it
                    shows here with what it realized.
                  </p>
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="pg-table">
                    <thead>
                      <tr>
                        <th>Ticker</th>
                        <th>Closed by</th>
                        <th className="pg-num-right">Qty</th>
                        <th className="pg-num-right">Entry → exit</th>
                        <th className="pg-num-right">Realized</th>
                        <th>Closed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {closedRows.map((p: ClosedPositionDto) => (
                        <tr
                          key={p.decisionId}
                          className="pg-row-btn"
                          onClick={() => setSelected(p.decisionId === selected ? null : p.decisionId)}
                        >
                          <td>
                            <Stack gap={2}>
                              <Row gap={8}>
                                <CompanyLogo symbol={p.symbol} size={32} />
                                <Numeral size={15} weight={600}>
                                  {p.isOption
                                    ? `${p.symbol} $${p.strike?.toFixed(2) ?? '—'} ${(p.contractType ?? '').toUpperCase()}`
                                    : p.symbol}
                                </Numeral>
                                {/* Broker side, not thesis direction — a bearish bet
                                    on an option is a LONG put, and Alpaca's own UI calls
                                    it Long. Badging it "SHORT" here collided with that and
                                    read as a broker mismatch (verified live 2026-09-01: a
                                    long META put, Alpaca said "Long", this said "SHORT").
                                    The bearish thesis is already conveyed by PUT/CALL in
                                    the row title above; this badge now only ever says what
                                    Alpaca would say. */}
                                <Pill tone={p.side === 'SELL' ? 'bear' : 'bull'}>
                                  {p.side === 'SELL' ? 'SHORT' : 'LONG'}
                                </Pill>
                              </Row>
                              <span className="pg-caption">
                                opened {ago(p.openedAt)}
                                {p.isOption ? ` · x${p.qty} contract${p.qty === 1 ? '' : 's'}` : ''}
                              </span>
                            </Stack>
                          </td>
                          <td>
                            <Stack gap={2}>
                              <Pill tone={p.exitMode === 'agent' ? 'bull' : 'neutral'}>
                                {p.exitMode === 'agent' ? 'AGENT' : 'MANUAL'}
                              </Pill>
                              <span className="pg-caption">{closeReasonLabel(p.closeReason)}</span>
                            </Stack>
                          </td>
                          <td className="pg-num-right">{p.qty}</td>
                          <td className="pg-num-right pg-dim">
                            {p.avgEntryPrice != null ? money(p.avgEntryPrice, currencyOf(p.symbol), 2) : '—'}
                            {' → '}
                            {p.exitPrice != null ? money(p.exitPrice, currencyOf(p.symbol), 2) : '—'}
                            {p.exitPriceSource === 'estimated_from_pnl' ? (
                              <span title="No fill of ours to read — the user closed directly at the broker, so this is back-solved from realized P&L rather than a broker fill price.">
                                {' '}
                                (est.)
                              </span>
                            ) : null}
                          </td>
                          <td className="pg-num-right">
                            <span className={p.realizedPnl != null && p.realizedPnl < 0 ? 'pg-bear' : 'pg-bull'}>
                              {signedMoney(p.realizedPnl, currencyOf(p.symbol), 2)}
                            </span>
                          </td>
                          <td>
                            <span className="pg-caption">{ago(p.closedAt)}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : positions.isLoading ? (
              <SkelRows rows={5} h={20} />
            ) : rows.length === 0 ? (
              /* A genuine "0 open" result, not a slow request — an empty
                 inbox is a state, and shimmering at it forever reads as
                 a hung request. Same convention as Picks/Dashboard. */
              <div className="pg-empty">
                <p className="pg-empty-title">No open positions</p>
                <p className="pg-empty-body">
                  Nothing the agent is currently holding for this account.
                </p>
              </div>
            ) : (
              // 8 data columns + the action column don't fit an 8/12-span
              // card once the trade biography panel opens beside it —
              // without its own scroll region the table overflowed the
              // card and clipped the Close button at the right edge
              // instead of the page ever scrolling sideways.
              <div style={{ overflowX: 'auto' }}>
              <table className="pg-table">
                <thead>
                  <tr>
                    <th>Ticker</th>
                    <th>Exit owner</th>
                    <th className="pg-num-right">Qty</th>
                    <th className="pg-num-right">Entry</th>
                    <th className="pg-num-right">Last</th>
                    <th className="pg-num-right">Stop / target</th>
                    <th className="pg-num-right">Unrealised</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr
                      key={p.decisionId ?? `broker:${p.symbol}`}
                      className={p.decisionId ? 'pg-row-btn' : undefined}
                      onClick={
                        p.decisionId
                          ? () => setSelected(p.decisionId === selected ? null : p.decisionId)
                          : undefined
                      }
                    >
                      <td>
                        <Stack gap={2}>
                          <Row gap={8}>
                            <CompanyLogo symbol={p.symbol} size={32} />
                                <Numeral size={15} weight={600}>
                              {p.isOption
                                ? `${p.symbol} $${p.strike?.toFixed(2) ?? '—'} ${(p.contractType ?? '').toUpperCase()}`
                                : p.symbol}
                            </Numeral>
                            {/* Broker side, not thesis direction — see the closed-row
                                comment above for the live incident this fixes. */}
                            <Pill tone={p.side === 'SELL' ? 'bear' : 'bull'}>
                              {p.side === 'SELL' ? 'SHORT' : 'LONG'}
                            </Pill>
                            {p.status === 'pending_fill' ? <Pill tone="neutral">AWAITING FILL</Pill> : null}
                            {!p.managed ? <Pill tone="neutral">UNMANAGED</Pill> : null}
                          </Row>
                          <span className="pg-caption">
                            {p.status === 'pending_fill'
                              ? `approved ${ago(p.openedAt)} — order working at the broker`
                              : p.managed
                                ? `opened ${ago(p.openedAt)}${p.isOption ? ` · x${p.qty} contract${p.qty === 1 ? '' : 's'}` : ''}`
                                : `held at broker — no council decision behind it`}
                          </span>
                        </Stack>
                      </td>
                      <td>
                        <Pill tone={p.exitMode === 'agent' ? 'bull' : 'neutral'}>
                          {p.exitMode === 'agent' ? 'AGENT' : 'MANUAL'}
                        </Pill>
                      </td>
                      <td className="pg-num-right">{p.qty}</td>
                      <td className="pg-num-right">{p.avgEntryPrice != null ? money(p.avgEntryPrice, currencyOf(p.symbol), 2) : '—'}</td>
                      <td className="pg-num-right">
                        {p.status === 'pending_fill' ? (
                          <span className="pg-caption pg-dim">not filled yet</span>
                        ) : p.lastPrice != null ? (
                          money(p.lastPrice, currencyOf(p.symbol), 2)
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="pg-num-right pg-dim">
                        {p.isOption
                          ? p.expiryDate
                            ? `exp ${p.expiryDate}`
                            : 'no bracket · exp unknown'
                          : <StopTargetRange stop={p.stopLoss} target={p.targetPrice} last={p.lastPrice} currency={currencyOf(p.symbol)} />}
                      </td>
                      <td className="pg-num-right">
                        {p.status === 'pending_fill' ? (
                          <span className="pg-caption pg-dim">—</span>
                        ) : (
                          <span className={p.unrealizedPnl != null && p.unrealizedPnl < 0 ? 'pg-bear' : 'pg-bull'}>
                            {signedMoney(p.unrealizedPnl, currencyOf(p.symbol))}
                          </span>
                        )}
                      </td>
                      <td className="pg-num-right">
                        {p.decisionId ? (
                          <Button
                            size="sm"
                            kind={p.status === 'pending_fill' ? 'secondary' : 'primary'}
                            onClick={() => confirmAndClose(p)}
                            disabled={close.isPending || isDemo || (closeReview.checking && closeReview.submitted?.decisionId === p.decisionId)}
                            title={isDemo ? DEMO_DISABLED_REASON : undefined}
                            ariaLabel={
                              p.status === 'pending_fill'
                                ? `Cancel the working ${p.symbol} order`
                                : `Close the ${p.symbol} position now`
                            }
                          >
                            {p.status === 'pending_fill' ? 'Cancel order' : 'Close'}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            kind="primary"
                            onClick={() => confirmAndCloseUnmanaged(p)}
                            disabled={closeUnmanaged.isPending || isDemo}
                            title={isDemo ? DEMO_DISABLED_REASON : undefined}
                            ariaLabel={`Close the ${p.symbol} position now — no council decision behind it`}
                          >
                            Close
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            {view === 'open' &&
              (close.isError || closeUnmanaged.isError ? (
                <div className="pg-inset" style={{ borderColor: 'var(--pg-bear)' }}>
                  <Label>Close refused</Label>
                  <div className="pg-body-sm pg-bear" style={{ marginTop: 6 }}>
                    {closeErrorMessage(close.isError ? close.error : closeUnmanaged.error)}
                  </div>
                </div>
              ) : (close.data && !close.data.closed) || (closeUnmanaged.data && !closeUnmanaged.data.closed) ? (
                <div className="pg-inset" style={{ borderColor: 'var(--pg-bear)' }}>
                  <Label>Close refused</Label>
                  <div className="pg-body-sm pg-bear" style={{ marginTop: 6 }}>
                    {close.data && !close.data.closed
                      ? (close.data.detail ?? close.data.error)
                      : (closeUnmanaged.data!.detail ?? closeUnmanaged.data!.error)}
                  </div>
                </div>
              ) : null)}
          </Card>
        </Cell>

        {selected ? (
          <Cell span={4}>
            {view === 'closed' && closedRows.find((p) => p.decisionId === selected) ? (
              <ReviewLink decisionId={selected} />
            ) : null}
            <TimelineCard decisionId={selected} onClose={() => setSelected(null)} />
          </Cell>
        ) : null}
      </div>
    </>
  );
}

const CLOSE_ERROR_COPY: Record<string, string> = {
  not_found: "That position or order isn't there any more.",
  not_owner: "That position or order isn't there any more.",
  already_closed: 'Already closed.',
  no_open_position: "This position was already closed — nothing left to close.",
  no_pending_order: 'The order already filled or was already cancelled.',
  close_in_flight: 'A close is already in progress for this position.',
  risk_vetoed: 'A risk rule blocked the close — try again shortly.',
};

/** A 409/404 from close/cancel is thrown, not returned — the "closed:
 * false" branch above only covers the 200-with-risk_vetoed shape. This
 * covers the rest so a failed cancel/close is never silently dropped. */
function closeErrorMessage(err: unknown): string {
  const e = err as { status?: number; body?: { detail?: unknown } } | null;
  const code = typeof e?.body?.detail === 'string' ? e.body.detail : null;
  if (code && CLOSE_ERROR_COPY[code]) return CLOSE_ERROR_COPY[code];
  if (code) return code;
  return runErrorMessage(err);
}


function ReviewLink({ decisionId }: { decisionId: string }) {
  const { go } = useNav();
  return <Button kind="primary" onClick={() => go({ name: 'review', decisionId })}>Review decision</Button>;
}

function ClosedTradeReview({ position }: { position: ClosedPositionDto }) {
  const currency = currencyOf(position.symbol);
  return (
    <div className="pg-grid pg-fade-up" style={{ marginBottom: 16 }}>
      <Cell span={6}>
        <Card variant="hero" className="db-outcome-card db-outcome-card--closed">
          <CardHead label={position.symbol} right={<Pill>Closed</Pill>} />
          <Row gap={10}><CompanyLogo symbol={position.symbol} size={36} /><Label>Gross realized P&L</Label></Row>
          <Numeral size={34}>{signedMoney(position.realizedPnl, currency, 2)}</Numeral>
          <p className="pg-caption">{position.qty} {position.isOption ? 'contracts' : 'shares'} · Confirmed {new Date(position.closedAt).toLocaleString()}</p>
        </Card>
      </Cell>
      <Cell span={6}>
        <Card>
          <CardHead label="Trade review" />
          <Row style={{ justifyContent: 'space-between' }}>
            <Stack gap={4}><Label>Entry</Label><Numeral size={22}>{position.avgEntryPrice == null ? '—' : money(position.avgEntryPrice, currency, 2)}</Numeral></Stack>
            <Stack gap={4}><Label>Exit {position.exitPriceSource === 'estimated_from_pnl' ? '(est.)' : ''}</Label><Numeral size={22}>{position.exitPrice == null ? '—' : money(position.exitPrice, currency, 2)}</Numeral></Stack>
          </Row>
          <Row style={{ justifyContent: 'space-between' }}>
            <Label>Exit reason</Label><span className="pg-body-sm">{closeReasonLabel(position.closeReason)}</span>
          </Row>
          <Row style={{ justifyContent: 'space-between' }}>
            <Label>Gross realized P&L</Label><Numeral size={16} tone={tone(position.realizedPnl)}>{signedMoney(position.realizedPnl, currency, 2)}</Numeral>
          </Row>
          <p className="pg-caption">Fees unavailable</p>
          <ReviewLink decisionId={position.decisionId} />
        </Card>
      </Cell>
    </div>
  );
}
