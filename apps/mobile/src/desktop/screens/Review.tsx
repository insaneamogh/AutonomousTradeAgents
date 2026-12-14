/** Review — grade closed decisions; the operator half of the calibration loop. */

import { decisionText, strategyLabel } from '@/lib/decisionText';
import { useRef, useState } from 'react';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { CompanyLogo } from '@/components/daybook';
import { useGradeDecision, useReviewAgreement, useReviewQueue } from '@/hooks/useReview';
import type { Grade, ReviewQueueItem } from '@/hooks/useReview';

import { ago, currencyOf, signedMoney, tone, money } from '../format';
import { CalibrationPanel } from '../components/Calibration';
import { useNav } from '../nav';
import { IconCheck, IconCross } from '../icons';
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
  ScoreBar,
  SkelRows,
  Stack,
  StatTile,
} from '../primitives';

export function ReviewScreen({ initialDecisionId, showCalibration }: { initialDecisionId?: string; showCalibration?: boolean } = {}) {
  const { go, back, canGoBack } = useNav();
  if (showCalibration) {
    return (
      <>
        <PageHead title="Calibration" sub="Your grades compared with agent reflection." right={<Button onClick={() => canGoBack ? back() : go({ name: 'review' })}>View reviews</Button>} />
        <CalibrationPanel />
      </>
    );
  }
  return <ReviewQueue initialDecisionId={initialDecisionId} />;
}

function ReviewQueue({ initialDecisionId }: { initialDecisionId?: string }) {
  const { go } = useNav();
  const isDemo = useIsDemoSession();
  const queue = useReviewQueue(30);
  const agreement = useReviewAgreement(30);
  const grade = useGradeDecision(30);
  const [saved, setSaved] = useState<{ id: string; symbol: string } | null>(null);
  const [reviewedTarget, setReviewedTarget] = useState(false);
  const inFlight = useRef(false);

  if (queue.isError && !queue.data) {
    return (
      <DataStreamInterrupted code="REVIEW_READ_FAILED" node="api · /v1/review/queue" onRetry={() => void queue.refetch()} />
    );
  }

  const items = queue.data?.items ?? [];
  const requested = items.find((item) => item.decisionId === initialDecisionId);
  const head = requested ?? items[0] ?? null;
  const total = queue.data?.totalInWindow ?? 0;
  const graded = queue.data?.gradedInWindow ?? 0;
  const upNext = items.filter((item) => item !== head);
  const saveGrade = (item: ReviewQueueItem, value: Grade) => {
    if (inFlight.current || isDemo) return;
    inFlight.current = true;
    setSaved(null);
    grade.mutate({ decisionId: item.decisionId, grade: value }, {
      onSuccess: () => {
        setSaved({ id: item.decisionId, symbol: item.symbol });
        if (item.decisionId === initialDecisionId) setReviewedTarget(true);
      },
      onSettled: () => { inFlight.current = false; },
    });
  };

  return (
    <>
      <PageHead
        title="Trade review"
        sub="Grade what closed. Agreement with the Reflection loop is how the agent earns autonomy."
        right={<Button onClick={() => go({ name: 'review', calibration: true })}>Calibration</Button>}
      />

      {queue.isError ? <Button size="sm" onClick={() => void queue.refetch()}>Couldn’t refresh queue · Retry</Button> : null}
      {initialDecisionId && !queue.isLoading && !requested && !reviewedTarget ? (
        <Card variant="dense">
          <p className="pg-body-sm">This decision is outside the current review queue.</p>
          <Button size="sm" onClick={() => go({ name: 'decisions', id: initialDecisionId })}>View decision history</Button>
        </Card>
      ) : null}

      <div className="pg-grid pg-fade-up">
        <Cell span={4}>
          <StatTile
            label="Agreement"
            value={agreement.data?.buckets.some((bucket) => bucket.operatorGrade !== 'skip' && bucket.count > 0) ? `${agreement.data.agreementPct.toFixed(0)}%` : '—'}
            caption={agreement.data ? `${agreement.data.totalReviewed} reviewed · 30d` : undefined}
            tone={agreement.data && agreement.data.agreementPct >= 60 ? 'bull' : 'neutral'}
            loading={agreement.isLoading}
          />
        </Cell>
        <Cell span={4}>
          <StatTile label="Queue" value={String(items.length)} caption="Awaiting your grade" loading={queue.isLoading} />
        </Cell>
        <Cell span={4}>
          <StatTile
            label="Graded"
            value={queue.data ? String(queue.data.gradedInWindow) : '—'}
            caption={total > 0 ? `of ${total} in this window` : "This window"}
            loading={queue.isLoading}
          />
        </Cell>

        <Cell span={7}>
          {queue.isLoading ? (
            <Card>
              <SkelRows rows={6} h={20} />
            </Card>
          ) : head == null ? (
            <Card style={{ gap: 10 }}>
              <Label>Queue clear</Label>
              <p className="pg-body-lg">Nothing left to grade in this window.</p>
              <p className="pg-body-sm">Closed decisions with recorded outcomes appear here when they become available.</p>
            </Card>
          ) : (
            <GradeCard
              key={head.decisionId}
              item={head}
              onGrade={(g) => saveGrade(head, g)}
              busy={grade.isPending || isDemo}
            />
          )}
        </Cell>

        <Cell span={5}>
          <Card>
            <CardHead label="Review progress" right={queue.data ? <Pill>{graded} of {total}</Pill> : undefined} />
            {total > 0 ? (
              <div className="db-review-progress" role="progressbar" aria-label="Review progress" aria-valuenow={graded} aria-valuemax={total} aria-valuemin={0}>
                <ScoreBar score={(graded / total) * 100} />
              </div>
            ) : null}
            <div aria-live="polite">
              {isDemo ? <p className="pg-body-sm">{DEMO_DISABLED_REASON}</p> : grade.isPending ? (
                <p className="pg-body-sm">Saving review…</p>
              ) : grade.isError ? (
                <p className="pg-body-sm pg-bear">Couldn’t save this review. Try again.</p>
              ) : saved ? (
                <p key={saved.id} className="pg-inset pg-body-sm pg-fade-up">✓ {saved.symbol} review saved</p>
              ) : null}
            </div>
            <CardHead label="Up next" />
            {queue.isLoading ? (
              <SkelRows rows={4} h={18} />
            ) : upNext.length === 0 ? (
              <p className="pg-body-sm">No additional decisions in the queue.</p>
            ) : (
              <table className="pg-table">
                <thead>
                  <tr>
                    <th>Ticker</th>
                    <th>Triggered</th>
                    <th className="pg-num-right">Realised</th>
                  </tr>
                </thead>
                <tbody>
                  {upNext.slice(0, 7).map((item) => (
                    <tr key={item.decisionId}>
                      <td>
                        <Numeral size={14} weight={600}>
                          {item.symbol}
                        </Numeral>
                      </td>
                      <td className="pg-caption">{ago(item.triggeredAt)}</td>
                      <td className="pg-num-right">
                        <span className={(item.realizedPnl ?? 0) < 0 ? 'pg-bear' : 'pg-bull'}>
                          {signedMoney(item.realizedPnl, currencyOf(item.symbol), 2)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </Cell>
      </div>
    </>
  );
}

function GradeCard({
  item,
  busy,
  onGrade,
}: {
  item: ReviewQueueItem;
  busy: boolean;
  onGrade: (grade: Grade) => void;
}) {
  return (
    <Card variant="hero" className="pg-fade-up" style={{ gap: 16 }}>
      <Row style={{ flexWrap:"wrap",justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Stack gap={4}>
          <Row gap={12} style={{flexWrap:"wrap"}}>
            <CompanyLogo symbol={item.symbol} size={40} />
            <span className="pg-h2 pg-num">{item.symbol}</span>
            <Pill tone={item.side === 'BUY' ? 'bull' : 'bear'}>{item.side}</Pill>
            {item.regime ? <Pill>{item.regime.toUpperCase()}</Pill> : null}
          </Row>
          <span className="pg-caption">
            {strategyLabel(item.selectedStrategy) || 'strategy unrecorded'} · triggered {ago(item.triggeredAt)}
          </span>
        </Stack>
        <Stack gap={4} style={{ alignItems: 'flex-end' }}>
          <Label>Gross realized P&L</Label>
          <Numeral size={30} tone={tone(item.realizedPnl)}>
            {signedMoney(item.realizedPnl, currencyOf(item.symbol), 2)}
          </Numeral>
        </Stack>
      </Row>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 12 }}>
        <Cellette label="Qty" value={item.fillQty != null ? String(item.fillQty) : item.qty != null ? String(item.qty) : '—'} />
        <Cellette label="Avg fill" value={item.fillAvgPrice != null ? money(item.fillAvgPrice,currencyOf(item.symbol),2) : '—'} />
        <Cellette label="Selector conf" value={`${Math.round(item.selectorConfidence * 100)}%`} />
      </div>

      <Stack gap={6}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Label>Selector confidence</Label>
          <span className="pg-caption pg-num">{Math.round(item.selectorConfidence * 100)}/100</span>
        </Row>
        <ScoreBar score={item.selectorConfidence * 100} />
      </Stack>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div className="pg-inset" style={{ backgroundImage: 'linear-gradient(160deg, var(--pg-bull-wash), transparent 60%)' }}>
          <Label style={{ color: 'var(--pg-bull-text)' }}>Bull case</Label>
          <p className="pg-body-sm" style={{ marginTop: 6 }}>
            {decisionText(item.bullCase)}
          </p>
        </div>
        <div className="pg-inset" style={{ backgroundImage: 'linear-gradient(160deg, var(--pg-bear-wash), transparent 60%)' }}>
          <Label style={{ color: 'var(--pg-bear-text)' }}>Bear case</Label>
          <p className="pg-body-sm" style={{ marginTop: 6 }}>
            {decisionText(item.bearCase)}
          </p>
        </div>
      </div>

      <Row gap={12} style={{flexWrap:"wrap"}}>
        <Button kind="primary" onClick={() => onGrade('good')} disabled={busy} ariaLabel={`Grade the ${item.symbol} decision good`} style={{ flex: 1 }}>
          <IconCheck size={16} />
          Good call
        </Button>
        <Button onClick={() => onGrade('bad')} disabled={busy} ariaLabel={`Grade the ${item.symbol} decision bad`} style={{ flex: 1 }}>
          <IconCross size={16} />
          Bad call
        </Button>
        <Button kind="ghost" onClick={() => onGrade('skip')} disabled={busy} ariaLabel={`Skip grading ${item.symbol}`}>
          Skip
        </Button>
      </Row>
    </Card>
  );
}

function Cellette({ label, value }: { label: string; value: string }) {
  return (
    <div className="pg-inset">
      <Label>{label}</Label>
      <div style={{ marginTop: 6 }}>
        <Numeral size={16}>{value}</Numeral>
      </div>
    </div>
  );
}
