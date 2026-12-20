// One fact: is the desk trading by itself. A crisp semantic verdict word;
// tap to open the checklist, where every failing check carries its fix.

import { useEffect, useState } from 'react';
import { AccessibilityInfo, LayoutAnimation, Platform, Text, UIManager, View } from 'react-native';

import { HapticPressable, Skeleton, cn } from '@app/ui';

import { useAutonomy } from '@/hooks/useAutonomy';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const VERDICT: Record<string, { word: string; tone: string; dot: string }> = {
  running: {
    word: 'RUNNING',
    tone: 'text-mint dark:text-mint-dark',
    dot: 'bg-mint dark:bg-mint-dark',
  },
  idle: {
    word: 'IDLE',
    tone: 'text-text-primary dark:text-text-primary-dark',
    dot: 'bg-text-tertiary dark:bg-text-tertiary-dark',
  },
  blocked: {
    word: 'BLOCKED',
    tone: 'text-rose dark:text-rose-dark',
    dot: 'bg-rose dark:bg-rose-dark',
  },
};

export function AutonomyTile() {
  const { data, isLoading, isError } = useAutonomy();
  const [open, setOpen] = useState(false);
  const [reduced, setReduced] = useState(true);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      ?.then((v) => {
        if (active) setReduced(Boolean(v));
      })
      .catch(() => {
        if (active) setReduced(true);
      });
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', setReduced);
    return () => {
      active = false;
      sub?.remove();
    };
  }, []);

  if (isLoading) {
    return (
      <View className="gap-2 py-2">
        <Text className="font-sans text-[12px] font-semibold uppercase tracking-[0.6px] text-text-tertiary dark:text-text-tertiary-dark">
          Autonomy
        </Text>
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-4 w-3/4" />
      </View>
    );
  }
  if (isError || !data) {
    return (
      <View className="gap-1 py-2" testID="autonomy-unavailable">
        <Text className="font-sans text-[12px] font-semibold uppercase tracking-[0.6px] text-text-tertiary dark:text-text-tertiary-dark">
          Autonomy
        </Text>
        <Text className="font-sans text-[18px] font-semibold leading-[24px] text-text-tertiary dark:text-text-tertiary-dark">
          Status unavailable
        </Text>
        <Text className="font-sans text-[13px] leading-[18px] text-text-tertiary dark:text-text-tertiary-dark">
          The server could not report whether the desk is trading.
        </Text>
      </View>
    );
  }

  const v = VERDICT[data.state] ?? {
    word: String(data.state).toUpperCase(),
    tone: 'text-text-primary dark:text-text-primary-dark',
    dot: 'bg-text-tertiary dark:bg-text-tertiary-dark',
  };
  const checks = data.checks ?? [];
  const modelRouting = checks.find((c) => c.id === 'llm');
  const failing = checks.filter((c) => !c.ok).length;

  const toggle = () => {
    if (Platform.OS !== 'web' && !reduced) {
      LayoutAnimation.configureNext?.(LayoutAnimation.Presets.easeInEaseOut);
    }
    setOpen((o) => !o);
  };

  return (
    <HapticPressable
      haptic="light"
      onPress={toggle}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`Autonomy ${v.word}. ${open ? 'Hide' : 'Show'} checklist`}
      testID="autonomy-toggle"
    >
      <View className="gap-1.5 py-2">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="font-sans text-[12px] font-semibold uppercase tracking-[0.6px] text-text-tertiary dark:text-text-tertiary-dark">
            Autonomy
          </Text>
          <View className="flex-row items-center gap-1.5">
            <View className={cn('h-2 w-2 rounded-full', v.dot)} />
            <Text className={cn('font-sans text-[13px] font-semibold tracking-[0.4px]', v.tone)}>
              {v.word}
            </Text>
          </View>
        </View>
        <Text className="font-sans text-[14px] leading-[20px] text-text-primary dark:text-text-primary-dark">
          {data.headline}
        </Text>
        {!open && modelRouting && (
          <Text className="font-sans text-[13px] leading-[18px] text-text-secondary dark:text-text-secondary-dark">
            {modelRouting.detail}
          </Text>
        )}
        <Text
          className={cn(
            'font-sans text-[12px] font-medium',
            failing > 0
              ? 'text-rose dark:text-rose-dark'
              : 'text-gain dark:text-gain-dark',
          )}
        >
          {failing > 0
            ? `${failing} of ${checks.length} checks failing`
            : `${checks.length} checks ok`}
          {open ? ' · Hide checklist' : ' · Show checklist'}
        </Text>
        {open && (
          <View
            className="mt-2 gap-3 border-t border-hairline pt-3 dark:border-hairline-dark"
            testID="autonomy-checklist"
          >
            {checks.map((c) => (
              <View key={c.id} className="flex-row gap-2.5">
                <View
                  className={cn(
                    'mt-1.5 h-2 w-2 rounded-full',
                    c.ok
                      ? 'bg-mint dark:bg-mint-dark'
                      : c.severity === 'blocker'
                        ? 'bg-rose dark:bg-rose-dark'
                        : 'bg-text-tertiary dark:bg-text-tertiary-dark',
                  )}
                />
                <View className="flex-1 gap-0.5">
                  <Text className="font-sans text-[13px] font-semibold text-text-primary dark:text-text-primary-dark">
                    {c.label}
                  </Text>
                  <Text className="font-sans text-[12px] leading-[17px] text-text-secondary dark:text-text-secondary-dark">
                    {c.detail}
                  </Text>
                  {!c.ok && c.fix ? (
                    <Text className="font-sans text-[12px] font-medium leading-[17px] text-text-primary dark:text-text-primary-dark">
                      Fix: {c.fix}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </HapticPressable>
  );
}
