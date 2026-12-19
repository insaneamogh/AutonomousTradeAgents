import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ChevronDown, SlidersHorizontal } from 'lucide-react-native';

import { usePendingApprovals } from '@/hooks/useApprovals';
import { formatMoney } from '../home/format';
import { SizingStrip } from './AgentProgress';
import { instrument } from './companies';
import { parseSize } from './progress';
import { driver, ease, type, useInk, useReduced } from './style';

export function StrategyLab() {
  const ink = useInk();
  const reduced = useReduced();
  const [open, setOpen] = useState(false);
  const [draft, edit] = useState('size_pct = 50\nmax_shares = 10');
  const [preview, replay] = useState<{ id: string; draft: string }>();
  const progress = useRef(new Animated.Value(0)).current;
  const proposals = usePendingApprovals();
  const pick = proposals.data?.find(
    (p) => !p.isOption && !p.opensShort && p.side === 'BUY' && p.qty >= 1,
  );
  const applied = preview && preview.id === pick?.id ? preview.draft : '';
  const match = pick ? parseSize(applied, pick.qty) : null;
  const qty = match ?? 0;

  useEffect(() => {
    const toValue = open ? 1 : 0;
    if (reduced !== false) {
      progress.setValue(toValue);
      return;
    }
    Animated.timing(progress, {
      toValue,
      duration: 190,
      easing: ease,
      useNativeDriver: driver,
    }).start();
  }, [open, reduced, progress]);

  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] });
  const summary = pick
    ? `Preview on ${pick.symbol} · ${pick.qty} shares`
    : 'Local sizing sandbox · no orders';

  return (
    <View style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Strategy lab. ${summary}`}
        onPress={() => setOpen((v) => !v)}
        style={({ pressed }) => [
          styles.header,
          { backgroundColor: pressed ? ink.bgTileInset : 'transparent' },
        ]}
      >
        <View style={[styles.iconBadge, { backgroundColor: ink.bgTileInset }]}>
          <SlidersHorizontal size={16} color={ink.accentPrimary} />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.title, { color: ink.textPrimary }]}>Strategy lab</Text>
          <Text numberOfLines={1} style={[styles.subtitle, { color: ink.textSecondary }]}>
            {summary}
          </Text>
        </View>
        <Text style={[styles.badge, { color: ink.textTertiary }]}>Local</Text>
        <Animated.View style={{ transform: [{ rotate }] }}>
          <ChevronDown size={18} color={ink.textTertiary} />
        </Animated.View>
      </Pressable>

      {open ? (
        <Animated.View
          style={[
            styles.body,
            {
              borderTopColor: ink.hairline,
              opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
            },
          ]}
        >
          <Text style={[styles.description, { color: ink.textSecondary }]}>
            Test 1–100% of a pending buy proposal with a share cap. Calculations stay on your
            device — no orders or saved rules.
          </Text>

          {pick ? (
            <View
              style={[
                styles.previewBox,
                { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
              ]}
            >
              <View style={type.row}>
                <Text style={[styles.meta, { color: ink.textSecondary }]}>
                  {pick.symbol} · {match === null ? 'Original proposal' : 'Draft preview'}
                </Text>
                <Text style={[styles.metaStrong, { color: ink.textPrimary }]}>
                  {formatMoney(
                    (pick.estimatedNotional * (match ?? pick.qty)) / pick.qty,
                    instrument(pick.symbol).currency,
                    2,
                  )}
                </Text>
              </View>
              <Text style={[styles.shares, { color: ink.textPrimary }]}>
                {match ?? pick.qty} shares
              </Text>
              <SizingStrip key={pick.id} qty={pick.qty} target={match ?? pick.qty} />
            </View>
          ) : null}

          <TextInput
            accessibilityLabel="Sizing draft"
            multiline
            autoCorrect={false}
            autoCapitalize="none"
            value={draft}
            onChangeText={(v) => {
              edit(v);
              replay(undefined);
            }}
            maxLength={100}
            placeholderTextColor={ink.textTertiary}
            style={[
              styles.editor,
              {
                backgroundColor: ink.bgTileInset,
                borderColor: ink.hairline,
                color: ink.textPrimary,
              },
            ]}
          />

          {pick ? (
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.cta,
                { backgroundColor: ink.cta, opacity: pressed ? 0.85 : 1 },
              ]}
              onPress={() => replay({ draft: draft || ' ', id: pick.id })}
            >
              <Text style={[styles.ctaLabel, { color: ink.ctaLabel }]}>
                Preview on {pick.symbol} · {pick.qty} shares
              </Text>
            </Pressable>
          ) : (
            <Text style={[styles.description, { color: ink.textSecondary }]}>
              {proposals.isError
                ? 'Approval queue unavailable.'
                : 'Preview needs a pending equity buy of at least one share.'}
            </Text>
          )}

          {!!applied && pick ? (
            <View
              accessibilityLiveRegion="polite"
              style={[
                styles.feedback,
                {
                  backgroundColor: match !== null ? ink.mintSubtle : ink.roseSubtle,
                },
              ]}
            >
              <Text
                style={[
                  styles.feedbackText,
                  { color: match !== null ? ink.mint : ink.rose },
                ]}
              >
                {match !== null
                  ? qty
                    ? `${pick.symbol} · ${qty} shares · est. ${formatMoney((pick.estimatedNotional * qty) / pick.qty, instrument(pick.symbol).currency, 2)}`
                    : 'Skip · below one whole share.'
                  : 'Enter size_pct = 1–100 followed by max_shares = 1–999999 on a new line.'}
              </Text>
            </View>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    minHeight: 62,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1, minWidth: 0 },
  title: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  subtitle: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  badge: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
  },
  body: {
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 12,
  },
  description: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
  },
  previewBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  meta: {
    fontFamily: 'Figtree',
    fontSize: 13,
  },
  metaStrong: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  shares: {
    fontFamily: 'Figtree',
    fontSize: 22,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  editor: {
    padding: 14,
    fontFamily: 'Courier',
    fontSize: 15,
    lineHeight: 22,
    minHeight: 88,
    borderRadius: 14,
    borderWidth: 1,
  },
  cta: {
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  ctaLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  feedback: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  feedbackText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 19,
    fontVariant: ['tabular-nums'],
  },
});
