import { useState } from 'react';
import { StyleSheet, Pressable, Text, View } from 'react-native';
import { OperationsConsole } from './OperationsConsole';
import { type, useInk } from './style';

/** Collapsible card form of the console; the full screen is the /admin route. */
export function Operations() {
  const [open, setOpen] = useState(false);
  const ink = useInk();
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={[type.button, { backgroundColor: ink.bgTileInset }]}
      >
        <Text style={[type.body, { color: ink.textPrimary }]}>
          {open ? 'Close operations' : 'Open operations'}
        </Text>
      </Pressable>
      {open && <OperationsConsole />}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10 },
});
