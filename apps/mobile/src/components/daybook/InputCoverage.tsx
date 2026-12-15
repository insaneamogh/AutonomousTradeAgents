import { useState } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';

import { type, useInk, useReveal } from './style';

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
  const caption = [type.label, { color: ink.textSecondary }];
  const details = [
    typeof snapshot.feed === 'string' && snapshot.feed.toUpperCase(),
    typeof snapshot.filingDate === 'string' && 'Filed ' + snapshot.filingDate,
    typeof snapshot.earningsDate === 'string' && 'Earnings ' + snapshot.earningsDate,
    typeof snapshot.form4Count === 'number' && snapshot.form4Count + ' Form 4 filings in 30 days',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View
      style={{
        backgroundColor: ink.bgSurfaceMuted,
        borderRadius: 16,
        paddingHorizontal: 14,
        marginVertical: 8,
      }}
    >
      <Pressable
        onPress={() => toggle(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Inputs available, ${available.length} of ${total}`}
        style={[type.row, { minHeight: 48, flexWrap: 'wrap' }]}
      >
        <Text style={[type.label, { color: ink.textPrimary }]}>
          Inputs · {available.length}/{total}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {[...available, ...missing].map((name, i) => (
            <View
              key={name}
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: i < available.length ? ink.accentPrimary : ink.borderStrong,
              }}
            />
          ))}
          <Arrow size={17} color={ink.textSecondary} />
        </View>
      </Pressable>
      {open && (
        <Animated.View style={{ opacity, gap: 7, paddingBottom: 14 }}>
          <Text style={caption}>Available · {available.join(', ') || 'None'}</Text>
          {missing.length > 0 && <Text style={caption}>Unavailable · {missing.join(', ')}</Text>}
          {details ? <Text style={caption}>{details}</Text> : null}
          <Text style={caption}>
            Coverage records what was available at decision time. It does not measure confidence.
          </Text>
        </Animated.View>
      )}
    </View>
  );
}
