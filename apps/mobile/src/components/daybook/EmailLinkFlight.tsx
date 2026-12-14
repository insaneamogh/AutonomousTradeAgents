import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { Mail } from 'lucide-react-native';
import Svg, { Path } from 'react-native-svg';

export function EmailLinkFlight() {
  const progress = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let stopped = false;
    const stop = () => {
      stopped = true;
      progress.stopAnimation();
      progress.setValue(1);
    };
    const fly = (reduced: boolean) => {
      if (reduced || stopped) return;
      progress.setValue(0);
      Animated.timing(progress, {
        toValue: 1,
        duration: 660,
        easing: Easing.bezier(0.24, 0.68, 0.32, 1),
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    };
    if (Platform.OS === 'web' && typeof window.matchMedia === 'function') {
      const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
      const change = (event: MediaQueryListEvent) => { if (event.matches) stop(); };
      preference.addEventListener('change', change);
      fly(preference.matches);
      return () => {
        preference.removeEventListener('change', change);
        stop();
      };
    }
    const subscription = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (reduced) => {
      if (reduced) stop();
    });
    void AccessibilityInfo.isReduceMotionEnabled?.()?.then(fly).catch(stop);
    return () => {
      subscription?.remove();
      stop();
    };
  }, [progress]);

  return (
    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={styles.flight}>
      <Svg width={234} height={66} viewBox="0 0 234 66">
        <Path d="M 16 53 C 61 53 71 25 106 25 C 140 25 152 45 174 44 C 200 43 209 22 218 16"
          fill="none" stroke="#a9bdff" strokeWidth={1.7} />
      </Svg>
      <Animated.View className="bg-[#21396a]" style={[styles.envelope, {
        transform: [
          { translateX: progress.interpolate({ inputRange: [0, 0.21, 0.45, 0.73, 1], outputRange: [0, 49, 90, 158, 202] }) },
          { translateY: progress.interpolate({ inputRange: [0, 0.21, 0.45, 0.73, 1], outputRange: [37, 26, 9, 28, 0] }) },
        ],
      }]}>
        <Mail size={24} color="#fff" />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  flight: { alignSelf: 'center', width: 234, height: 66 },
  envelope: { position: 'absolute', left: 0, top: 0, padding: 4, borderRadius: 8 },
});
