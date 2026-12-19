import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { strategyLabel } from '@/lib/decisionText';
import { signedMoney, currencyOf } from '@/lib/format';
import { Tile, TileLabel, BentoQuiet } from '@/components/bento';

const ink = 'font-sans text-[16px] font-semibold text-text-primary dark:text-text-primary-dark';
const copy =
  'font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark';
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
  return (
    <View className="gap-2 py-2">
      <Text className={ink}>{pass ? 'Why pass?' : 'What should Morrow remember?'}</Text>
      <View className="flex-row flex-wrap gap-2">
        {(pass
          ? ['Good restraint', 'Missed opportunity', 'Risk limit', 'Weak signal']
          : reasons
        ).map((tag) => {
          const selected = draft.tag === tag;
          return (
            <Pressable
              key={tag}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => change({ ...draft, tag: selected ? '' : tag })}
              className={
                'justify-center rounded-full px-3 min-h-[44px] ' +
                (selected ? 'bg-[#6551BF]' : 'bg-bg-tile-inset dark:bg-bg-tile-inset-dark')
              }
            >
              <Text className={selected ? 'font-sans text-[14px] text-white' : copy}>{tag}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        multiline
        maxLength={1800}
        accessibilityLabel="Optional review note"
        placeholder="Optional note · saved with your grade"
        placeholderTextColor="#85848D"
        value={draft.note}
        onChangeText={(note) => change({ ...draft, note })}
        className="rounded-2xl px-4 py-3 min-h-[70px] bg-bg-tile-inset dark:bg-bg-tile-inset-dark font-sans text-[16px] text-text-primary dark:text-text-primary-dark"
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
      <View className="gap-1">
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
            <Text className={copy}>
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
        <Text className={ink}>
          {w.closed
            ? cash(w.pnl) + ' realized · ' + w.wins + ' wins from ' + w.closed + ' closes'
            : 'No paper exits in the last seven days'}
        </Text>
        <Text className={copy}>
          Last 7 days · {w.good} good calls · {w.bad} bad calls
        </Text>
        {patterns.map((p) => (
          <Text key={p.tag} className={ink}>
            {p.tag} · flagged {p.count} times across your history
          </Text>
        ))}
      </Tile>
      <Tile className="gap-3">
        <TileLabel>Strategy experiments</TileLabel>
        <Text className={copy}>
          Two bad calls in the same strategy, direction and market regime start a comparison. What
          if Morrow skipped those entries? Positive amounts mean skipping would have helped. Orders
          stay unchanged.
        </Text>
        {rule.isError && (
          <Text className={copy}>Could not change the rule. Refresh and retry.</Text>
        )}
        {data.rules.map((r) => (
          <View key={JSON.stringify(r)}>
            <Text className={ink}>
              Manual approval · {strategyLabel(r.strategy)} · {r.side} · {strategyLabel(r.regime)}
            </Text>
            {toggle(r, false)}
          </View>
        ))}
        {experiments.map((e) => (
          <View key={JSON.stringify([e.strategy, e.side, e.regime])} className="gap-1">
            <Text className={ink}>
              {strategyLabel(e.strategy)} · {e.side} · {strategyLabel(e.regime)}
            </Text>
            <Text className={copy}>
              Replay through {new Date(e.start).toLocaleDateString()} · {cash(e.replay)} across{' '}
              {e.past} trades
            </Text>
            <Text className={copy}>
              Since then ·{' '}
              {e.future
                ? cash(e.forward) + ' across ' + e.future + ' new trades'
                : 'Waiting for new closes'}
            </Text>
            <Text className={ink}>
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
        {!experiments.length && <Text className={ink}>Waiting for a repeated pattern</Text>}
      </Tile>
      {g && (
        <Tile className="gap-2">
          <TileLabel>Review a pass · hypothetical</TileLabel>
          <Text className={ink}>
            {g.side} {g.symbol} · {g.reason} · {signedMoney(g.pnl, currencyOf(g.symbol), 2)}
          </Text>
          <Text className={copy}>
            {g.detail || 'No trade was placed.'} Was passing the right call?
          </Text>
          <BentoQuiet label="View decision" onPress={() => router.push('/decision/' + g.id)} />
          <Feedback
            pass
            draft={draft.id === g.id ? draft : blank}
            change={(d) => set({ ...d, id: g.id })}
          />
          <View className="flex-row flex-wrap gap-3">
            {(['good', 'bad', 'skip'] as const).map((v, i) => (
              <Pressable
                key={v}
                disabled={grade.isPending}
                accessibilityRole="button"
                className="justify-center min-h-[44px]"
                onPress={() => grade.mutate({ id: g.id, grade: v })}
              >
                <Text className={ink}>{['Right to pass', 'Wrong to pass', 'Skip'][i]}</Text>
              </Pressable>
            ))}
          </View>
          {grade.isError && <Text className={copy}>Couldn’t save. Try again.</Text>}
        </Tile>
      )}
      {memory.length > 0 && (
        <Tile className="gap-3">
          <TileLabel>Personal notes · most recent 25</TileLabel>
          {memory.map((m) => (
            <Pressable key={m.id} onPress={() => router.push('/decision/' + m.id)}>
              <Text className={ink}>
                {m.symbol} · {m.hypothetical ? 'Pass · ' : ''}
                {m.grade} · {new Date(m.at).toLocaleDateString()}
              </Text>
              <Text className={copy}>
                {[m.strategy, m.regime]
                  .filter(Boolean)
                  .map((v) => strategyLabel(v))
                  .join(' · ')}
              </Text>
              <Text className={copy}>{m.notes}</Text>
            </Pressable>
          ))}
        </Tile>
      )}
    </>
  );
}
