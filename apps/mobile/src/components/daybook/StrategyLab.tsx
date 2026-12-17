import { SizingStrip } from './AgentProgress';
import { parseSize } from './progress';
import { Paper } from './Paper';
import { useState } from 'react';
import { StyleSheet, Pressable, Text, TextInput, View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { formatMoney } from '../home/format';
import { instrument } from './companies';
import { type, useInk } from './style';

export function StrategyLab() {
  const ink = useInk();
  const [open, toggle] = useState(false);
  const [draft, edit] = useState('size_pct = 50\nmax_shares = 10');
  const [preview, replay] = useState<{ id: string; draft: string }>();
  const proposals = usePendingApprovals();
  const pick = proposals.data?.find(
    (p) => !p.isOption && !p.opensShort && p.side === 'BUY' && p.qty >= 1,
  );
  const applied = preview && preview.id === pick?.id ? preview.draft : '';
  const match = pick ? parseSize(applied, pick.qty) : null;
  const qty = match ?? 0;
  return (
    <View style={styles.lab}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => toggle(!open)}
        style={type.row}
      >
        <View style={styles.body}>
          <Text style={[type.title, { color: ink.textPrimary }]}>Position size preview</Text>
          <Text style={[type.label, { color: ink.textSecondary }]}>
            Local calculation only. No orders or saved rules.
          </Text>
        </View>
        {open ? <ChevronUp color={ink.textSecondary} /> : <ChevronDown color={ink.textSecondary} />}
      </Pressable>
      {open && (
        <>
          <Text style={[type.body, { color: ink.textSecondary }]}>
            Use 1–100% of the proposed shares, then cap the quantity. This preview never places an
            order or updates your strategy.
          </Text>
          {pick && (
            <View className="gap-3 p-5 rounded-3xl overflow-hidden">
              <Paper tone="lilac" />
              <Text style={[type.label, { color: ink.textSecondary }]}>
                {pick.symbol} · {match === null ? 'Original proposal' : 'Draft only'}
              </Text>
              <View style={[type.row, styles.options]}>
                <Text style={[type.number, { color: ink.textPrimary }]}>
                  {match ?? pick.qty} shares
                </Text>
                <Text style={[type.number, { color: ink.textPrimary }]}>
                  {formatMoney(
                    (pick.estimatedNotional * (match ?? pick.qty)) / pick.qty,
                    instrument(pick.symbol).currency,
                    2,
                  )}
                </Text>
              </View>
              <SizingStrip key={pick.id} qty={pick.qty} target={match ?? pick.qty} />
            </View>
          )}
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
            style={[styles.editor, { backgroundColor: ink.bgTileInset, color: ink.textPrimary }]}
          />
          {pick ? (
            <Pressable
              accessibilityRole="button"
              style={[type.button, { backgroundColor: ink.cta }]}
              onPress={() => replay({ draft: draft || ' ', id: pick.id })}
            >
              <Text style={[type.body, { color: ink.ctaLabel }]}>
                Preview on {pick.symbol} · {pick.qty} shares
              </Text>
            </Pressable>
          ) : (
            <Text style={[type.label, { color: ink.textSecondary }]}>
              {proposals.isError
                ? 'Approval queue unavailable.'
                : 'Preview needs a pending equity buy of at least one share.'}
            </Text>
          )}
          {!!applied && pick && (
            <Text
              accessibilityLiveRegion="polite"
              style={[type.body, { color: match !== null ? ink.accentPrimary : ink.rose }]}
            >
              {match !== null
                ? qty
                  ? `${pick.symbol} · ${qty} shares · est. ${formatMoney((pick.estimatedNotional * qty) / pick.qty, instrument(pick.symbol).currency, 2)}`
                  : 'Skip · below one whole share.'
                : 'Enter size_pct = 1–100 followed by max_shares = 1–999999 on a new line.'}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  lab: { gap: 12, paddingVertical: 12 },
  body: { flex: 1 },
  options: { flexWrap: 'wrap' },
  editor: {
    padding: 16,
    fontFamily: 'Courier',
    fontSize: 16,
    lineHeight: 24,
    minHeight: 94,
    borderRadius: 14,
  },
});
