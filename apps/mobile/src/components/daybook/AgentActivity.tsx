import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Activity, ArrowUpRight, Cpu, History, TrendingUp } from 'lucide-react-native';

import { paperTones } from '@app/ui/tokens';
import { StyleSheet, Text, View } from 'react-native';

import { request } from '@/lib/api';
import { strategyLabel } from '@/lib/decisionText';
import { currencyOf, signedMoney } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { CompanyLogo } from './CompanyLogo';
import {
  AnimatedBar,
  GradientAccordionCard,
  IconSquircle,
  PressScale,
} from './MotionPrimitives';
import { useInk, useIsDark } from './style';

interface Grade {
  id: string;
  symbol: string;
  at: string;
  grade: string;
  pnl: number | null;
}
interface Call {
  model: string;
  at: string;
  id: string | null;
  symbol: string | null;
  action: string | null;
  qty: number | null;
  price: number | null;
  rule: string | null;
  closed: string | null;
  pnl: number | null;
}
interface Summary {
  scanned: number;
  cleared: number;
  blocked: number;
  filled: number;
  models: {
    model: string;
    calls: number;
    cost: number;
    inputs: number;
    outputs: number;
    latest: string;
  }[];
  calls: Call[];
  grades: Grade[];
  exits: { reason: string | null; trades: number; wins: number; pnl: number }[];
}

const stamp = (v: string) =>
  new Date(v).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const exitLabel = (reason: string | null) =>
  reason === 'bracket_stop'
    ? 'Stop loss'
    : reason === 'bracket_target'
      ? 'Profit target'
      : reason === 'user_manual'
        ? 'Manual close'
        : strategyLabel(reason) || 'Other exit';

export function AgentActivity({ reviews = false }: { reviews?: boolean }) {
  const user = useAuthStore((s) => (s.status === 'authenticated' ? s.user?.userId : null));
  const router = useRouter();
  const ink = useInk();
  const dark = useIsDark();
  const tones = paperTones[dark ? 'dark' : 'light'];

  const { data, isError, refetch } = useQuery({
    queryKey: ['agent-activity', user],
    enabled: !!user,
    queryFn: ({ signal }) => request<Summary>('/api/v1/decisions/agent-activity', { signal }),
    staleTime: 15000,
    refetchInterval: 60000,
  });

  if (!data) {
    if (isError) {
      return (
        <PressScale
          haptic="light"
          accessibilityRole="button"
          onPress={() => void refetch()}
          style={[
            styles.retryCard,
            { backgroundColor: ink.bgTile, borderColor: ink.hairline },
          ]}
        >
          <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>
            Agent activity unavailable
          </Text>
          <Text style={[styles.caption, { color: ink.accentText }]}>Tap to retry</Text>
        </PressScale>
      );
    }
    return (
      <View
        style={[
          styles.card,
          styles.loadingCard,
          { backgroundColor: ink.bgTile, borderColor: ink.hairline },
        ]}
      >
        <Text style={[styles.caption, { color: ink.textSecondary }]}>Loading activity…</Text>
      </View>
    );
  }

  if (reviews) {
    const historyTone = tones.lavender;
    return (
      <View style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
        <View style={styles.overviewHeader}>
          <IconSquircle
            icon={History}
            color={historyTone.badgeInk}
            bg={dark ? historyTone.mid : historyTone.start}
            borderColor={historyTone.border}
            size={40}
            iconSize={19}
            radius={12}
          />
          <View style={styles.flex}>
            <Text style={[styles.sectionTitle, { color: ink.textPrimary }]}>Recent grades</Text>
            <Text style={[styles.caption, { color: ink.textSecondary }]}>Last 180 days</Text>
          </View>
          <View style={[styles.countPill, { backgroundColor: ink.bgTileInset }]}>
            <Text style={[styles.metaValue, { color: ink.textSecondary }]}>
              {data.grades.length}
            </Text>
          </View>
        </View>
        {!data.grades.length ? (
          <Text style={[styles.caption, { color: ink.textSecondary }]}>
            Grade a closed trade in Review to start your history.
          </Text>
        ) : (
          <View style={styles.list}>
            {data.grades.map((g, i) => {
              const gradeTone =
                g.grade === 'good'
                  ? { label: 'Good call', fg: ink.mint, bg: ink.mintSubtle }
                  : g.grade === 'bad'
                    ? { label: 'Bad call', fg: ink.rose, bg: ink.roseSubtle }
                    : { label: 'Skipped', fg: ink.textSecondary, bg: ink.bgTileInset };
              return (
                <PressScale
                  key={g.id}
                  haptic="selection"
                  scaleTo={0.985}
                  accessibilityRole="button"
                  onPress={() => router.push(`/decision/${g.id}`)}
                  style={[
                    styles.listRow,
                    i > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: ink.hairline,
                    },
                  ]}
                >
                  <CompanyLogo size={36} symbol={g.symbol} />
                  <View style={styles.flex}>
                    <View style={styles.inlineRow}>
                      <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>
                        {g.symbol}
                      </Text>
                      <View style={[styles.pill, { backgroundColor: gradeTone.bg }]}>
                        <Text style={[styles.pillText, { color: gradeTone.fg }]}>
                          {gradeTone.label}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.caption, { color: ink.textSecondary }]}>
                      Reviewed {stamp(g.at)}
                    </Text>
                  </View>
                  <View style={styles.trailing}>
                    <Text
                      style={[
                        styles.tabularStrong,
                        {
                          color:
                            g.pnl == null
                              ? ink.textTertiary
                              : g.pnl < 0
                                ? ink.rose
                                : ink.mint,
                        },
                      ]}
                    >
                      {g.pnl == null ? 'Unpriced' : signedMoney(g.pnl, currencyOf(g.symbol), 2)}
                    </Text>
                    <ArrowUpRight size={15} color={ink.textTertiary} />
                  </View>
                </PressScale>
              );
            })}
          </View>
        )}
      </View>
    );
  }

  const maxCount = Math.max(data.scanned, data.blocked + data.cleared, data.filled, 1);
  const blueTone = tones.blue;
  const peachTone = tones.peach;
  const mintTone = tones.mint;

  const stages = [
    {
      role: 'Strategy scanner',
      count: data.scanned,
      detail: 'Evaluated against market rules',
      color: blueTone.badgeInk,
    },
    {
      role: 'Risk checks',
      count: data.blocked,
      detail: `${data.blocked} blocked · ${data.cleared} cleared`,
      color: peachTone.badgeInk,
    },
    {
      role: 'Execution',
      count: data.filled,
      detail: 'Decisions with at least one fill',
      color: mintTone.badgeInk,
    },
  ];

  const totalExitPnl = data.exits.reduce((sum, x) => sum + Number(x.pnl), 0);
  const totalExitTrades = data.exits.reduce((sum, x) => sum + x.trades, 0);
  const totalCalls = data.models.reduce((sum, m) => sum + m.calls, 0);
  const totalCost = data.models.reduce((sum, m) => sum + Number(m.cost), 0);
  const linkedCalls = data.calls.filter((c) => c.id && c.symbol);
  const unlinkedCount = data.calls.filter((c) => !c.id).length;

  return (
    <View style={styles.group}>
      {/* Primary overview — open by default */}
      <View style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
        <View style={styles.overviewHeader}>
          <IconSquircle
            icon={Activity}
            color={blueTone.badgeInk}
            bg={dark ? blueTone.mid : blueTone.start}
            borderColor={blueTone.border}
            size={42}
            iconSize={20}
            radius={13}
          />
          <View style={styles.flex}>
            <Text style={[styles.sectionTitle, { color: ink.textPrimary }]}>
              Decision breakdown
            </Text>
            <Text style={[styles.caption, { color: ink.textSecondary }]}>
              Last 30 days · rule-based pipeline
            </Text>
          </View>
          <Text style={[styles.heroCount, { color: ink.textPrimary }]}>
            {data.scanned.toLocaleString()}
          </Text>
        </View>

        <View style={styles.stageList}>
          {stages.map((s, i) => {
            const pct = Math.max(s.count > 0 ? 4 : 0, Math.min(100, (s.count / maxCount) * 100));
            return (
              <View key={s.role} style={styles.stageItem}>
                <View style={styles.stageTop}>
                  <View style={styles.inlineRow}>
                    <View style={[styles.stageDot, { backgroundColor: s.color }]} />
                    <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>{s.role}</Text>
                  </View>
                  <Text style={[styles.tabularStrong, { color: ink.textPrimary }]}>
                    {s.count.toLocaleString()}
                  </Text>
                </View>
                <AnimatedBar
                  pct={pct}
                  color={s.color}
                  trackColor={ink.bgTileInset}
                  height={8}
                  delay={i * 120}
                />
                <Text style={[styles.caption, { color: ink.textSecondary }]}>{s.detail}</Text>
              </View>
            );
          })}
        </View>

        <View style={[styles.footerRow, { borderTopColor: ink.hairline }]}>
          <Text style={[styles.footnote, styles.footerNote, { color: ink.textTertiary }]}>
            Models may flag event risk, never place orders on their own.
          </Text>
          <PressScale
            haptic="light"
            scaleTo={0.96}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Open ledger"
            onPress={() => router.push('/approvals')}
            containerStyle={styles.footerActionWrap}
            style={[
              styles.inlineAction,
              {
                backgroundColor: dark ? blueTone.mid : blueTone.start,
                borderColor: blueTone.border,
              },
            ]}
          >
            <Text style={[styles.inlineActionText, { color: blueTone.badgeInk }]}>Ledger</Text>
            <ArrowUpRight size={14} color={blueTone.badgeInk} />
          </PressScale>
        </View>
      </View>

      {/* Collapsible: Alpaca paper exits */}
      <GradientAccordionCard
        tone={totalExitTrades > 0 && totalExitPnl < 0 ? 'peach' : 'gold'}
        variant="waveB"
        icon={TrendingUp}
        title="Alpaca paper exits"
        summary={
          totalExitTrades > 0
            ? `${totalExitTrades} closed · last 30 days`
            : 'No recorded closes in the last 30 days'
        }
        badge={totalExitTrades > 0 ? signedMoney(totalExitPnl, 'USD', 2) : '—'}
      >
        {data.exits.length === 0 ? (
          <Text style={[styles.caption, { color: ink.textSecondary }]}>
            No recorded closes with a paper fill yet.
          </Text>
        ) : (
          <View style={styles.list}>
            {data.exits.map((x, i) => (
              <View
                key={x.reason ?? 'unknown'}
                style={[
                  styles.exitRow,
                  i > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: ink.hairline,
                  },
                ]}
              >
                <View style={styles.flex}>
                  <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>
                    {exitLabel(x.reason)}
                  </Text>
                  <Text style={[styles.caption, { color: ink.textSecondary }]}>
                    {x.wins} of {x.trades} profitable
                  </Text>
                </View>
                <Text
                  style={[
                    styles.tabularStrong,
                    { color: x.pnl < 0 ? ink.rose : ink.mint },
                  ]}
                >
                  {signedMoney(x.pnl, 'USD', 2)}
                </Text>
              </View>
            ))}
          </View>
        )}
        <PressScale
          haptic="light"
          scaleTo={0.985}
          accessibilityRole="button"
          onPress={() => router.push('/positions')}
          style={[styles.accordionLink, { borderTopColor: ink.hairline }]}
        >
          <Text style={[styles.bodyStrong, { color: ink.accentText }]}>See portfolio</Text>
          <ArrowUpRight size={16} color={ink.accentText} />
        </PressScale>
      </GradientAccordionCard>

      {/* Collapsible: Model usage & spend */}
      <GradientAccordionCard
        tone="lavender"
        variant="waveC"
        icon={Cpu}
        title="Model usage & spend"
        summary={
          totalCalls > 0
            ? `${totalCalls.toLocaleString()} calls · last 30 days`
            : 'No model calls recorded yet'
        }
        badge={totalCalls > 0 ? `$${totalCost.toFixed(4)}` : '—'}
      >
        {!data.models.length ? (
          <Text style={[styles.caption, { color: ink.textSecondary }]}>
            No model calls recorded for this account.
          </Text>
        ) : (
          <View style={styles.list}>
            {data.models.map((x, i) => (
              <View
                key={x.model}
                style={[
                  styles.modelRow,
                  i > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: ink.hairline,
                  },
                ]}
              >
                <View style={styles.stageTop}>
                  <Text style={[styles.bodyStrong, styles.flex, { color: ink.textPrimary }]}>
                    {x.model}
                  </Text>
                  <Text style={[styles.tabularStrong, { color: ink.textPrimary }]}>
                    ${Number(x.cost).toFixed(5)}
                  </Text>
                </View>
                <Text style={[styles.caption, { color: ink.textSecondary }]}>
                  {x.calls.toLocaleString()} logged · {x.inputs.toLocaleString()} in ·{' '}
                  {x.outputs.toLocaleString()} out
                </Text>
                <Text style={[styles.footnote, { color: ink.textTertiary }]}>
                  Last run {stamp(x.latest)}
                </Text>
              </View>
            ))}
          </View>
        )}
        <Text style={[styles.footnote, { color: ink.textTertiary }]}>
          Estimates use logged tokens. Free allowances, credits, and other apps can change your
          provider bill.
        </Text>
      </GradientAccordionCard>

      {/* Collapsible: Recent model checks */}
      <GradientAccordionCard
        tone="cyan"
        variant="waveA"
        icon={History}
        title="Recent model checks"
        summary={
          linkedCalls.length > 0
            ? `${linkedCalls.length} linked ${linkedCalls.length === 1 ? 'decision' : 'decisions'}`
            : 'No decisions linked to latest calls'
        }
        badge={String(linkedCalls.length)}
      >
        {linkedCalls.length === 0 ? (
          <Text style={[styles.caption, { color: ink.textSecondary }]}>
            No decisions linked to the latest calls.
          </Text>
        ) : (
          <View style={styles.list}>
            {linkedCalls.map((c, i) => (
              <PressScale
                key={`${c.id}-${i}`}
                haptic="selection"
                scaleTo={0.985}
                accessibilityRole="button"
                onPress={() => router.push(`/decision/${c.id}`)}
                style={[
                  styles.listRow,
                  i > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: ink.hairline,
                  },
                ]}
              >
                <CompanyLogo size={36} symbol={c.symbol ?? ''} />
                <View style={styles.flex}>
                  <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>
                    {c.symbol} · {c.action}
                  </Text>
                  <Text style={[styles.caption, { color: ink.textSecondary }]}>
                    {c.qty
                      ? `${c.qty} filled${c.price ? ` @ ${c.price}` : ''}`
                      : c.rule
                        ? strategyLabel(c.rule)
                        : 'No recorded fill'}{' '}
                    · {stamp(c.at)}
                  </Text>
                  <Text style={[styles.footnote, { color: ink.textTertiary }]}>
                    {c.model}
                    {c.pnl != null
                      ? ` · Closed ${signedMoney(c.pnl, currencyOf(c.symbol ?? ''), 2)}`
                      : ''}
                  </Text>
                </View>
                <ArrowUpRight size={15} color={ink.textTertiary} />
              </PressScale>
            ))}
          </View>
        )}
        {unlinkedCount > 0 && (
          <Text style={[styles.footnote, { color: ink.textTertiary }]}>
            {unlinkedCount} of the latest {data.calls.length} calls have no linked decision.
          </Text>
        )}
      </GradientAccordionCard>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 14 },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 18,
  },
  loadingCard: {
    paddingVertical: 22,
  },
  retryCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  overviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  sectionTitle: {
    fontFamily: 'Figtree',
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 21,
  },
  heroCount: {
    fontFamily: 'Newsreader',
    fontSize: 30,
    lineHeight: 34,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.6,
  },
  stageList: { gap: 16 },
  stageItem: { gap: 7 },
  stageTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stageDot: { width: 8, height: 8, borderRadius: 4 },
  footerRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  footerNote: {
    flex: 1,
    minWidth: 160,
  },
  footerActionWrap: {
    flexShrink: 0,
  },
  inlineAction: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  inlineActionText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 16,
  },
  accordionLink: {
    minHeight: 46,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  list: { gap: 0 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    minHeight: 58,
  },
  exitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 11,
  },
  modelRow: {
    gap: 4,
    paddingVertical: 11,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  pillText: {
    fontFamily: 'Figtree',
    fontSize: 11,
    fontWeight: '600',
  },
  metaValue: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  bodyStrong: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  tabularStrong: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
  caption: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  footnote: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 17,
  },
  flex: { flex: 1, minWidth: 0 },
});
