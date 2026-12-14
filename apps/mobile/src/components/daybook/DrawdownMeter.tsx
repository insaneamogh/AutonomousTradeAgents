import { Text, View } from 'react-native';
import type { CircuitBreakerResponse } from '@app/shared-types';

import { MotionReveal } from '@/components/MotionReveal';

export function DrawdownMeter({ data }: { data: CircuitBreakerResponse }) {
  const { observedDrawdownPct: observed, thresholdPct: threshold } = data;
  if (observed == null && threshold == null) return null;

  const limit = threshold == null ? null : Math.abs(threshold);
  const loss = observed == null ? null : Math.abs(observed);
  const scale = Math.max(1, (limit ?? 0) * 1.5, (loss ?? 0) * 1.1);
  return (
    <View className="gap-2" accessibilityLabel={[
      observed != null && `Session drawdown ${observed.toFixed(1)} percent`,
      limit != null && `Drawdown limit ${limit.toFixed(1)} percent`,
    ].filter(Boolean).join('. ')}>
      <View className="flex-row flex-wrap justify-between gap-1">
        <Text className="text-[14px] font-semibold text-white">
          {observed != null ? `Session drawdown ${observed.toFixed(1)}%` : 'Session drawdown'}
        </Text>
        {limit != null ? <Text className="text-[13px] text-white/90">{limit.toFixed(1)}% limit</Text> : null}
      </View>
      {loss != null && limit != null ? (
        <View className="my-1 h-2 rounded-full bg-black/30">
          <View style={{ width: `${100 * loss / scale}%` }}>
            <MotionReveal bar>
              <View className="h-2 rounded-full bg-[#ffae86]" />
            </MotionReveal>
          </View>
          <View className="absolute top-[-3px] h-[14px] w-px bg-white" style={{ left: `${100 * limit / scale}%` }} />
        </View>
      ) : null}
    </View>
  );
}
