import { StyleSheet, View } from 'react-native';
import { StyledText, Panel, count, fixed, label, usd, type Report } from './OperationsShared';

export function OperationsPaper({ d }: { d: Report }) {
  const p = d.paper;
  return (
    <Panel title="Paper results" data={p}>
      {p && (
        <>
          <StyledText>
            Alpaca paper entries, last 180 days, USD. Ghost P&L is not included here.
          </StyledText>
          <StyledText strong>
            Unrealized {usd(p.account?.unrealized)} · max drawdown{' '}
            {fixed(p.account?.maxDrawdownPct, '%')} (your account snapshot)
          </StyledText>
          {p.rows.length === 0 && <StyledText>No verified paper entries.</StyledText>}
          {p.rows.map((r) => (
            <View key={r.mode + String(r.strategy)} style={styles.result}>
              <StyledText strong>
                {label(r.strategy ?? 'Unclassified')} · {label(r.mode)}
              </StyledText>
              <StyledText>
                Realized {usd(r.realized)} · fill rate{' '}
                {r.orders ? fixed((100 * r.filled) / r.orders, '%') : 'unavailable'} ({r.filled} of{' '}
                {r.orders}) · average cost vs limit {fixed(r.slippage_bps, ' bps')}
              </StyledText>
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
          <StyledText>
            Today, UTC, all users. {f.evaluated} evaluated, {f.modelReviews} reviewed by the model.
          </StyledText>
          {f.steps.map((s) => (
            <StyledText key={s.key} strong>
              {s.label}: {count(s.count)}
            </StyledText>
          ))}
          {f.vetoes.length === 0 && <StyledText>No vetoes today.</StyledText>}
          {f.vetoes.map((v) => (
            <StyledText key={v.kind + v.rule}>
              {v.kind === 'event' ? 'Event veto' : 'Risk veto'} · {label(v.rule)}: {v.total}
            </StyledText>
          ))}
        </>
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({
  result: { gap: 2 },
});
