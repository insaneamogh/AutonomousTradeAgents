import { SlidersHorizontal } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { usePendingApprovals } from '@/hooks/useApprovals';
import { formatMoney } from '../home/format';
import { SizingStrip } from './AgentProgress';
import { instrument } from './companies';
import { GradientAccordionCard, PressScale } from './MotionPrimitives';
import { parseSize } from './progress';
import { type, useInk } from './style';

export function StrategyLab() {
  const ink = useInk();
  const [draft, edit] = useState('size_pct = 50\nmax_shares = 10');
  const [preview, replay] = useState<{ id: string; draft: string }>();
  const proposals = usePendingApprovals();
  const pick = proposals.data?.find(
    (p) => !p.isOption && !p.opensShort && p.side === 'BUY' && p.qty >= 1,
  );
  const applied = preview && preview.id === pick?.id ? preview.draft : '';
  const match = pick ? parseSize(applied, pick.qty) : null;
  const qty = match ?? 0;

  const summary = pick
    ? `Preview on ${pick.symbol} · ${pick.qty} shares`
    : 'Local sizing sandbox · no orders';

  return (
    <GradientAccordionCard
      tone="lavender"
      variant="banner"
      icon={SlidersHorizontal}
      title="Strategy lab"
      summary={summary}
      badge="Local"
    >
      <Text style={[styles.description, { color: ink.textSecondary }]}>
        Test 1–100% of a pending buy proposal with a share cap. Calculations stay on your device —
        no orders or saved rules.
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
        <PressScale
          haptic="light"
          scaleTo={0.97}
          accessibilityRole="button"
          style={[styles.cta, { backgroundColor: ink.cta }]}
          onPress={() => replay({ draft: draft || ' ', id: pick.id })}
        >
          <Text style={[styles.ctaLabel, { color: ink.ctaLabel }]}>
            Preview on {pick.symbol} · {pick.qty} shares
          </Text>
        </PressScale>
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
    </GradientAccordionCard>
  );
}

const styles = StyleSheet.create({
  description: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
  },
  previewBox: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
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
    minHeight: 50,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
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
