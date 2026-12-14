/**
 * Decisions — every council pass, browsable.
 *
 * Before this screen existed, a decision's id was only reachable if it
 * had been approved (Positions) or was still pending (Picks) — a
 * strategy-fit HOLD, the majority of any watchlist sweep, was invisible
 * the instant the sweep moved past it. This is the "58 decisions in this
 * window" the Strategies screen counts but never let you open.
 */

import { isBlocked, strategyLabel } from '@/lib/decisionText';
import { useEffect, useRef, useState } from 'react';

import { CompanyLogo } from '@/components/daybook';

import { useDecisions } from '@/hooks/useDecisions';
import type { DecisionsFilter } from '@/hooks/useDecisions';
import { useFunnel } from '@/hooks/useFunnel';

import { ContractFunnel } from '../components/ContractFunnel';
import { ago, ruleLabel } from '../format';
import {
  Card,
  CardHead,
  Cell,
  DataStreamInterrupted,
  PageHead,
  Pill,
  Row,
  SkelRows,
  Stack,
} from '../primitives';
import { TimelineCard } from '../TradeBiography';

/**
 * The single-run funnel for one decision, sourced from the SAME window
 * aggregate `useFunnel` already fetches (its `recent` list carries each
 * run's own stages) rather than a dedicated per-decision endpoint — there
 * isn't one; `docs/IMPL_CONTRACT_FUNNEL_UI.md` §1 only specifies the
 * window/aggregate shape. `recent` is bounded (most-recent N in the
 * window), so an older decision — or any equity one — legitimately has no
 * match here; that's normal, not an error, so this renders nothing rather
 * than an empty-state card.
 */
function DecisionFunnelCard({ decisionId }: { decisionId: string }) {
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

const ACTIONS: Array<{ id: DecisionsFilter['action'] | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'BUY', label: 'Buy' },
  { id: 'SELL', label: 'Sell' },
  { id: 'HOLD', label: 'Hold' },
  { id: 'VETOED', label: 'Blocked' },
];

function actionTone(action: string): 'bull' | 'bear' | 'neutral' {
  if (action === 'BUY') return 'bull';
  if (action === 'SELL') return 'bear';
  return 'neutral';
}

/** Why this row is what it is, at a glance — before opening the full
 * biography. Mirrors the three-way split the API's own summary makes. */
function outcomeLabel(d: {
  finalAction: string;
  riskApproved: boolean;
  riskVetoRule: string | null;
  selectedStrategy: string | null;
  userResponse: string | null;
}): string {
  if (isBlocked(d)) return d.riskVetoRule ? ruleLabel(d.riskVetoRule) : 'Blocked by risk checks';
  if (d.finalAction !== 'HOLD') {
    if (d.riskApproved) {
      return strategyLabel(d.userResponse) || 'Awaiting your decision';
    }
    return d.riskVetoRule ? `Blocked · ${ruleLabel(d.riskVetoRule)}` : 'Blocked by risk checks';
  }
  return d.selectedStrategy ? 'Agent chose to hold' : 'No matching strategy';
}

export function DecisionsScreen({initialId}: {initialId?: string}) {
  const [action, setAction] = useState<DecisionsFilter['action'] | 'all'>('all');
  const [search, setSearch] = useState('');
  const [q, setQuery] = useState('');
  const preview = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLButtonElement | null>(null);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(initialId ?? null);
  const limit = 25;

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setOffset(0);
    }, 230);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!selected || typeof document === 'undefined') return;
    preview.current?.focus();
    function closeOnEscape(event:KeyboardEvent) { if(event.key === 'Escape') closeDetail(); }
    document.addEventListener('keydown',closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [selected]);
  function closeDetail() {
    setSelected(null);
    source.current?.focus();
  }

  const decisions = useDecisions({
    action: action === 'all' ? undefined : action,
    q: q || undefined,
    limit,
    offset,
  });

  if (decisions.isError) {
    return (
      <DataStreamInterrupted
        code="DECISIONS_READ_FAILED"
        node="api · /v1/decisions"
        onRetry={() => void decisions.refetch()}
      />
    );
  }

  const rows = decisions.data?.decisions ?? [];
  const total = decisions.data?.total ?? 0;

  return (
    <>
      <PageHead
        title="Decision ledger"
        sub="Open a decision to trace the strategy, risk checks and order history."
        right={decisions.data ? <Pill>{total} {total === 1 ? 'decision' : 'decisions'}</Pill> : null}
      />

      <div className="pg-grid pg-fade-up">
        <Cell span={12}>
          <Row gap={8} style={{width:'100%', flexWrap: 'wrap' }}>
            {ACTIONS.map((a) => (
              <button
                key={a.id}
                type="button"
                className={`pg-btn pg-btn-${action === a.id ? 'primary' : 'secondary'} pg-btn-sm`}
                onClick={() => {
                  setSelected(null);
                  setAction(a.id);
                  setOffset(0);
                }}
                aria-pressed={action === a.id}
              >
                {a.label}
              </button>
            ))}
            <input
              className="pg-input"
              type="search"
              maxLength={120}
              placeholder="Search ticker, rule, strategy or reason"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSelected(null);
              }}
              style={{flex:'1 1 265px',minWidth:0}}
              aria-label="Search the decision ledger"
            />
            {search || action !== 'all' ? (
              <button className="db-link" onClick={() => {
                setSearch(''); setQuery(''); setOffset(0); setAction('all'); setSelected(null);
              }}>Clear filters</button>
            ) : null}
          </Row>
        </Cell>
      </div>

      <div className={selected ? 'db-ledger' : undefined}>
          <Card>
            <CardHead label="Agent decisions" />
            {decisions.isLoading ? (
              <SkelRows rows={8} h={20} />
            ) : rows.length === 0 ? (
              <div className="pg-empty">
                <p className="pg-empty-title">{q || action !== 'all' ? 'No matching decisions' : 'No decisions yet'}</p>
                <p className="pg-empty-body">
                  {q || action !== 'all'
                    ? 'Try another search or clear your filters.'
                    : 'Run a symbol in Approvals or wait for the next watchlist scan.'}
                </p>
              </div>
            ) : (
              <>
                <div>
                  {rows.map((d) => (
                    <button
                      type="button" key={d.id}
                      className="db-entry db-decision"
                      aria-pressed={selected === d.id}
                      onClick={(e) => {
                        source.current = e.currentTarget;
                        setSelected(d.id === selected ? null : d.id);
                      }}
                    >
                      <CompanyLogo symbol={d.symbol} size={38} />
                      <span style={{flex:1,minWidth:0,overflowWrap:'anywhere'}}>
                        <strong>{d.symbol}</strong> · {outcomeLabel(d)}
                        <small>
                          {d.selectedStrategy ? strategyLabel(d.selectedStrategy) + ' · ' + Math.round(d.selectorConfidence * 100) + '% fit' : 'No strategy'}
                          {d.regime ? ' · ' + strategyLabel(d.regime) + ' regime' : ''}
                        </small>
                      </span>
                      <span style={{textAlign:'right'}}>
                        <Pill tone={isBlocked(d) ? 'bear' : actionTone(d.finalAction)}>{isBlocked(d) ? 'Blocked' : d.finalAction}{d.approvalMode === 'auto' ? ' · Auto' : ''}</Pill>
                        <small>{ago(d.triggeredAt)}</small>
                      </span>
                    </button>
                  ))}
                </div>
                <Row style={{ justifyContent: 'space-between', marginTop: 4 }}>
                  <span className="pg-caption">
                    {offset + 1}–{Math.min(offset + limit, total)} of {total}
                  </span>
                  <Row gap={8}>
                    <button
                      type="button"
                      className="pg-btn pg-btn-secondary pg-btn-sm"
                      disabled={offset === 0}
                      onClick={() => setOffset(Math.max(0, offset - limit))}
                    >
                      Newer
                    </button>
                    <button
                      type="button"
                      className="pg-btn pg-btn-secondary pg-btn-sm"
                      disabled={offset + limit >= total}
                      onClick={() => setOffset(offset + limit)}
                    >
                      Older
                    </button>
                  </Row>
                </Row>
              </>
            )}
          </Card>
        {selected ? (
          <div key={selected} className="db-preview pg-fade-up pg-scroll" tabIndex={-1} ref={preview}>
            <Stack gap={20}>
              <TimelineCard decisionId={selected} onClose={closeDetail} />
              <DecisionFunnelCard decisionId={selected} />
            </Stack>
          </div>
        ) : null}
      </div>
    </>
  );
}
