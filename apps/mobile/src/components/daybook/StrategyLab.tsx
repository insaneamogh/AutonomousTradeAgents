import { SlidersHorizontal } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { usePendingApprovals } from '@/hooks/useApprovals';
import { formatMoney } from '../home/format';
import { SizingStrip } from './AgentProgress';
import { instrument } from './companies';
import { AccordionCard } from './MotionPrimitives';
import { parseSize } from './progress';
import { type, useInk } from './style';

export function StrategyLab() {
  const ink = useInk();
  const [size, setSize] = useState('50');
  const [cap, setCap] = useState('10');
  const [shares, setShares] = useState('20');
  const proposals = usePendingApprovals();
  const pick = proposals.data?.find(
    (p) => !p.isOption && !p.opensShort && p.side === 'BUY' && p.qty >= 1,
  );
  const base = pick?.qty ?? (/^[1-9]\d{0,5}$/.test(shares) ? Number(shares) : 0);
  const qty = base ? parseSize(`size_pct = ${size}\nmax_shares = ${cap}`, base) : null;
  const fields = [
    ...(!pick ? [{ label: 'Test shares', value: shares, change: setShares }] : []),
    { label: 'Size (%)', value: size, change: setSize },
    { label: 'Share cap', value: cap, change: setCap },
  ];

  const summary = pick
    ? `Preview on ${pick.symbol} · ${pick.qty} shares`
    : 'Preview a position size without placing an order';

  return (
    <AccordionCard icon={SlidersHorizontal} title="Strategy lab" summary={summary} badge="Preview">
      <Text style={[styles.description, { color: ink.textSecondary }]}>
        Scale {pick ? 'the pending buy' : 'a test quantity'} by a percentage, then limit the shares.
        This preview stays on your device and never changes orders or agent settings.
      </Text>
      {!pick && proposals.isError && (
        <Text style={[styles.description, { color: ink.textSecondary }]}>
          Pending orders unavailable. Using test shares.
        </Text>
      )}
      <View style={type.row}>
        {fields.map(({ label, value, change }) => (
          <View key={label} style={styles.field}>
            <Text style={[styles.meta, { color: ink.textSecondary }]}>{label}</Text>
            <TextInput
              accessibilityLabel={label}
              value={value}
              onChangeText={change}
              inputMode="numeric"
              maxLength={6}
              style={[
                styles.editor,
                {
                  backgroundColor: ink.bgTileInset,
                  borderColor: ink.hairline,
                  color: ink.textPrimary,
                },
              ]}
            />
          </View>
        ))}
      </View>
      <View
        accessibilityLiveRegion="polite"
        style={[styles.previewBox, { backgroundColor: ink.bgTileInset, borderColor: ink.hairline }]}
      >
        {qty === null ? (
          <Text style={[styles.description, { color: ink.rose }]}>
            Enter a size from 1 to 100% and whole share counts from 1 to 999999.
          </Text>
        ) : (
          <>
            <Text style={[styles.meta, { color: ink.textSecondary }]}>
              {pick ? pick.symbol : 'Test'} · {base} original shares
            </Text>
            <Text style={[styles.shares, { color: ink.textPrimary }]}>
              {qty ? `${qty} shares` : 'Skip · below one share'}
            </Text>
            {pick && (
              <Text style={[styles.meta, { color: ink.textSecondary }]}>
                Estimated value ·{' '}
                {formatMoney(
                  (pick.estimatedNotional * qty) / pick.qty,
                  instrument(pick.symbol).currency,
                  2,
                )}
              </Text>
            )}
            <SizingStrip qty={base} target={qty} />
          </>
        )}
      </View>
    </AccordionCard>
  );
}

const styles = StyleSheet.create({
  field: { flex: 1, gap: 6 },
  description: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
  },
  previewBox: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  meta: {
    fontFamily: 'Figtree',
    fontSize: 13,
  },
  shares: {
    fontFamily: 'Figtree',
    fontSize: 22,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  editor: {
    padding: 14,
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 22,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
  },
});
