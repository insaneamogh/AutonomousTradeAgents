import { StyleSheet, Text, View } from 'react-native';
import { Link } from 'expo-router';

import { useInk } from '@/components/daybook/style';
import { PressScale } from '@app/ui/press';

/** An address that matches no route (an old bookmark, a mistyped path). */
export default function NotFound() {
  const ink = useInk();
  return (
    <View style={[styles.screen, { backgroundColor: ink.bgCanvas }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: ink.textPrimary }]}>
        Page not found
      </Text>
      <Text style={[styles.body, { color: ink.textSecondary }]}>
        Nothing lives at this address.
      </Text>
      <Link href="/" asChild>
        <PressScale accessibilityRole="link" style={styles.back}>
          <Text style={[styles.body, { color: ink.accentPrimary }]}>Back to the journal</Text>
        </PressScale>
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  heading: { fontFamily: 'Newsreader', fontSize: 32 },
  body: { fontFamily: 'Figtree', fontSize: 16 },
  back: { minHeight: 44, justifyContent: 'center' },
});
