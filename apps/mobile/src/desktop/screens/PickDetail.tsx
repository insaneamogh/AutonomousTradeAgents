/**
 * Pick detail + approve.
 *
 * Layout: bull / bear glass tiles side by side, the deterministic
 * risk-check panel under them, the order plan and the decision bar on the
 * right rail.
 *
 * The Approve CTA is platinum/ink — NEVER green. Green is reserved for
 * fills and positive P&L. That rule holds in both design systems.
 */

import { decisionText } from '@/lib/decisionText';
import { CompanyLogo } from '@/components/daybook';
import { useEffect, useState } from 'react';

import { useApprovalWindow } from '@/hooks/useApprovalWindow';
import { useDecisionTimeline } from '@/hooks/useDecisionTimeline';
import { useAccount } from '@/hooks/useAccount';
import { useDecideApproval, usePendingApprovals } from '@/hooks/useApprovals';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import type { ApprovalProposalDto, DecisionResponse, ExitMode } from '@app/shared-types';

import { ago, humanize, ruleLabel, money, currencyOf } from '../format';
import { TimelineCard } from '../TradeBiography';
import { useNav } from '../nav';
import { IconBack, IconCheck, IconCross, IconShield } from '../icons';
import {
  Button,
  Card,
  CardHead,
  Cell,
  DataStreamInterrupted,
  Label,
  Numeral,
  Pill,
  Row,
  ScoreBar,
  ScorePill,
  Skel,
  Stack,
} from '../primitives';

export function PickDetailScreen({ id }: { id: string }) {
  const pending = usePendingApprovals();
  const account = useAccount();
  const decide = useDecideApproval();
  const { back, go } = useNav();
  const [exitMode, setExitMode] = useState<ExitMode>('agent');
  const [result, setResult] = useState<DecisionResponse | null>(null);
  const [reviewed, setReviewed] = useState<ApprovalProposalDto>();
  const [side, setSide] = useState<'bull' | 'bear'>('bull');
  const [retry, setRetry] = useState(false);
  const isDemo = useIsDemoSession();

  const current = pending.data?.find((proposal) => proposal.id === id);
  const pick = current ?? (reviewed?.id === id ? reviewed : undefined);
  const window = useApprovalWindow(pick?.expiresAt);
  const archiveId = pick?.decisionId ?? null;
  const timeline = useDecisionTimeline(window.closed || !current ? archiveId : null);
  const expired = timeline.data?.status === 'expired';
  const riskBlocked = result?.riskBlocked === true;
  const disabled = decide.isPending || isDemo || window.closed || !current;
  const refetchPending = pending.refetch;
  if (current && current !== reviewed) setReviewed(current);
  useEffect(() => { if (window.closed) void refetchPending(); }, [window.closed, refetchPending]);

  if (pending.isError && !pick) {
    return (
      <DataStreamInterrupted
        code="APPROVALS_READ_FAILED"
        node="api · /v1/approvals/pending"
        onRetry={() => void pending.refetch()}
      />
    );
  }

  if (pending.isLoading) {
    return (
      <Card>
        <Skel h={40} w="40%" />
        <Skel h={140} />
      </Card>
    );
  }

  // Decided (or expired) — the row is gone from the queue. Show the outcome.
  if (!pick || (!current && result && !riskBlocked)) {
    return (
      <Stack gap={20}>
        <BackBar onBack={back} />
        <Card style={{ gap: 12 }}>
          <Label>Approval outcome</Label>
          <p className="pg-h3">
            {result?.outcome === 'approved' ? 'Approved' : result?.outcome === 'declined' ? 'Declined' : 'No longer pending'}
          </p>
          {result?.executed === false && result.riskReason && <p className="pg-body-sm">{result.riskReason}</p>}
          {result?.order && !archiveId ? (
            <div className="pg-inset">
              <Label>Order</Label>
              <div style={{ marginTop: 6 }}>
                <Numeral size={18}>
                  {result.order.side} {result.order.qty} {result.order.symbol} · {result.order.status}
                </Numeral>
              </div>
              <span className="pg-caption">
                {result.order.filledQty} filled
                {result.order.avgFillPrice != null ? ` @ ${money(result.order.avgFillPrice,currencyOf(result.order.symbol),2)}` : ''}
              </span>
            </div>
          ) : null}
          <Row gap={12}>
            <Button kind="primary" onClick={() => go({ name: 'picks' })} ariaLabel="Back to picks">
              Back to picks
            </Button>
            <Button onClick={() => go({ name: 'positions' })} ariaLabel="Open positions">
              Positions
            </Button>
          </Row>
        </Card>
        {archiveId && <TimelineCard decisionId={archiveId} onClose={() => go({ name: 'picks' })} />}
      </Stack>
    );
  }

  const conviction = pick.convictionLevel * 20;
  const equity = account.data?.snapshotPending || (account.data?.currency ?? 'USD') !== currencyOf(pick.symbol) ? null : account.data?.equity ?? null;
  const concentration = equity && equity > 0 ? (pick.estimatedNotional / equity) * 100 : null;
  const riskPerShare = pick.stopLoss != null && pick.limitPrice != null ? Math.abs(pick.limitPrice - pick.stopLoss) : null;
  // Options (Phase A) are always `side: "BUY"` (buying a call OR a put,
  // never selling to open) - side/isBuy can't distinguish a bullish call
  // from a bearish put, so every option-aware branch below reads
  // isOption/contractType instead.
  const isOption = pick.isOption === true;
  const contractLabel = isOption ? (pick.contractType ?? '').toUpperCase() : '';

  const submit = (outcome: 'approved' | 'declined') => {
    if (disabled || window.isClosed()) return;
    decide.mutate(
      { proposalId: pick.id, outcome, exitMode: outcome === 'approved' ? exitMode : undefined },
      { onSuccess: (res) => { setResult(res); setRetry(false); } },
    );
  };

  return (
    <>
      <BackBar onBack={back} />

      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end', gap: 20, flexWrap: 'wrap' }}>
        <Stack gap={8}>
          <Row gap={14} style={{flexWrap:"wrap"}}>
            <CompanyLogo symbol={pick.symbol} size={48} />
            <span className="pg-h1 pg-num">{pick.symbol}</span>
            {isOption ? (
              <Pill tone={pick.contractType === 'put' ? 'bear' : 'bull'}>{contractLabel}</Pill>
            ) : (
              <Pill tone={pick.side === 'BUY' ? 'bull' : 'bear'}>{pick.side}</Pill>
            )}
            <ScorePill score={conviction} />
          </Row>
          <span className="pg-body-sm">
            {isOption
              ? `$${pick.strike?.toFixed(2) ?? '—'} strike · ${pick.qty} contract${pick.qty === 1 ? '' : 's'} · exp ${pick.expiryDate ?? '—'}`
              : `${pick.qty} shares · ${pick.orderType === 'LIMIT' && pick.limitPrice ? `limit ${money(pick.limitPrice,currencyOf(pick.symbol),2)}` : 'market order'}`} ·
            proposed {ago(pick.proposedAt)}
          </span>
        </Stack>
        <Stack gap={4} style={{ alignItems: 'flex-end' }}>
          {window.label && (
            <Pill>{expired ? 'Expired' : window.closed ? 'Window closed' : `${window.label} left`}</Pill>
          )}
          <Label>Estimated notional</Label>
          <Numeral size={36}>{money(pick.estimatedNotional,currencyOf(pick.symbol),2)}</Numeral>
        </Stack>
      </Row>

      <div className="pg-grid pg-fade-up">
        <Cell span={8}>
          <Card className="db-case-rail">
            <Row gap={8}>
              {(['bull', 'bear'] as const).map((caseSide) => (
                <button
                  key={caseSide}
                  type="button"
                  className={`pg-btn pg-btn-${side === caseSide ? 'primary' : 'secondary'} pg-btn-sm`}
                  style={{ flex: 1 }}
                  aria-pressed={side === caseSide}
                  onClick={() => setSide(caseSide)}
                >
                  {caseSide === 'bull' ? 'Bull case' : 'Bear case'}
                </button>
              ))}
            </Row>
            <div key={side} className={`db-case-slide db-case-${side}`}>
              <CaseTile title={side === 'bull' ? 'Bull case' : 'Bear case'} body={side === 'bull' ? pick.bullCase : pick.bearCase} tone={side} />
            </div>
          </Card>
        </Cell>

        {/* ── Decision rail ───────────────────────────────────── */}
        <Cell span={4}>
          <Card style={{ gap: 16 }}>
            <CardHead label="Your decision" />

            <Stack gap={8}>
              <Label>Who owns the exit</Label>
              <Row gap={8}>
                {(['agent', 'manual'] as ExitMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`pg-btn pg-btn-${exitMode === mode ? 'primary' : 'secondary'} pg-btn-sm`}
                    onClick={() => setExitMode(mode)}
                    aria-pressed={exitMode === mode}
                    aria-label={`Exit handled by ${mode}`}
                    style={{ flex: 1 }}
                  >
                    {mode === 'agent' ? 'Agent' : 'Me'}
                  </button>
                ))}
              </Row>
              <div key={exitMode} className={`pg-inset db-case-slide db-case-${exitMode === 'agent' ? 'bull' : 'bear'}`}>
                {exitMode === 'agent' ? (
                  <Stack gap={5}>
                    <Label>Agent exit plan</Label>
                    {pick.stopLoss != null && <span className="pg-caption">Stop {money(pick.stopLoss, currencyOf(pick.symbol), 2)}</span>}
                    {pick.targetPrice != null && <span className="pg-caption">Target {money(pick.targetPrice, currencyOf(pick.symbol), 2)}</span>}
                    {pick.timeStopDays != null && <span className="pg-caption">Time stop {pick.timeStopDays}d</span>}
                    {isOption && <span className="pg-caption">The agent manages the options exit without broker brackets.</span>}
                  </Stack>
                ) : (
                  <Stack gap={5}>
                    <Label>You manage the exit</Label>
                    <span className="pg-caption">You will close the position. No stop, target, or timed exit will be placed by the agent.</span>
                  </Stack>
                )}
              </div>
            </Stack>

            {riskBlocked && result ? (
              <div className="pg-inset db-risk-verdict pg-fade-up" role="alert">
                <Row gap={8}>
                  <span style={{ color: 'var(--pg-bear-text)' }}>
                    <IconShield size={15} />
                  </span>
                  <Label>Order blocked at review</Label>
                </Row>
                <div className="pg-num pg-bear" style={{ marginTop: 6, fontSize: 13 }}>
                  {result.riskVetoRule && ruleLabel(result.riskVetoRule)}
                </div>
                <span className="pg-caption">No order was sent.</span>
                <span className="pg-caption">{result.riskReason ?? 'The risk check refused this order.'}</span>
              </div>
            ) : null}

            {decide.isError ? <span className="pg-body-sm pg-bear">Decision failed — try again.</span> : null}

            <Stack gap={10}>
              <Button
                kind="primary"
                onClick={() => riskBlocked && !retry ? setRetry(true) : submit('approved')}
                disabled={disabled}
                title={isDemo ? DEMO_DISABLED_REASON : undefined}
                ariaLabel={
                  window.closed ? 'Window closed' : riskBlocked && !retry ? 'Review again' : isOption
                    ? `Approve ${pick.qty} ${pick.symbol} ${contractLabel} $${pick.strike ?? ''}`
                    : `Approve ${pick.side} ${pick.qty} ${pick.symbol}`
                }
              >
                <IconCheck size={16} />
                {decide.isPending
                  ? 'Submitting…'
                  : window.closed ? 'Window closed'
                    : riskBlocked && !retry ? 'Review again'
                  : isOption
                    ? `Approve ${pick.qty} ${pick.symbol} ${contractLabel} $${pick.strike ?? ''}`
                    : `Approve ${pick.side} ${pick.qty} ${pick.symbol}`}
              </Button>
              <Button
                onClick={() => submit('declined')}
                disabled={disabled}
                title={isDemo ? DEMO_DISABLED_REASON : undefined}
                ariaLabel={`Pass on ${pick.symbol}`}
              >
                <IconCross size={16} />
                Pass
              </Button>
            </Stack>

            {archiveId && (window.closed || !current || riskBlocked) && (
              <Button onClick={() => go({ name: 'decisions', id: archiveId })}>Open decision trace</Button>
            )}

            {isDemo ? (
              <span className="pg-caption pg-dim">{DEMO_DISABLED_REASON}.</span>
            ) : (
              <span className="pg-caption">
                Approving routes through the deterministic risk gate one more time before the order is sent.
              </span>
            )}
          </Card>
        </Cell>

        {/* ── Deterministic risk checks ───────────────────────── */}
        <Cell span={7}>
          <Card>
            <CardHead
              label="Deterministic risk checks"
              right={<Pill>PYTHON · NOT THE MODEL</Pill>}
            />
            <table className="pg-table">
              <thead>
                <tr>
                  <th>Rule</th>
                  <th>Reads</th>
                  <th className="pg-num-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {isOption ? (
                  <>
                    <CheckRow
                      rule="options_premium_size"
                      reads="Sized from a premium-at-risk budget, not an ATR stop"
                      value={pick.ask != null ? money(pick.ask,currencyOf(pick.symbol),2) : '—'}
                      ok={pick.ask != null}
                    />
                    <CheckRow
                      rule="illiquid_contract"
                      reads="Open interest / volume / spread floor at selection time"
                      value={pick.openInterest != null ? `${pick.openInterest.toLocaleString('en-US')} OI` : '—'}
                      ok={pick.openInterest != null}
                    />
                    <CheckRow
                      rule="iv_unavailable"
                      reads="Missing IV is a hard reject, not a neutral pass"
                      value={pick.impliedVolatility != null ? `${(pick.impliedVolatility * 100).toFixed(1)}% IV` : '—'}
                      ok={pick.impliedVolatility != null}
                    />
                    <CheckRow
                      rule="max_premium_pct"
                      reads="Premium as a share of equity"
                      value={concentration != null ? `${concentration.toFixed(2)}%` : '—'}
                      ok={concentration != null && concentration <= 2}
                    />
                    <CheckRow
                      rule="time_stop"
                      reads="Expiry sweep force-surfaces the position before assignment risk"
                      value={pick.timeStopDays != null ? `${pick.timeStopDays}d` : '—'}
                      ok={pick.timeStopDays != null}
                    />
                  </>
                ) : (
                  <>
                    <CheckRow
                      rule="atr_position_size"
                      reads="Stop placed off ATR, size derived from it"
                      value={pick.stopLoss != null ? money(pick.stopLoss,currencyOf(pick.symbol),2) : '—'}
                      ok={pick.stopLoss != null}
                    />
                    <CheckRow
                      rule="reward_risk_floor"
                      reads="Target must clear the R-multiple floor"
                      value={pick.rMultiple != null ? `${pick.rMultiple.toFixed(2)}R` : '—'}
                      ok={pick.rMultiple != null && pick.rMultiple >= 1}
                    />
                    <CheckRow
                      rule="max_position_pct"
                      reads="Notional as a share of equity"
                      value={concentration != null ? `${concentration.toFixed(2)}%` : '—'}
                      ok={concentration != null && concentration <= 25}
                    />
                    <CheckRow
                      rule="time_stop"
                      reads="Agent flattens if neither stop nor target hits"
                      value={pick.timeStopDays != null ? `${pick.timeStopDays}d` : '—'}
                      ok={pick.timeStopDays != null}
                    />
                    <CheckRow
                      rule="risk_per_share"
                      reads="Entry to stop distance"
                      value={riskPerShare != null ? money(riskPerShare,currencyOf(pick.symbol),2) : '—'}
                      ok={riskPerShare != null}
                    />
                  </>
                )}
              </tbody>
            </table>

            {pick.informationalFlags && pick.informationalFlags.length > 0 ? (
              <Stack gap={8}>
                <Label>Informational flags</Label>
                <Row gap={8} style={{ flexWrap: 'wrap' }}>
                  {pick.informationalFlags.map((flag) => (
                    <Pill key={flag} tone="bear" title={humanize(flag)}>
                      {ruleLabel(flag)}
                    </Pill>
                  ))}
                </Row>
                <span className="pg-caption">Non-blocking. The engine surfaced them; it did not veto on them.</span>
              </Stack>
            ) : null}
          </Card>
        </Cell>

        {/* ── Order plan + rationale ──────────────────────────── */}
        <Cell span={5}>
          <Stack gap={20} style={{ flex: 1 }}>
            <Card>
              <CardHead label="Order plan" />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                {isOption ? (
                  <>
                    <PlanCell label="Contract" value={contractLabel || '—'} />
                    <PlanCell label="Quantity" value={`${pick.qty} contract${pick.qty === 1 ? '' : 's'}`} />
                    <PlanCell label="Strike" value={pick.strike != null ? money(pick.strike,currencyOf(pick.symbol),2) : '—'} />
                    <PlanCell label="Expiry" value={pick.expiryDate ?? '—'} />
                    <PlanCell label="Premium (ask)" value={pick.ask != null ? money(pick.ask,currencyOf(pick.symbol),2) : '—'} />
                    {exitMode === 'agent' && <PlanCell label="Stop / target" value="No bracket on options" />}
                  </>
                ) : (
                  <>
                    <PlanCell label="Side" value={pick.side} />
                    <PlanCell label="Quantity" value={String(pick.qty)} />
                    <PlanCell label="Type" value={pick.orderType} />
                    <PlanCell label="Limit" value={pick.limitPrice != null ? money(pick.limitPrice,currencyOf(pick.symbol),2) : 'Market'} />
                    {exitMode === 'agent' && (
                      <>
                        <PlanCell label="Stop loss" value={pick.stopLoss != null ? money(pick.stopLoss,currencyOf(pick.symbol),2) : '—'} />
                        <PlanCell label="Target" value={pick.targetPrice != null ? money(pick.targetPrice,currencyOf(pick.symbol),2) : '—'} />
                      </>
                    )}
                  </>
                )}
              </div>
              <Stack gap={6}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Label>Risk level</Label>
                  <span className="pg-caption pg-num">{pick.riskLevel}/5</span>
                </Row>
                <ScoreBar score={(6 - pick.riskLevel) * 20} />
              </Stack>
            </Card>

            <Card>
              <CardHead label="Council rationale" />
              <p className="pg-body-md">{decisionText(pick.rationale)}</p>
            </Card>
          </Stack>
        </Cell>
      </div>
    </>
  );
}

function BackBar({ onBack }: { onBack: () => void }) {
  return (
    <Row>
      <Button kind="ghost" onClick={onBack} ariaLabel="Back">
        <IconBack size={16} />
        Back
      </Button>
    </Row>
  );
}

function CaseTile({ title, body, tone }: { title: string; body: string; tone: 'bull' | 'bear' }) {
  const accent = tone === 'bull' ? 'var(--pg-bull-text)' : 'var(--pg-bear-text)';
  const wash = tone === 'bull' ? 'var(--pg-bull-wash)' : 'var(--pg-bear-wash)';
  return (
    <Card style={{ gap: 12, backgroundImage: `linear-gradient(160deg, ${wash}, transparent 55%)` }}>
      <Row gap={8}>
        <span aria-hidden style={{ color: accent, fontSize: 12 }}>
          {tone === 'bull' ? '▲' : '▼'}
        </span>
        <Label style={{ color: accent }}>{title}</Label>
      </Row>
      <p className="pg-body-md">{body}</p>
    </Card>
  );
}

function PlanCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="pg-inset">
      <Label>{label}</Label>
      <div style={{ marginTop: 6 }}>
        <Numeral size={16}>{value}</Numeral>
      </div>
    </div>
  );
}

function CheckRow({
  rule,
  reads,
  value,
  ok,
}: {
  rule: string;
  reads: string;
  value: string;
  ok: boolean;
}) {
  return (
    <tr>
      <td>
        <Row gap={8}>
          <span aria-hidden style={{ color: ok ? 'var(--pg-bull-text)' : 'var(--pg-outline)', display: 'flex' }}>
            {ok ? <IconCheck size={14} /> : <IconCross size={14} />}
          </span>
          <span className="pg-num" style={{ fontSize: 13 }}>
            {ruleLabel(rule)}
          </span>
        </Row>
      </td>
      <td className="pg-body-sm">{reads}</td>
      <td className="pg-num-right">{value}</td>
    </tr>
  );
}
