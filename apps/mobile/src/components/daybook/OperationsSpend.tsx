import { StyledText, Panel, count, usd, type Report } from './OperationsShared';

export function OperationsSpend({ d }: { d: Report }) {
  const s = d.spend;
  return (
    <Panel title="Model spend and tenants" data={s}>
      {s && (
        <>
          <StyledText strong>
            Spend today: {usd(s.spentUsd)} of {usd(s.limitUsd)} (UTC day)
          </StyledText>
          <StyledText strong>
            Model calls today: {s.calls}{' '}
            {s.callLimit == null ? '(no cap in this mode)' : `of ${s.callLimit}`}
          </StyledText>
          <StyledText>
            Fallback model calls {count(s.fallbackCalls)} · degraded decisions {s.degradedDecisions}
          </StyledText>
          <StyledText strong>Signed-in users: {s.signedInUsers}</StyledText>
          <StyledText strong>
            Broker accounts shared by more than one user: {s.sharedAccounts}
            {s.sharedAccounts > 0 ? ' (must be zero)' : ''}
          </StyledText>
          <StyledText>
            Active connections without an account number: {s.unverifiedAccounts}
          </StyledText>
        </>
      )}
    </Panel>
  );
}
