/**
 * Bottom sheet: follows the finger from its grabber, dismisses by distance or
 * velocity, springs back otherwise, and leaves faster than it arrives.
 * Mount it to open it; it calls `onClose` once it has left.
 */
import { useEffect, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SPRING, useReduced } from '@app/ui/press';
import { useInk } from './style';

export function Sheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ink = useInk();
  const reduced = useReduced();
  const { height } = useWindowDimensions();
  const y = useSharedValue(height);
  const measured = useSharedValue(height);

  useEffect(() => {
    if (reduced === undefined) return;
    y.value = reduced ? 0 : withTiming(0, { duration: 260 });
  }, [reduced, y]);

  const close = () => {
    if (reduced !== false) return onClose();
    y.value = withTiming(measured.value, { duration: 180 }, (finished) => {
      if (finished) runOnJS(onClose)();
    });
  };

  const drag = Gesture.Pan()
    .onUpdate((e) => {
      // Resist upward drags: there is nothing above the sheet.
      y.value = e.translationY > 0 ? e.translationY : e.translationY / 6;
    })
    .onEnd((e) => {
      if (e.translationY + e.velocityY * 0.2 > measured.value / 3) runOnJS(close)();
      else y.value = withSpring(0, { ...SPRING, velocity: e.velocityY });
    });

  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const scrim = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - y.value / (measured.value || 1)),
  }));

  return (
    <Modal visible transparent animationType="none" onRequestClose={close}>
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrim]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          onLayout={(e) => {
            measured.value = e.nativeEvent.layout.height;
          }}
          style={[styles.sheet, { backgroundColor: ink.bgTile }, sheet]}
        >
          <GestureDetector gesture={drag}>
            {/* The drag target stays a plain view; the control VoiceOver sees sits inside. */}
            <View collapsable={false} style={styles.grip}>
              <View
                accessible
                accessibilityRole="button"
                accessibilityLabel="Close sheet"
                accessibilityActions={[{ name: 'activate' }]}
                onAccessibilityAction={close}
                style={[styles.grabber, { backgroundColor: ink.borderStrong }]}
              />
            </View>
          </GestureDetector>
          <SafeAreaView edges={['bottom']}>{children}</SafeAreaView>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  // Black at 45% dims both themes.
  scrim: { backgroundColor: 'rgba(0,0,0,0.45)' }, // eslint-disable-line react-native/no-color-literals
  sheet: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },
  grip: { height: 44, alignItems: 'center', justifyContent: 'center' },
  grabber: { width: 36, height: 5, borderRadius: 3 },
});
