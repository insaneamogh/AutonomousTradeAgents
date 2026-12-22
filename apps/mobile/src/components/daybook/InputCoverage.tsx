import { useState } from 'react';
import { StyleSheet, Animated, Text, View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';

import { decisionText } from '@/lib/decisionText';
import { type, useInk, useReveal } from './style';
import { PressScale } from '@app/ui/press';

function labels(list: unknown) {
  return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
}

export function InputCoverage({ data }: { data: Record<string, unknown> }) {
  const [open, toggle] = useState(false);
  const ink = useInk();
  const opacity = useReveal(String(open), 170);
  if (!data.evidence || typeof data.evidence !== 'object') return null;
  const snapshot = data.evidence as Record<string, unknown>;
  const available = labels(snapshot.available);
  const missing = labels(snapshot.missing);
  const total = available.length + missing.length;
  if (!total) return null;
  const Arrow = open ? ChevronUp : ChevronDown;
  const caption = [type.label, styles.caption, { color: ink.textSecondary }];
  const details = [
    typeof snapshot.feed === 'string' && snapshot.feed.toUpperCase(),
    typeof snapshot.filingDate === 'string' && 'Filed ' + snapshot.filingDate,
    typeof snapshot.earningsDate === 'string' && 'Earnings ' + snapshot.earningsDate,
    typeof snapshot.form4Count === 'number' && snapshot.form4Count + ' Form 4 filings in 30 days',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[styles.container, { backgroundColor: ink.bgSurfaceMuted }]}>
      <PressScale
        onPress={() => toggle(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Inputs available, ${available.length} of ${total}`}
        style={[type.row, styles.header]}
      >
        <Text style={[type.label, { color: ink.textPrimary }]}>
          Inputs · {available.length}/{total}
        </Text>
        <View style={styles.status}>
          {[...available, ...missing].map((name, i) => (
            <View
              key={name}
              style={[
                styles.dot,
                { backgroundColor: i < available.length ? ink.accentPrimary : ink.borderStrong },
              ]}
            />
          ))}
          <Arrow size={17} color={ink.textSecondary} />
        </View>
      </PressScale>
      {open && (
        <Animated.View style={[styles.detail, { opacity }]}>
          <Text style={caption}>Available · {available.map(decisionText).join(', ') || 'None'}</Text>
          {missing.length > 0 && <Text style={caption}>Unavailable · {missing.map(decisionText).join(', ')}</Text>}
          {details ? <Text style={caption}>{details}</Text> : null}
          <Text style={caption}>
            Coverage records what was available at decision time. It does not measure confidence.
          </Text>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { borderRadius: 16, paddingHorizontal: 14, marginVertical: 8 },
  header: {
    minHeight: 48,
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignContent: 'center',
    paddingVertical: 10,
  },
  status: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  detail: { gap: 7, paddingBottom: 14, alignItems: 'center' },
  caption: { textAlign: 'center' },
});
