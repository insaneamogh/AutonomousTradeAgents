import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { OperationsConsole } from './OperationsConsole';
import { type, useInk } from './style';
import { PressScale } from '@app/ui/press';

/** Collapsible card form of the console; the full screen is the /admin route. */
export function Operations() {
  const [open, setOpen] = useState(false);
  const ink = useInk();
  return (
    <View style={styles.section}>
      <PressScale
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={[type.button, { backgroundColor: ink.bgTileInset }]}
      >
        <Text style={[type.body, { color: ink.textPrimary }]}>
          {open ? 'Close operations' : 'Open operations'}
        </Text>
      </PressScale>
      {open && <OperationsConsole />}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10 },
});
