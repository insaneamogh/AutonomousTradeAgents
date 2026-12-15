import { View } from 'react-native';
import { Line, Panel, count, fixed, label, usd, type Report } from './OperationsShared';

export function OperationsPaper({ d }: { d: Report }) {
  const p = d.paper;
  return (
    <Panel title="Paper results" data={p}>
      {p && (
        <>
          <Line>Alpaca paper entries, last 180 days, USD. Ghost P&L is not included here.</Line>
          <Line strong>
            Unrealized {usd(p.account?.unrealized)} · max drawdown {fixed(p.account?.maxDrawdownPct, '%')} (your account snapshot)
          </Line>
          {p.rows.length === 0 && <Line>No verified paper entries.</Line>}
          {p.rows.map((r) => (
            <View key={r.mode + String(r.strategy)} style={{ gap: 2 }}>
              <Line strong>
                {label(r.strategy ?? 'Unclassified')} · {label(r.mode)}
              </Line>
              <Line>
                Realized {usd(r.realized)} · fill rate {r.orders ? fixed((100 * r.filled) / r.orders, '%') : 'unavailable'} ({r.filled} of{' '}
                {r.orders}) · average cost vs limit {fixed(r.slippage_bps, ' bps')}
              </Line>
            </View>
          ))}
        </>
      )}
    </Panel>
  );
}

export function OperationsFunnel({ d }: { d: Report }) {
  const f = d.funnel;
  return (
    <Panel title="Funnel and vetoes" data={f}>
      {f && (
        <>
          <Line>Today, UTC, all users. {f.evaluated} evaluated, {f.modelReviews} reviewed by the model.</Line>
          {f.steps.map((s) => (
            <Line key={s.key} strong>
              {s.label}: {count(s.count)}
            </Line>
          ))}
          {f.vetoes.length === 0 && <Line>No vetoes today.</Line>}
          {f.vetoes.map((v) => (
            <Line key={v.kind + v.rule}>
              {v.kind === 'event' ? 'Event veto' : 'Risk veto'} · {label(v.rule)}: {v.total}
            </Line>
          ))}
        </>
      )}
    </Panel>
  );
}
