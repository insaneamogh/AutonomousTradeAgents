// Drawdown circuit-breaker banner (DESIGN.md §: danger token, persistent,
// requires explicit acknowledgement).
//
// Renders nothing until the reconciler has halted the account on a daily
// drawdown breach. While halted, new BUYs are blocked server-side by the
// deterministic `drawdown_halt` rule. "Acknowledge & resume" flips the breaker
// to manual_override. The autonomous paper desk also restarts by itself, at `resumesAt`.
// Kept prominent + non-dismissable-without-acknowledging on purpose.

import { Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';

import { Paper } from '@/components/daybook/Paper';
import { DrawdownMeter } from '@/components/daybook/DrawdownMeter';
import { confirmAction } from '@/lib/dialog';
import { useIsDemoSession } from '@/lib/demoSession';
import { useAcknowledgeBreaker, useCircuitBreaker } from '@/hooks/useCircuitBreaker';
import { PressScale } from '@app/ui/press';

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
      <View pointerEvents="none" className="absolute inset-0 opacity-20"><Paper /></View>
      <Text className="text-[13px] font-semibold uppercase tracking-[1px] text-white">
        Trading halted — drawdown circuit breaker
      </Text>
      <Text className="text-[14px] leading-[20px] text-white/90">
        {data.reason ?? `Daily drawdown limit hit${dd}.`} New buys are blocked; sells to flatten
        still go through.
        {data.resumesAt
          ? ` Trading restarts by itself ${new Date(data.resumesAt).toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.`
          : ''}
      </Text>
      <DrawdownMeter data={data} />
      {ack.isError ? <Text accessibilityLiveRegion="polite" className="text-white">Could not resume trading. Try again.</Text> : null}
      {onReviewPositions ? (
        <PressScale accessibilityRole="button" onPress={onReviewPositions}
          className="mt-1 min-h-[44px] items-center justify-center rounded-full bg-white/15">
          <Text className="text-[13px] font-semibold text-white">Review positions ↗</Text>
        </PressScale>
      ) : null}
      <PressScale
        onPress={() => void confirmAck()}
        disabled={ack.isPending || isDemo}
        accessibilityRole="button"
        accessibilityLabel="Acknowledge the drawdown halt and resume trading"
        className="mt-1 min-h-[44px] items-center justify-center rounded-full bg-white/15"
      >
        <Text className="text-[13px] font-semibold text-white">
          {isDemo ? 'Resume unavailable in demo' : ack.isPending ? 'Acknowledging…' : 'Acknowledge & resume'}
        </Text>
      </PressScale>
    </View>
  );
}
