import {MarketScan} from '@/components/daybook/AgentProgress';
/** Strategies — per-strategy performance from the Reflection ledger. */

import { StrategyLab } from '@/components/daybook';
import { useStrategiesPerformance } from '@/hooks/useStrategiesPerformance';

import { ago, signedPct, signedUsd, tone } from '../format';
import { useNav } from '../nav';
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

export function StrategiesScreen() {
  const perf = useStrategiesPerformance(30);
  const { go } = useNav();

  const tools = (
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 360px),1fr))',alignItems:'start',gap:24}}>
      <MarketScan />
      <StrategyLab />
    </div>
  );

  if (perf.isError) {
    return (
      <>{tools}<DataStreamInterrupted
        code="STRATEGIES_READ_FAILED"
        node="api · /v1/strategies/performance"
        onRetry={() => void perf.refetch()}
      /></>
    );
  }

  const rows = perf.data?.strategies ?? [];
  const decisions = rows.reduce((s, r) => s + r.decisionsInWindow, 0);
  const wins = rows.reduce((s, r) => s + r.wins, 0);
  const losses = rows.reduce((s, r) => s + r.losses, 0);
  const realized = rows.reduce((s, r) => s + r.realizedPnl, 0);
  const hitRate = wins + losses > 0 ? (wins / (wins + losses)) * 100 : null;

  return (
    <>
      <PageHead
        title="Agents"
        sub="Review the trades each strategy selected and how its confidence changed after closing."
        right={<Pill>{perf.data ? `${perf.data.windowDays}D WINDOW` : '30D WINDOW'}</Pill>}
      />

      {tools}
      <div className="pg-grid pg-fade-up">
        <Cell span={3}>
          <StatTile label="Strategies" value={String(rows.length)} loading={perf.isLoading} caption="Registered and eligible" />
        </Cell>
        <Cell span={3}>
          <StatTile
            label="Decisions"
            value={String(decisions)}
            loading={perf.isLoading}
            caption="In the window"
            accessory={
              <Button size="sm" kind="ghost" onClick={() => go({ name: 'decisions' })} ariaLabel="Browse every decision">
                View all →
              </Button>
            }
          />
        </Cell>
        <Cell span={3}>
          <StatTile
            label="Hit rate"
            value={hitRate != null ? `${hitRate.toFixed(0)}%` : '—'}
            caption={`${wins}W · ${losses}L`}
            tone={hitRate != null && hitRate >= 50 ? 'bull' : 'neutral'}
            loading={perf.isLoading}
          />
        </Cell>
        <Cell span={3}>
          <StatTile
            label="Realised P&L"
            value={signedUsd(realized)}
            caption="Closed trades in the window"
            tone={tone(realized)}
            loading={perf.isLoading}
          />
        </Cell>

        {perf.isLoading || rows.length === 0 ? (
          <Cell span={12}>
            <Card>
              <CardHead label="Per-strategy performance" />
              {perf.isLoading ? <SkelRows rows={5} h={22} /> : <p>No strategies have reported results yet.</p>}
            </Card>
          </Cell>
        ) : (
          rows.map((s) => (
            <Cell span={4} key={s.strategyId}>
              <Card style={{ gap: 14 }}>
                <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <Stack gap={3}>
                    <span className="pg-h3" style={{ fontSize: 18 }}>
                      {s.displayName}
                    </span>
                  </Stack>
                  <Pill tone={s.realizedPnl > 0 ? 'bull' : s.realizedPnl < 0 ? 'bear' : 'neutral'}>
                    {signedUsd(s.realizedPnl)}
                  </Pill>
                </Row>

                <Stack gap={6}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Label>Confidence</Label>
                    <span className="pg-caption pg-num">{Math.round(s.confidence * 100)}/100</span>
                  </Row>
                  <ScoreBar score={s.confidence * 100} />
                </Stack>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 10 }}>
                  <MiniCell label="Decisions" value={String(s.decisionsInWindow)} />
                  <MiniCell label="Record" value={`${s.wins}–${s.losses}`} />
                  <MiniCell
                    label="Avg win"
                    value={s.avgWinnerPct != null ? signedPct(s.avgWinnerPct, 1) : '—'}
                  />
                </div>

                <span className="pg-caption">
                  Last decision {ago(s.lastDecisionAt)} · last reflection {ago(s.lastReflectionAt)}
                </span>
              </Card>
            </Cell>
          ))
        )}
      </div>
    </>
  );
}

function MiniCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="pg-inset">
      <Label>{label}</Label>
      <div style={{ marginTop: 6 }}>
        <Numeral size={15}>{value}</Numeral>
      </div>
    </div>
  );
}
