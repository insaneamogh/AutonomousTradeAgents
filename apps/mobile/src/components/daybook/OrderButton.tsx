/** The one button that reports an order's fate. Its words come from `orderPhase`. */
import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import Animated from 'react-native-reanimated';
import { PressScale, useReduced } from '@app/ui/press';
import { orderLabel, type OrderAction, type OrderPhase } from '@/lib/orderState';
import { useInk } from './style';
import { expandIn, layoutShift } from './MotionPrimitives';

export function OrderButton({
  action,
  phase,
  idleLabel,
  onPress,
  disabled = false,
  quiet = false,
  accessibilityLabel,
}: {
  action: OrderAction;
  phase: OrderPhase;
  idleLabel: string;
  onPress: () => void;
  disabled?: boolean;
  quiet?: boolean;
  accessibilityLabel?: string;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const busy = phase.kind === 'checking' || phase.kind === 'submitted';
  const off = disabled || busy || phase.kind === 'accepted';
  const label = orderLabel(action, phase, idleLabel);
  const blocked = phase.kind === 'blocked' || phase.kind === 'failed';
  const color = blocked ? ink.rose : quiet ? ink.textPrimary : ink.ctaLabel;
  return (
    <PressScale
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={phase.kind === 'idle' ? (accessibilityLabel ?? label) : label}
      accessibilityState={{ disabled: off, busy }}
      style={[
        styles.button,
        quiet || blocked
          ? [styles.outline, { borderColor: blocked ? ink.rose : ink.hairline }]
          : { backgroundColor: ink.cta },
        disabled && phase.kind === 'idle' && styles.off,
      ]}
    >
      {busy ? <ActivityIndicator color={color} /> : null}
      <Animated.View
        key={phase.kind}
        layout={reduced === false ? layoutShift : undefined}
        entering={reduced === false && phase.kind !== 'idle' ? expandIn : undefined}
      >
        <Text accessibilityLiveRegion="polite" style={[styles.label, { color }]}>
          {label}
        </Text>
      </Animated.View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 50,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  outline: { borderWidth: 1 },
  off: { opacity: 0.45 },
  label: { fontFamily: 'Figtree', fontSize: 16, fontWeight: '600', textAlign: 'center', flexShrink: 1 },
});
