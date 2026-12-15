import { goBack } from '@/lib/navigation';
import { MonthlyCalibration } from '@/components/daybook/MonthlyCalibration';
//
// Monthly agreement bars (you vs. the Reflection agent) plus the
// override verdict: when you disagreed with the agent and the trade
// closed, who was right?

import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { ErrorState, EmptyState, Skeleton, cn } from '@app/ui';

import { HeroHeadline, HeroSub, Tile, TileLabel, TileValue } from '@/components/bento';
import { useCalibrationScorecard } from '@/hooks/useCalibration';

export default function CalibrationScreen() {
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useCalibrationScorecard(180);

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView contentContainerClassName="px-5 pb-16 pt-4 gap-4">
        <Pressable
          onPress={() => goBack(router)}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          className="min-h-[44px] justify-center"
        >
          <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
            ← Back
          </Text>
        </Pressable>

        <View>
          <HeroHeadline>Calibration</HeroHeadline>
          <HeroSub>You vs. the council, over the last {data?.windowDays ?? 180} days</HeroSub>
        </View>

        {isLoading ? (
          <>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </>
        ) : isError ? (
          <ErrorState title="Couldn’t load grades" onRetry={() => refetch()} />
        ) : !data || data.months.length === 0 ? (
          <Tile>
            <EmptyState
              title="No graded trades yet"
              description="Grade closed trades in the Review tab - the scorecard builds itself from there."
            />
          </Tile>
        ) : (
          <>
            <MonthlyCalibration months={data.months} />
            <Tile inset className="gap-1">
              <TileLabel>Overall agreement</TileLabel>
              <TileValue>{data.totalScored === 0 ? '—' : `${Math.round(data.agreementPct)}%`}</TileValue>
            </Tile>

            <Tile className="gap-2">
              <TileLabel>When you overrode the agent</TileLabel>
              {data.overrides.count === 0 ? (
                <Text className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark">
                  No scoreable overrides yet - they need a disagreement AND a closed trade.
                </Text>
              ) : (
                <>
                  <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
                    You disagreed {data.overrides.count} time
                    {data.overrides.count === 1 ? '' : 's'} on closed trades - and were right{' '}
                    <Text
                      className={cn(
                        'font-medium',
                        data.overrides.operatorWinRatePct >= 50
                          ? 'text-mint dark:text-mint-dark'
                          : 'text-rose dark:text-rose-dark',
                      )}
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {Math.round(data.overrides.operatorWinRatePct)}%
                    </Text>{' '}
                    of the time.
                  </Text>
                  <View className="flex-row gap-2">
                    <Tile inset className="flex-1 gap-0.5 p-2.5">
                      <TileLabel>You won</TileLabel>
                      <TileValue tone="mint">{data.overrides.operatorWins}</TileValue>
                    </Tile>
                    <Tile inset className="flex-1 gap-0.5 p-2.5">
                      <TileLabel>Council won</TileLabel>
                      <TileValue>{data.overrides.reflectionWins}</TileValue>
                    </Tile>
                  </View>
                </>
              )}
            </Tile>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
