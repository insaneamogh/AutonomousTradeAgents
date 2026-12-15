import { Line, Panel, label, lag, type Report } from './OperationsShared';

const SOURCE: Record<string, string> = {
  heartbeat: 'recorded by the worker',
  scanner: 'scheduler memory, this worker only',
  agent_decisions: 'newest decision, all users',
};

export function OperationsHealth({ d }: { d: Report }) {
  const r = d.runtime;
  return (
    <Panel title="Runtime health" data={r}>
      {r && (
        <>
          <Line strong>Postgres: {r.postgres.status === 'ok' ? 'reachable' : 'unavailable'}</Line>
          <Line strong>
            Redis: {r.redis.status === 'ok' ? 'reachable' : r.redis.status === 'down' ? 'unreachable' : 'not configured'}
          </Line>
          <Line>Market clock source: {r.marketOpenSource ?? 'unavailable'}</Line>
          {r.tasks.map((t) => (
            <Line key={t.key}>
              {t.label}: {t.at ? lag(t.lagSeconds) : 'no completion recorded'} ({SOURCE[t.source] ?? t.source})
            </Line>
          ))}
          {r.brokerTokens.length === 0 && <Line>Broker tokens: no connections</Line>}
          {r.brokerTokens.map((b) => (
            <Line key={b.broker + b.isPaper}>
              {label(b.broker)} {b.isPaper ? 'paper' : 'live'} tokens: {b.active - b.expired} active, {b.expired} expired,{' '}
              {b.inactive} inactive
            </Line>
          ))}
        </>
      )}
    </Panel>
  );
}
