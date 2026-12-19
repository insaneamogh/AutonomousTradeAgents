import { decisionText, strategyLabel } from '@/lib/decisionText';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { TimelineEventDto } from '@app/shared-types';

import { DirectionPill, HeroHeadline, Tile, TileLabel } from '@/components/bento';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { Paper } from '@/components/daybook/Paper';
import { MotionReveal } from '@/components/MotionReveal';
import { recordedExecution } from '@/lib/decisionMotion';

export function RiskExplanation({ symbol, verdict }: { symbol: string; verdict: TimelineEventDto }) {
  const rule = typeof verdict?.data?.vetoRule === 'string' ? strategyLabel(verdict.data.vetoRule) : null;
  return (
    <MotionReveal>
      <Tile className="gap-3 overflow-hidden">
        <Paper tone="peach" />
        <View className="flex-row items-center gap-3">
          <CompanyLogo symbol={symbol} size={40} />
          <Text className="flex-1 font-mono text-lg text-text-primary dark:text-text-primary-dark">{symbol}</Text>
          <DirectionPill label="Blocked" tone="rose" />
        </View>
        <HeroHeadline>Why the agent stopped</HeroHeadline>
        {rule && <TileLabel>{rule}</TileLabel>}
        {verdict.detail ? <Text className="text-text-primary dark:text-text-primary-dark">{decisionText(verdict.detail)}</Text> : null}
      </Tile>
    </MotionReveal>
  );
}

export function ExecutionProgress({ events }: { events: TimelineEventDto[] }) {
  const safeEvents = Array.isArray(events)
    ? events
        .filter((e): e is TimelineEventDto => e != null && typeof e === 'object')
        .map((e) => ({ ...e, data: e.data && typeof e.data === 'object' ? e.data : {} }))
    : [];
  const execution = recordedExecution(safeEvents);
  if (!execution) return null;
  const { confirmed, requested, remaining, fills, unit } = execution;
  return (
    <Tile className="gap-3 overflow-hidden">
      <Paper tone="blue" />
      <View className="flex-row items-center justify-between">
        <TileLabel>Order status</TileLabel>
        {execution.orderStatus && <DirectionPill label={execution.orderStatus} tone="muted" />}
      </View>
      <Text accessibilityLiveRegion="polite" className="font-mono text-[24px] text-text-primary dark:text-text-primary-dark">
        {requested === null ? `${confirmed} ${unit} filled` : `${confirmed} of ${requested} ${unit} filled`}
      </Text>
      <View accessible={false} className="h-3 flex-row gap-1">
        {fills.map((fill, i) => (
          <View key={fill.key} className="overflow-hidden rounded bg-white/40" style={{flex: fill.qty}}>
            {fill.broker ? (
              <MotionReveal bar delay={Math.min(i, 6) * 90}>
                <View className="h-3 bg-accent-primary dark:bg-accent-primary-dark" />
              </MotionReveal>
            ) : <View className="h-3 bg-accent-primary dark:bg-accent-primary-dark" />}
          </View>
        ))}
        {remaining > 0 && <View className="rounded bg-white/50" style={{flex: remaining}} />}
      </View>
    </Tile>
  );
}

export function AgentCases({ bull, bear }: { bull: string; bear: string }) {
  const [selected, setSelected] = useState<'bull' | 'bear'>('bull');
  return (
    <Tile className="gap-3 overflow-hidden">
      <View className="flex-row gap-1 rounded-2xl bg-bg-tile-inset p-1 dark:bg-bg-tile-inset-dark">
        {(['bull', 'bear'] as const).map((side) => (
          <Pressable
            key={side}
            accessibilityRole="button"
            accessibilityState={{ selected: selected === side }}
            className={`min-h-[44px] flex-1 justify-center rounded-xl ${selected === side ? 'bg-bg-tile dark:bg-bg-tile-dark' : ''}`}
            onPress={() => setSelected(side)}
          >
            <Text className="text-center font-medium text-text-primary dark:text-text-primary-dark">
              {side === 'bull' ? 'Bull case' : 'Bear case'}
            </Text>
          </Pressable>
        ))}
      </View>
      <MotionReveal key={selected} horizontal={selected === 'bull' ? -26 : 26}>
        <Text className="min-h-[48px] font-sans text-[14px] leading-[20px] text-text-primary dark:text-text-primary-dark">
          {decisionText(selected === 'bull' ? bull : bear)}
        </Text>
      </MotionReveal>
    </Tile>
  );
}
