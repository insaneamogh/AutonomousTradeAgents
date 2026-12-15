import { Pressable, Text, View } from 'react-native';
import { Link } from 'expo-router';

import { useInk } from '@/components/daybook/style';

/** An address that matches no route (an old bookmark, a mistyped path). */
export default function NotFound() {
  const ink = useInk();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, backgroundColor: ink.bgCanvas }}>
      <Text accessibilityRole="header" style={{ fontFamily: 'Newsreader', fontSize: 32, color: ink.textPrimary }}>
        Page not found
      </Text>
      <Text style={{ fontFamily: 'Figtree', fontSize: 16, color: ink.textSecondary }}>
        Nothing lives at this address.
      </Text>
      <Link href="/" asChild>
        <Pressable accessibilityRole="link" style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ fontFamily: 'Figtree', fontSize: 16, color: ink.accentPrimary }}>Back to the journal</Text>
        </Pressable>
      </Link>
    </View>
  );
}
