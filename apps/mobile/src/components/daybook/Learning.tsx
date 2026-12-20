import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, ChevronsRight, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { strategyLabel } from '@/lib/decisionText';
import { signedMoney, currencyOf } from '@/lib/format';
import { Tile, TileLabel, BentoQuiet } from '@/components/bento';
import { PressScale } from './MotionPrimitives';
import { useInk } from './style';

const cash = (n: number) => signedMoney(n, 'USD', 2);
const reasons = [
  'Late entry',
  'Early entry',
  'Market conditions',
  'Too large',
  'Tight stop',
  'Late exit',
  'Wrong strategy',
  'Acceptable loss',
  'Well executed',
];
export type Draft = { tag: string; note: string };
export const blank: Draft = { tag: '', note: '' };
export const feedback = (d: Draft) =>
  [d.tag && '[' + d.tag + ']', d.note.trim()].filter(Boolean).join(' ') || undefined;

export function Feedback({
  draft,
  change,
  pass = false,
}: {
  draft: Draft;
  change: (next: Draft) => void;
  pass?: boolean;
}) {
  const ink = useInk();
  const tags = pass
    ? ['Good restraint', 'Missed opportunity', 'Risk limit', 'Weak signal']
    : reasons;

  return (
    <View style={styles.feedback}>
      <Text style={[styles.heading, { color: ink.textPrimary }]}>
        {pass ? 'Why pass?' : 'What should Morrow remember?'}
      </Text>
      <View style={styles.tagGrid}>
        {tags.map((tag) => {
          const selected = draft.tag === tag;
          return (
            <PressScale
              key={tag}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              haptic="selection"
              scaleTo={0.96}
              onPress={() => change({ ...draft, tag: selected ? '' : tag })}
              style={[
                styles.tag,
                {
                  backgroundColor: selected ? ink.bgTile : ink.bgTileInset,
                  borderColor: selected ? ink.accentPrimary : ink.hairline,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.tagLabel,
                  selected && styles.tagLabelSelected,
                  { color: selected ? ink.accentText : ink.textSecondary },
                ]}
              >
                {tag}
              </Text>
            </PressScale>
          );
        })}
      </View>
      <TextInput
        multiline
        maxLength={1800}
        accessibilityLabel="Optional review note"
        placeholder="Optional note · saved with your grade"
        placeholderTextColor={ink.textTertiary}
        value={draft.note}
        onChangeText={(note) => change({ ...draft, note })}
        style={[
          styles.noteInput,
          {
            backgroundColor: ink.bgTileInset,
            borderColor: ink.hairline,
            color: ink.textPrimary,
          },
        ]}
      />
    </View>
  );
}

type Trade = { id: string; symbol: string; strategy: string | null; at: string };
type Rule = { strategy: string; side: string; regime: string };
type Report = {
  rules: Rule[];
  week: { closed: number; wins: number; bad: number; good: number; pnl: number };
  patterns: { tag: string; count: number }[];
  experiments: {
    strategy: string;
    regime: string;
    side: string;
    start: string;
    past: number;
    future: number;
    replay: number;
    forward: number;
    recommend: boolean;
  }[];
  ghosts: (Trade & { side: string; reason: string; detail: string | null; pnl: number })[];
  memory: (Trade & {
    notes: string;
    grade: string;
    regime: string | null;
    hypothetical: boolean;
  })[];
};
export function Learning() {
  const ink = useInk();
  const uid = useAuthStore((s) => s.user?.userId);
  const router = useRouter();
  const { data, refetch, isError } = useQuery({
    queryKey: ['learning', uid],
    enabled: !!uid,
    queryFn: ({ signal }) => request<Report>('/api/v1/review/learning', { signal }),
    staleTime: 30000,
  });
  const [draft, set] = useState({ id: '', ...blank });
  const [confirm, setConfirm] = useState('');
  const rule = useMutation({
    mutationFn: ({ strategy, side, regime, enabled }: Rule & { enabled: boolean }) =>
      request('/api/v1/review/learning/rule', {
        method: 'PUT',
        body: { strategy, side, regime, enabled },
      }),
    onSuccess: async () => {
      setConfirm('');
      await refetch();
    },
  });
  function toggle(r: Rule, enabled: boolean) {
    const id = JSON.stringify([r.strategy, r.side, r.regime, enabled]);
    return (
      <View style={styles.ruleActions}>
        <BentoQuiet
          label={
            confirm === id
              ? 'Confirm change'
              : enabled
                ? 'Require my approval for these entries'
                : 'Remove this manual review rule'
          }
          onPress={() => {
            if (rule.isPending) return;
            if (confirm === id) rule.mutate({ ...r, enabled });
            else setConfirm(id);
          }}
        />
        {confirm === id && (
          <>
            <Text style={[styles.copy, { color: ink.textSecondary }]}>
              {enabled
                ? 'New matching paper entries will wait for your approval. Exits stay automatic.'
                : 'Matching proposals will follow your existing automation settings again.'}
            </Text>
            <BentoQuiet label="Cancel" onPress={() => setConfirm('')} />
          </>
        )}
      </View>
    );
  }
  const grade = useMutation({
    mutationFn: ({ id, grade }: { id: string; grade: string }) =>
      request('/api/v1/review/passes/' + id, {
        method: 'POST',
        body: { grade, notes: id === draft.id ? feedback(draft) : undefined },
      }),
    onSuccess: async () => {
      set({ id: '', ...blank });
      await refetch();
    },
  });
  if (isError) return <BentoQuiet label="Retry personal review" onPress={() => void refetch()} />;
  if (!data) return null;
  const { week: w, experiments, patterns, memory } = data;
  const g = data.ghosts[0];
  return (
    <>
      <Tile className="gap-3">
        <TileLabel>Weekly reflection · Alpaca paper</TileLabel>
        <Text style={[styles.heading, styles.tabular, { color: ink.textPrimary }]}>
          {w.closed
            ? cash(w.pnl) + ' realized · ' + w.wins + ' wins from ' + w.closed + ' closes'
            : 'No paper exits in the last seven days'}
        </Text>
        <Text style={[styles.copy, styles.tabular, { color: ink.textSecondary }]}>
          Last 7 days · <Text style={{ color: ink.gain }}>{w.good} good calls</Text> ·{' '}
          <Text style={{ color: ink.rose }}>{w.bad} bad calls</Text>
        </Text>
        {patterns.map((p) => (
          <Text key={p.tag} style={[styles.heading, styles.tabular, { color: ink.textPrimary }]}>
            {p.tag} · flagged {p.count} times across your history
          </Text>
        ))}
      </Tile>
      <Tile className="gap-3">
        <TileLabel>Strategy experiments</TileLabel>
        <Text style={[styles.copy, { color: ink.textSecondary }]}>
          Two bad calls in the same strategy, direction and market regime start a comparison. What
          if Morrow skipped those entries? Positive amounts mean skipping would have helped. Orders
          stay unchanged.
        </Text>
        {rule.isError && (
          <Text style={[styles.copy, { color: ink.rose }]}>
            Could not change the rule. Refresh and retry.
          </Text>
        )}
        {data.rules.map((r, i) => (
          <View
            key={JSON.stringify(r)}
            style={[
              styles.rowBlock,
              i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
            ]}
          >
            <Text style={[styles.heading, { color: ink.textPrimary }]}>
              Manual approval · {strategyLabel(r.strategy)} · {r.side} · {strategyLabel(r.regime)}
            </Text>
            {toggle(r, false)}
          </View>
        ))}
        {experiments.map((e, i) => (
          <View
            key={JSON.stringify([e.strategy, e.side, e.regime])}
            style={[
              styles.rowBlock,
              (i > 0 || data.rules.length > 0) && {
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: ink.hairline,
              },
            ]}
          >
            <Text style={[styles.heading, { color: ink.textPrimary }]}>
              {strategyLabel(e.strategy)} · {e.side} · {strategyLabel(e.regime)}
            </Text>
            <Text style={[styles.copy, styles.tabular, { color: ink.textSecondary }]}>
              Replay through {new Date(e.start).toLocaleDateString()} · {cash(e.replay)} across{' '}
              {e.past} trades
            </Text>
            <Text style={[styles.copy, styles.tabular, { color: ink.textSecondary }]}>
              Since then ·{' '}
              {e.future
                ? cash(e.forward) + ' across ' + e.future + ' new trades'
                : 'Waiting for new closes'}
            </Text>
            <Text
              style={[styles.heading, { color: e.recommend ? ink.accentText : ink.textPrimary }]}
            >
              {e.recommend
                ? 'Review a possible entry filter before changing this strategy.'
                : 'Keep observing'}
            </Text>
            {e.recommend &&
              !data.rules.some(
                (r) => r.strategy === e.strategy && r.side === e.side && r.regime === e.regime,
              ) &&
              toggle(e, true)}
          </View>
        ))}
        {!experiments.length && (
          <Text style={[styles.copy, { color: ink.textSecondary }]}>
            Waiting for a repeated pattern
          </Text>
        )}
      </Tile>
      {g && (
        <Tile className="gap-3">
          <TileLabel>Review a pass · hypothetical</TileLabel>
          <Text style={[styles.heading, styles.tabular, { color: ink.textPrimary }]}>
            {g.side} {g.symbol} · {g.reason} · {signedMoney(g.pnl, currencyOf(g.symbol), 2)}
          </Text>
          <Text style={[styles.copy, { color: ink.textSecondary }]}>
            {g.detail || 'No trade was placed.'} Was passing the right call?
          </Text>
          <BentoQuiet label="View decision" onPress={() => router.push('/decision/' + g.id)} />
          <Feedback
            pass
            draft={draft.id === g.id ? draft : blank}
            change={(d) => set({ ...d, id: g.id })}
          />
          <View style={[styles.divider, { backgroundColor: ink.hairline }]} />
          <View style={styles.controls}>
            {(['bad', 'skip', 'good'] as const).map((v) => {
              const isGood = v === 'good';
              const isBad = v === 'bad';
              const Icon = isGood ? Check : isBad ? X : ChevronsRight;
              const label = isGood ? 'Right to pass' : isBad ? 'Wrong to pass' : 'Skip';
              const color = isGood || isBad ? '#FFFFFF' : ink.textSecondary;
              const fill = isGood ? '#283609' : isBad ? '#350914' : ink.bgTileInset;
              const border = isGood ? ink.volt : isBad ? ink.pulseRed : ink.bgTileInset;
              return (
                <PressScale
                  key={v}
                  disabled={grade.isPending}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  haptic={v === 'skip' ? 'selection' : 'medium'}
                  scaleTo={0.95}
                  containerStyle={styles.verdict}
                  style={[
                    styles.action,
                    grade.isPending && styles.actionDisabled,
                    { backgroundColor: fill, borderColor: border },
                  ]}
                  onPress={() => grade.mutate({ id: g.id, grade: v })}
                >
                  <View style={styles.iconSlot}>
                    <Icon size={18} color={color} strokeWidth={2.2} />
                  </View>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                    style={[styles.actionLabel, { color }]}
                  >
                    {label}
                  </Text>
                </PressScale>
              );
            })}
          </View>
          {grade.isError && (
            <Text style={[styles.copy, styles.errorText, { color: ink.rose }]}>
              Couldn’t save. Try again.
            </Text>
          )}
        </Tile>
      )}
      {memory.length > 0 && (
        <Tile className="gap-3">
          <TileLabel>Personal notes · most recent 25</TileLabel>
          {memory.map((m, i) => {
            const gradeColor =
              m.grade === 'good' ? ink.gain : m.grade === 'bad' ? ink.rose : ink.textSecondary;
            return (
              <Pressable
                key={m.id}
                accessibilityRole="button"
                onPress={() => router.push('/decision/' + m.id)}
                style={[
                  styles.noteRow,
                  i > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: ink.hairline,
                  },
                ]}
              >
                <Text style={[styles.heading, styles.tabular, { color: ink.textPrimary }]}>
                  {m.symbol} · {m.hypothetical ? 'Pass · ' : ''}
                  <Text style={{ color: gradeColor }}>{m.grade}</Text>
                  {' · '}
                  {new Date(m.at).toLocaleDateString()}
                </Text>
                <Text style={[styles.copy, { color: ink.textSecondary }]}>
                  {[m.strategy, m.regime]
                    .filter(Boolean)
                    .map((v) => strategyLabel(v))
                    .join(' · ')}
                </Text>
                {m.notes ? (
                  <Text style={[styles.copy, { color: ink.textSecondary }]}>{m.notes}</Text>
                ) : null}
              </Pressable>
            );
          })}
        </Tile>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  heading: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
  },
  copy: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  feedback: {
    gap: 10,
  },
  tagGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tag: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagLabel: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  tagLabelSelected: {
    fontWeight: '600',
  },
  noteInput: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 80,
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: 'top',
  },
  ruleActions: {
    gap: 6,
    paddingTop: 4,
  },
  rowBlock: {
    gap: 4,
    paddingTop: 10,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
  },
  verdict: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  action: {
    minHeight: 58,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  iconSlot: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '600',
    textAlign: 'center',
    width: '100%',
    includeFontPadding: false,
  },
  actionDisabled: {
    opacity: 0.5,
  },
  errorText: {
    textAlign: 'center',
  },
  noteRow: {
    gap: 2,
    paddingTop: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
});
