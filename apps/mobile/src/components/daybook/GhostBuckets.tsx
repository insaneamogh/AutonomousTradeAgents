/**
 * Ghost P&L by who said no: the risk engine (vetoed) or you (declined), plus
 * the trades risk shrank without blocking. Counterfactual figures, never
 * added to account P&L. A ghost finalizes only after its horizon of trading
 * days, so every figure says whether it is settled, provisional or pending.
 */
import { StyleSheet, Text, View } from 'react-native';
import { Skeleton } from '@app/ui';
import type { VetoLedgerResponse } from '@app/shared-types';

import { HeroSub, Tile, TileLabel, TileValue } from '@/components/bento';
import { useGhostSummary } from '@/hooks/useInsights';
import type { InsightsCurrency, InsightsMarket } from '@/hooks/useInsights';
import {
  emptyBucketCaption,
  ghostSideMoney,
  money,
  pendingAwareCaption,
  pendingAwareMoney,
  ruleLabel,
  signedMoney,
  stillMarkingCaption,
  tone,
} from '@/lib/format';

import { useInk } from './style';

export function GhostBuckets({
  market,
  currency,
}: {
  market: InsightsMarket;
  currency: InsightsCurrency;
}) {
  const ink = useInk();
  const { data: ghost, isLoading, isError } = useGhostSummary(30, market);
  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (isError || !ghost) {
    return (
      <Tile accessibilityRole="alert">
        <Text style={{ color: ink.textSecondary }}>Ghost P&L is unavailable right now.</Text>
      </Tile>
    );
  }
  const { vetoed, declined } = ghost;
  const toneColor = (value: number | null | undefined) =>
    ({ bull: ink.mint, bear: ink.rose, neutral: ink.textPrimary })[tone(value)];

  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap gap-3">
        <Tile className="min-w-[240px] flex-1 gap-1">
          <TileLabel>Loss avoided</TileLabel>
          <TileValue tone="mint">
            {ghostSideMoney(ghost.savedUsd, vetoed.lossAvoidedUsd, currency) ??
              pendingAwareMoney(ghost.savedUsd, vetoed.pendingCount, ghost.savedSoFarUsd, currency)}
          </TileValue>
          <HeroSub>
            {vetoed.upsideBlockedUsd
              ? `vs ${money(vetoed.upsideBlockedUsd, currency)} of upside these vetoes also blocked`
              : pendingAwareCaption(
                  'What vetoed picks would have lost',
                  ghost.savedUsd,
                  vetoed.pendingCount,
                  vetoed.oldestPendingRemainingTradingDays,
                )}
          </HeroSub>
        </Tile>
        <Tile className="min-w-[240px] flex-1 gap-1">
          <TileLabel>Upside missed</TileLabel>
          <TileValue tone="rose">
            {declined.count === 0
              ? '—'
              : (ghostSideMoney(ghost.missedUsd, declined.upsideBlockedUsd, currency) ??
                pendingAwareMoney(
                  ghost.missedUsd,
                  declined.pendingCount,
                  ghost.missedSoFarUsd,
                  currency,
                ))}
          </TileValue>
          <HeroSub>
            {emptyBucketCaption(declined.count, 'No picks declined by hand. Auto-approve is on.') ??
              pendingAwareCaption(
                'What declined picks would have made',
                ghost.missedUsd,
                declined.pendingCount,
                declined.oldestPendingRemainingTradingDays,
              )}
          </HeroSub>
        </Tile>
      </View>
      <View className="flex-row flex-wrap gap-3">
        {[
          ['Vetoed by risk', vetoed],
          ['Declined by you', declined],
        ].map(([label, bucket]) => {
          const b = bucket as typeof vetoed;
          return (
            <Tile key={label as string} inset className="min-w-[240px] flex-1 gap-1">
              <TileLabel>{label as string}</TileLabel>
              <Text style={[styles.balance, { color: toneColor(b.ghostPnl) }]}>
                {signedMoney(b.ghostPnl, currency)}
              </Text>
              <HeroSub>
                {stillMarkingCaption(b.count, b.pendingCount, b.oldestPendingRemainingTradingDays)}
              </HeroSub>
            </Tile>
          );
        })}
      </View>
      <Text className="text-[12px] leading-[17px]" style={{ color: ink.textTertiary }}>
        Ghost P&L marks every pick you didn’t take to the same horizon it would have run. It is a
        counterfactual, not a fill, and it never touches the broker.
      </Text>
    </View>
  );
}

/** Risk shrank these trades but let them through, so they are not vetoes. */
export function TrimList({ ledger }: { ledger: VetoLedgerResponse }) {
  const ink = useInk();
  return (
    <Tile className="gap-2">
      <TileLabel>{`Risk also shrank ${ledger.totalTrims} trade${ledger.totalTrims === 1 ? '' : 's'}`}</TileLabel>
      {ledger.trims.length === 0 ? (
        <HeroSub>No trims in this window. Every approved trade sized as proposed.</HeroSub>
      ) : (
        <>
          <Text className="text-[12px] leading-[17px]" style={{ color: ink.textTertiary }}>
            {`A trim resized an approved trade smaller. It never counts toward the ${ledger.totalVetoes} vetoes: a veto let nothing through, a trim let a smaller trade through.`}
          </Text>
          {ledger.trims.map((t) => (
            <View key={t.rule} className="flex-row justify-between gap-3">
              <Text className="flex-1 text-[14px]" style={{ color: ink.textPrimary }}>
                {ruleLabel(t.rule)}
              </Text>
              <Text className="text-[14px]" style={[styles.figure, { color: ink.textSecondary }]}>
                {t.count}
              </Text>
            </View>
          ))}
        </>
      )}
    </Tile>
  );
}

const styles = StyleSheet.create({
  balance: { fontFamily: 'Figtree', fontSize: 28, fontVariant: ['tabular-nums'] },
  figure: { fontFamily: 'Figtree', fontVariant: ['tabular-nums'] },
});
