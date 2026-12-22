import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import type { ScorecardMonth } from '@app/shared-types';
import { cn } from '@app/ui';
import { HeroHeadline, HeroSub, Tile, TileLabel } from '@/components/bento';
import { monthAgreement, monthLabel } from '@/lib/calibration';
import { Paper } from './Paper';
import { PressScale } from '@app/ui/press';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const RADIUS = 36;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function AgreementRing({ agreement }: { agreement: number | null }) {
  const fraction = useSharedValue(0);
  useEffect(() => {
    fraction.value = withTiming((agreement ?? 0) / 100, {
      duration: 460,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [agreement, fraction]);
  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: CIRCUMFERENCE * (1 - fraction.value),
  }));
  return (
    <View className="h-[84px] w-[84px] items-center justify-center">
      <Svg width={84} height={84} viewBox="0 0 84 84" style={StyleSheet.absoluteFill}>
        <Circle cx={42} cy={42} r={RADIUS} fill="none" stroke="#FFFFFF35" strokeWidth={6} />
        {agreement != null && agreement > 0 ? (
          <AnimatedCircle
            cx={42}
            cy={42}
            r={RADIUS}
            fill="none"
            stroke="#A4FF00"
            strokeWidth={6}
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            rotation={-90}
            originX={42}
            originY={42}
            animatedProps={animatedProps}
          />
        ) : null}
      </Svg>
      <Text className="text-[16px] font-semibold text-white">
        {agreement == null ? '—' : `${Math.round(agreement)}%`}
      </Text>
    </View>
  );
}

export function MonthlyCalibration({ months }: { months: ScorecardMonth[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const month = months.find((candidate) => candidate.month === selected) ?? months.at(-1);
  if (!month) return null;
  const agreement = monthAgreement(month);

  return (
    <View className="gap-3">
      <Tile className="gap-4 overflow-hidden">
        <Paper />
        <View className="absolute inset-0 bg-gain-subtle-dark" pointerEvents="none" />
        <View className="flex-row justify-between gap-3">
          <Text className="font-sans text-[14px] font-medium text-white">Monthly agreement</Text>
          <Text className="rounded-full bg-mint-subtle-dark px-3 py-1 text-[12px] text-white">
            {monthLabel(month.month, 'long')}
          </Text>
        </View>
        <View className="flex-row items-center justify-between gap-3" accessibilityLiveRegion="polite">
          <View className="flex-1 gap-1">
            <Text className="font-serif text-[29px] text-white">{month.totalReviewed} reviewed</Text>
            <Text className="font-sans text-[13px] text-white">
              {agreement == null ? 'No agreement score' : 'Reviewed decisions'}
            </Text>
          </View>
          <AgreementRing agreement={agreement} />
        </View>
      </Tile>
      <View className="gap-2">
        <HeroHeadline>Agreement by month</HeroHeadline>
        <View className="flex-row flex-wrap gap-2">
          {months.map((item) => {
            const value = monthAgreement(item);
            const active = month.month === item.month;
            const label = monthLabel(item.month, 'short');
            return (
              <PressScale
                key={item.month}
                onPress={() => setSelected(item.month)}
                accessibilityRole="button"
                accessibilityLabel={`${item.month}, ${value == null ? 'no score' : `${Math.round(value)} percent agreement`}, ${item.totalReviewed} reviewed`}
                accessibilityState={{ selected: active }}
                containerStyle={styles.column}
              className="min-h-[44px] items-center justify-end gap-1"
              >
                <TileLabel>{value == null ? '—' : `${Math.round(value)}%`}</TileLabel>
                <View
                  className={cn(
                    'w-full rounded-t-[8px]',
                    active ? 'bg-accent-primary dark:bg-accent-primary-dark' : 'bg-bg-tile-inset dark:bg-bg-tile-inset-dark',
                  )}
                  style={{ height: Math.max(3, (value ?? 0) * 0.75) }}
                />
                <Text className="text-[13px] font-medium text-text-primary dark:text-text-primary-dark">{label}</Text>
              </PressScale>
            );
          })}
        </View>
        <Tile inset>
          <HeroSub>Agreement measures how often your assessment matched the Reflection agent’s.</HeroSub>
        </Tile>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ column: { flex: 1, minWidth: 44 } });
