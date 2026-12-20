import { vetoRuleLabels } from '@app/shared-types';

/** Presentation only. Keep wire keys and the stored decision unchanged. */
const phrases: Record<string, string> = {
  ...vetoRuleLabels,
  marubozu_bull: 'bullish marubozu',
  marubozu_bear: 'bearish marubozu',
  trend_regime_aligned: 'Trend matches the trade direction',
  not_overextended: 'Price is not overextended',
  risk_dollars: 'Risk',
  qty: 'Quantity',
};

function words(key: string): string {
  const k = key.toLowerCase();
  if (Object.hasOwn(phrases, k)) return phrases[k];
  const average = /^price_vs_(\d+)dma$/.exec(k);
  if (average) return 'Price vs. ' + average[1] + '-day moving average';
  return key.replace(/_/g, ' ').replace(/\b(sma|ema|rsi|atr|macd|vwap|adx|dmi|iv|pnl)\b/gi,
    s => s.toUpperCase());
}

export function strategyLabel(key?: string | null): string {
  const label = words(key?.trim() ?? '');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function decisionText(input?: string | null): string {
  return (input ?? '')
    .replace(/Refused before any model call by the deterministic pre-flight: /g, 'No model was called. ')
    .replace(/\b(momentum|breakout|sma crossover|mean reversion) fit\b/g, (_, key: string) => strategyLabel(key) + ' fit')
    .replace(/\s*\|\s*Sizing \(atr\):\s*(LONG|SHORT) ATR-sized:\s*/gi,
      (_, side: string) => '\n' + strategyLabel(side.toLowerCase()) + ' position sized by ATR\n')
    .replace(/[ \t]*\b(risk_dollars|stop|qty|notional|target)=/gi,
      (_, key: string) => '\n' + strategyLabel(key) + ' ')
    .replace(/\n+/g, '\n')
    .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi, words)
    .trim();
}

/** Only split a selector expression. A return such as +6.78% stays intact. */
export function fitReasons(value?: string | null): string[] {
  if (!value) return [];
  const match = /^([a-z][a-z0-9_]*?)_(long|short):([a-z0-9_]+(?:\+[a-z0-9_]+)*)$/i.exec(value.trim());
  if (!match) {
    if (/^[a-z][a-z0-9_]*(?:\+[a-z][a-z0-9_]*)+$/i.test(value) && value.includes('_')) {
      return [value.split('+').map(strategyLabel).join(' · ')];
    }
    return [decisionText(value)];
  }
  return [strategyLabel(match[1]) + ' · ' + strategyLabel(match[2]), ...match[3].split('+').map(strategyLabel)];
}

export function isBlocked(d: { riskApproved: boolean; riskVetoRule: string | null; finalAction: string }) {
  return !d.riskApproved && (d.finalAction === 'VETOED' || !!d.riskVetoRule?.trim());
}

export function eventTitle(title: string, detail?: string | null) {
  // Older timelines described a preflight refusal as a model decision.
  if (detail?.includes('Refused before any model call') && title.includes('the drafter said no')) {
    return 'Preflight checks stopped the trade before analysis';
  }
  return decisionText(title);
}

export function decisionEvidence(data: Record<string, unknown>): string {
  const source = data.decisionSource;
  if (typeof source !== 'string') return '';
  const origin = source === 'quant' ? 'Quantitative rules' : source === 'model' ? 'Model analysis'
    : source === 'mock' || source === 'synthetic' ? 'Simulation' : '';
  const review = typeof data.reviewTrigger === 'string' ? strategyLabel(data.reviewTrigger) : '';
  const verdict = data.reviewVerdict ?? data.reviewStatus;
  return [origin, typeof data.reviewModel === "string" && data.reviewModel, typeof data.priceDay === 'string' && 'Prices through ' + data.priceDay,
    review, typeof verdict === 'string' && strategyLabel(verdict), data.reviewCached === true && 'Cached review']
    .filter(Boolean).join(' · ');
}
