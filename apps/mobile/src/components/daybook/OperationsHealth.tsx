import { StyledText, Panel, label, lag, type Report } from './OperationsShared';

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
          <StyledText strong>
            Postgres: {r.postgres.status === 'ok' ? 'reachable' : 'unavailable'}
          </StyledText>
          <StyledText strong>
            Redis:{' '}
            {r.redis.status === 'ok'
              ? 'reachable'
              : r.redis.status === 'down'
                ? 'unreachable'
                : 'not configured'}
          </StyledText>
          <StyledText>Market clock source: {r.marketOpenSource ?? 'unavailable'}</StyledText>
          {r.tasks.map((t) => (
            <StyledText key={t.key}>
              {t.label}: {t.at ? lag(t.lagSeconds) : 'no completion recorded'} (
              {SOURCE[t.source] ?? t.source})
            </StyledText>
          ))}
          {r.brokerTokens.length === 0 && <StyledText>Broker tokens: no connections</StyledText>}
          {r.brokerTokens.map((b) => (
            <StyledText key={b.broker + b.isPaper}>
              {label(b.broker)} {b.isPaper ? 'paper' : 'live'} tokens: {b.active - b.expired}{' '}
              active, {b.expired} expired, {b.inactive} inactive
            </StyledText>
          ))}
        </>
      )}
    </Panel>
  );
}
