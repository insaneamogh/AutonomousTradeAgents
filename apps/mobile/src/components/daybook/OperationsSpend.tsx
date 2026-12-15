import { Line, Panel, count, usd, type Report } from './OperationsShared';

export function OperationsSpend({ d }: { d: Report }) {
  const s = d.spend;
  return (
    <Panel title="Model spend and tenants" data={s}>
      {s && (
        <>
          <Line strong>
            Spend today: {usd(s.spentUsd)} of {usd(s.limitUsd)} (UTC day)
          </Line>
          <Line strong>
            Model calls today: {s.calls} {s.callLimit == null ? '(no cap in this mode)' : `of ${s.callLimit}`}
          </Line>
          <Line>
            Fallback model calls {count(s.fallbackCalls)} · degraded decisions {s.degradedDecisions}
          </Line>
          <Line strong>Signed-in users: {s.signedInUsers}</Line>
          <Line strong>
            Broker accounts shared by more than one user: {s.sharedAccounts}
            {s.sharedAccounts > 0 ? ' (must be zero)' : ''}
          </Line>
          <Line>Active connections without an account number: {s.unverifiedAccounts}</Line>
        </>
      )}
    </Panel>
  );
}
