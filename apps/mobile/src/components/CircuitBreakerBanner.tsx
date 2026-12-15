// Drawdown circuit-breaker banner (DESIGN.md §: danger token, persistent,
// requires explicit acknowledgement).
//
// Renders nothing until the reconciler has halted the account on a daily
// drawdown breach. While halted, new BUYs are blocked server-side by the
// deterministic `drawdown_halt` rule; this banner is the only way the user
// clears it — "Acknowledge & resume" flips the breaker to manual_override.
// Kept prominent + non-dismissable-without-acknowledging on purpose.

import { Pressable, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';

import { Paper } from '@/components/daybook/Paper';
import { DrawdownMeter } from '@/components/daybook/DrawdownMeter';
import { confirmAction } from '@/lib/dialog';
import { useIsDemoSession } from '@/lib/demoSession';
import { useAcknowledgeBreaker, useCircuitBreaker } from '@/hooks/useCircuitBreaker';

export function CircuitBreakerBanner({ onReviewPositions }: { onReviewPositions?: () => void } = {}) {
  const { data } = useCircuitBreaker();
  const ack = useAcknowledgeBreaker();
  const isDemo = useIsDemoSession();

  if (!data?.halted) return null;

  const dd = data.observedDrawdownPct != null ? ` (${data.observedDrawdownPct.toFixed(1)}%)` : '';

  const confirmAck = async () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    const ok = await confirmAction({
      title: 'Resume trading?',
      message:
        'The agent halted on a daily drawdown breach and has blocked new buys. Acknowledging resumes trading for today. Sells to flatten are always allowed.',
      cancelLabel: 'Keep halted',
      confirmLabel: 'Acknowledge & resume',
      destructive: true,
    });
    if (ok) ack.mutate();
  };

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      className="gap-2 overflow-hidden rounded-[22px] bg-[#542c23] p-4"
    >
      <View pointerEvents="none" className="absolute inset-0 opacity-20"><Paper tone="peach" /></View>
      <Text className="text-[13px] font-semibold uppercase tracking-[1px] text-white">
        Trading halted — drawdown circuit breaker
      </Text>
      <Text className="text-[14px] leading-[20px] text-white/90">
        {data.reason ?? `Daily drawdown limit hit${dd}.`} New buys are blocked; sells to flatten
        still go through.
      </Text>
      <DrawdownMeter data={data} />
      {ack.isError ? <Text accessibilityLiveRegion="polite" className="text-white">Could not resume trading. Try again.</Text> : null}
      {onReviewPositions ? (
        <Pressable accessibilityRole="button" onPress={onReviewPositions}
          className="mt-1 min-h-[44px] items-center justify-center rounded-full bg-white/15 active:bg-white/25">
          <Text className="text-[13px] font-semibold text-white">Review positions ↗</Text>
        </Pressable>
      ) : null}
      <Pressable
        onPress={() => void confirmAck()}
        disabled={ack.isPending || isDemo}
        accessibilityRole="button"
        accessibilityLabel="Acknowledge the drawdown halt and resume trading"
        className="mt-1 min-h-[44px] items-center justify-center rounded-full bg-white/15 active:bg-white/25"
      >
        <Text className="text-[13px] font-semibold text-white">
          {isDemo ? 'Resume unavailable in demo' : ack.isPending ? 'Acknowledging…' : 'Acknowledge & resume'}
        </Text>
      </Pressable>
    </View>
  );
}
