import { decisionEvidence, decisionText, eventTitle, fitReasons, isBlocked, strategyLabel } from './decisionText';

it('formats selector names and directional checks', () => {
  expect(strategyLabel('momentum')).toBe('Momentum');
  expect(strategyLabel('sma_crossover')).toBe('SMA crossover');
  expect(fitReasons('sma_crossover_short:price_vs_20dma+price_vs_50dma+not_overextended')).toEqual([
    'SMA crossover · Short', 'Price vs. 20-day moving average', 'Price vs. 50-day moving average', 'Price is not overextended',
  ]);
  expect(fitReasons('momentum_long:trend_regime_aligned')[0]).toBe('Momentum · Long');
});
it('preserves signs, precision and sizing information', () => {
  expect(fitReasons('DRAM +6.78% above 20-DMA, marubozu_bull')).toEqual(['DRAM +6.78% above 20-DMA, bullish marubozu']);
  expect(decisionText('Held: drawdown_halt_active.')).toBe('Held: Drawdown circuit breaker active.');
  expect(decisionText('DRAM | Sizing (atr): LONG ATR-sized: risk_dollars=$280.16 stop=$6.01/share (2.0x ATR 3.0063) qty=46 notional=$2748.04'))
    .toBe('DRAM\nLong position sized by ATR\nRisk $280.16\nStop $6.01/share (2.0x ATR 3.0063)\nQuantity 46\nNotional $2748.04');
  expect(fitReasons('price_vs_20dma+not_overextended')).toEqual(['Price vs. 20-day moving average · Price is not overextended']);
  expect(decisionText('MDT — sma crossover fit')).toBe('MDT — SMA crossover fit');
  expect(fitReasons(null)).toEqual([]);
});

it('distinguishes an ordinary hold from a recorded veto, including older timelines', () => {
  const hold = { finalAction: 'HOLD', riskApproved: false, riskVetoRule: null };
  expect(isBlocked(hold)).toBe(false);
  expect(isBlocked({ ...hold, riskVetoRule: 'drawdown_halt_active' })).toBe(true);
  expect(isBlocked({ ...hold, finalAction: 'VETOED' })).toBe(true);
  expect(isBlocked({ ...hold, riskApproved: true, riskVetoRule: 'stale' })).toBe(false);
  const title = 'Council held MDT — sma_crossover fit, but the drafter said no';
  expect(eventTitle(title, 'Refused before any model call by the deterministic pre-flight: drawdown_halt_active.')).toContain('Preflight');
  expect(eventTitle(title, 'No entry')).toContain('SMA crossover fit');
});

it('shows the market date and model review without revealing broker identifiers', () => {
  expect(decisionEvidence({decisionSource: 'quant', priceDay: '2026-12-11', account_number: 'private'}))
    .toBe('Quantitative rules · Prices through 2026-12-11');
  expect(decisionEvidence({decisionSource: 'model', reviewTrigger: 'news_coverage_burst',
    reviewVerdict: 'HOLD', reviewCached: true})).toBe('Model analysis · News coverage burst · HOLD · Cached review');
  expect(decisionEvidence({})).toBe('');
});

it('names recorded risk rules in headings and within council prose', () => {
  expect(strategyLabel('short_gross_exposure_cap')).toBe('Total short exposure cap');
  expect(decisionText('Veto: event_check_failed')).toBe('Veto: Event review unavailable');
  expect(decisionText('min_council_confidence')).toBe('Council confidence too low');
});
