import { DrawdownMeter } from '@/components/daybook/DrawdownMeter';
import { useAcknowledgeBreaker, useCircuitBreaker } from '@/hooks/useCircuitBreaker';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';

import { useNav } from './nav';
import { Button, Row } from './primitives';

export function TradingProtection() {
  const { data } = useCircuitBreaker();
  const acknowledge = useAcknowledgeBreaker();
  const { go } = useNav();
  const isDemo = useIsDemoSession();
  if (!data?.halted) return null;

  return (
    <section className="pg-card" aria-label="Trading protection"
      style={{ background: '#542c23', color: 'white', gap: 12, marginBottom: 16 }}>
      <div role="alert">
        <h2 className="pg-h3" style={{ color: 'inherit' }}>Trading halted</h2>
        <p className="pg-body-sm" style={{ color: 'inherit' }}>
          {data.reason ?? 'The daily drawdown limit was reached.'} New buys are blocked. Sells to flatten remain available.
        </p>
      </div>
      <DrawdownMeter data={data} />
      {acknowledge.isError ? <p role="alert">Could not resume trading. Try again.</p> : null}
      <Row gap={8} style={{ flexWrap: 'wrap' }}>
        <Button kind="primary" onClick={() => go({ name: 'positions' })}>Review positions</Button>
        <Button kind="secondary" disabled={acknowledge.isPending || isDemo} title={isDemo ? DEMO_DISABLED_REASON : undefined} onClick={() => {
          if (window.confirm('Resume trading for today after the daily drawdown halt? This allows new buys again.')) {
            acknowledge.mutate();
          }
        }}>
          {acknowledge.isPending ? 'Acknowledging…' : 'Acknowledge & resume'}
        </Button>
      </Row>
    </section>
  );
}
