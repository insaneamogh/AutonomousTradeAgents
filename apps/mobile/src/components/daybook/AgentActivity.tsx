import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  Cpu,
  History,
  TrendingUp,
} from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { request } from '@/lib/api';
import { strategyLabel } from '@/lib/decisionText';
import { currencyOf, signedMoney } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { CompanyLogo } from './CompanyLogo';
import { driver, ease, useInk, useReduced } from './style';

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
        <Pressable
          accessibilityRole="button"
          onPress={() => void refetch()}
          style={({ pressed }) => [
            styles.retryCard,
            {
              backgroundColor: ink.bgTile,
              borderColor: ink.hairline,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>
            Agent activity unavailable
          </Text>
          <Text style={[styles.caption, { color: ink.accentText }]}>Tap to retry</Text>
        </Pressable>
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
    return (
      <View style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
        <View style={styles.overviewHeader}>
          <View style={[styles.iconBadge, { backgroundColor: ink.bgTileInset }]}>
            <History size={16} color={ink.accentPrimary} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.sectionTitle, { color: ink.textPrimary }]}>Recent grades</Text>
            <Text style={[styles.caption, { color: ink.textSecondary }]}>Last 180 days</Text>
          </View>
          <Text style={[styles.metaValue, { color: ink.textSecondary }]}>
            {data.grades.length}
          </Text>
        </View>
        {!data.grades.length ? (
          <Text style={[styles.caption, { color: ink.textSecondary }]}>
            Grade a closed trade in Review to start your history.
          </Text>
        ) : (
          <View style={styles.list}>
            {data.grades.map((g, i) => {
              const tone =
                g.grade === 'good'
                  ? { label: 'Good call', fg: ink.mint, bg: ink.mintSubtle }
                  : g.grade === 'bad'
                    ? { label: 'Bad call', fg: ink.rose, bg: ink.roseSubtle }
                    : { label: 'Skipped', fg: ink.textSecondary, bg: ink.bgTileInset };
              return (
                <Pressable
                  key={g.id}
                  accessibilityRole="button"
                  onPress={() => router.push(`/decision/${g.id}`)}
                  style={({ pressed }) => [
                    styles.listRow,
                    i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
                    { opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <CompanyLogo size={36} symbol={g.symbol} />
                  <View style={styles.flex}>
                    <View style={styles.inlineRow}>
                      <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>
                        {g.symbol}
                      </Text>
                      <View style={[styles.pill, { backgroundColor: tone.bg }]}>
                        <Text style={[styles.pillText, { color: tone.fg }]}>{tone.label}</Text>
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
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    );
  }

  const maxCount = Math.max(data.scanned, data.blocked + data.cleared, data.filled, 1);
  const stages = [
    {
      role: 'Strategy scanner',
      count: data.scanned,
      detail: 'Evaluated against market rules',
      color: ink.accentPrimary,
    },
    {
      role: 'Risk checks',
      count: data.blocked,
      detail: `${data.blocked} blocked · ${data.cleared} cleared`,
      color: ink.warning,
    },
    {
      role: 'Execution',
      count: data.filled,
      detail: 'Decisions with at least one fill',
      color: ink.mint,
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
          <View style={[styles.iconBadge, { backgroundColor: ink.bgTileInset }]}>
            <Activity size={16} color={ink.accentPrimary} />
          </View>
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
          {stages.map((s) => {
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
                <View style={[styles.track, { backgroundColor: ink.bgTileInset }]}>
                  <View style={[styles.fill, { width: `${pct}%`, backgroundColor: s.color }]} />
                </View>
                <Text style={[styles.caption, { color: ink.textSecondary }]}>{s.detail}</Text>
              </View>
            );
          })}
        </View>

        <View style={[styles.footerRow, { borderTopColor: ink.hairline }]}>
          <Text style={[styles.footnote, styles.flex, { color: ink.textTertiary }]}>
            Models may flag event risk, never place orders on their own.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/approvals')}
            style={({ pressed }) => [
              styles.inlineAction,
              { backgroundColor: ink.bgTileInset, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <Text style={[styles.inlineActionText, { color: ink.accentText }]}>Ledger</Text>
            <ArrowUpRight size={14} color={ink.accentText} />
          </Pressable>
        </View>
      </View>

      {/* Collapsible: Alpaca paper exits */}
      <ActivityAccordion
        icon={TrendingUp}
        iconColor={totalExitPnl < 0 ? ink.rose : ink.mint}
        iconBg={totalExitTrades > 0 ? (totalExitPnl < 0 ? ink.roseSubtle : ink.mintSubtle) : ink.bgTileInset}
        title="Alpaca paper exits"
        summary={
          totalExitTrades > 0
            ? `${totalExitTrades} closed · last 30 days`
            : 'No recorded closes in the last 30 days'
        }
        badge={
          totalExitTrades > 0 ? signedMoney(totalExitPnl, 'USD', 2) : '—'
        }
        badgeColor={
          totalExitTrades === 0
            ? ink.textTertiary
            : totalExitPnl < 0
              ? ink.rose
              : ink.mint
        }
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
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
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
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/positions')}
          style={({ pressed }) => [
            styles.accordionLink,
            { borderColor: ink.hairline, opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>See portfolio</Text>
          <ArrowUpRight size={15} color={ink.textSecondary} />
        </Pressable>
      </ActivityAccordion>

      {/* Collapsible: Model usage & spend */}
      <ActivityAccordion
        icon={Cpu}
        iconColor={ink.accentPrimary}
        iconBg={ink.bgTileInset}
        title="Model usage & spend"
        summary={
          totalCalls > 0
            ? `${totalCalls.toLocaleString()} calls · last 30 days`
            : 'No model calls recorded yet'
        }
        badge={totalCalls > 0 ? `$${totalCost.toFixed(4)}` : '—'}
        badgeColor={totalCalls > 0 ? ink.textPrimary : ink.textTertiary}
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
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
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
      </ActivityAccordion>

      {/* Collapsible: Recent model checks */}
      <ActivityAccordion
        icon={History}
        iconColor={ink.textSecondary}
        iconBg={ink.bgTileInset}
        title="Recent model checks"
        summary={
          linkedCalls.length > 0
            ? `${linkedCalls.length} linked ${linkedCalls.length === 1 ? 'decision' : 'decisions'}`
            : 'No decisions linked to latest calls'
        }
        badge={String(linkedCalls.length)}
        badgeColor={linkedCalls.length > 0 ? ink.textPrimary : ink.textTertiary}
      >
        {linkedCalls.length === 0 ? (
          <Text style={[styles.caption, { color: ink.textSecondary }]}>
            No decisions linked to the latest calls.
          </Text>
        ) : (
          <View style={styles.list}>
            {linkedCalls.map((c, i) => (
              <Pressable
                key={`${c.id}-${i}`}
                accessibilityRole="button"
                onPress={() => router.push(`/decision/${c.id}`)}
                style={({ pressed }) => [
                  styles.listRow,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
                  { opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <CompanyLogo size={34} symbol={c.symbol ?? ''} />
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
              </Pressable>
            ))}
          </View>
        )}
        {unlinkedCount > 0 && (
          <Text style={[styles.footnote, { color: ink.textTertiary }]}>
            {unlinkedCount} of the latest {data.calls.length} calls have no linked decision.
          </Text>
        )}
      </ActivityAccordion>
    </View>
  );
}

function ActivityAccordion({
  icon: Icon,
  iconColor,
  iconBg,
  title,
  summary,
  badge,
  badgeColor,
  children,
}: {
  icon: ComponentType<{ size?: number; color?: string }>;
  iconColor: string;
  iconBg: string;
  title: string;
  summary: string;
  badge?: string;
  badgeColor?: string;
  children: ReactNode;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const [open, setOpen] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;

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

  return (
    <View style={[styles.accordion, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}. ${summary}`}
        onPress={() => setOpen((v) => !v)}
        style={({ pressed }) => [
          styles.accordionHeader,
          { backgroundColor: pressed ? ink.bgTileInset : 'transparent' },
        ]}
      >
        <View style={[styles.iconBadge, { backgroundColor: iconBg }]}>
          <Icon size={16} color={iconColor} />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.bodyStrong, { color: ink.textPrimary }]}>{title}</Text>
          <Text numberOfLines={1} style={[styles.caption, { color: ink.textSecondary }]}>
            {summary}
          </Text>
        </View>
        {badge ? (
          <Text style={[styles.badgeValue, { color: badgeColor ?? ink.textPrimary }]}>{badge}</Text>
        ) : null}
        <Animated.View style={{ transform: [{ rotate }] }}>
          <ChevronDown size={18} color={ink.textTertiary} />
        </Animated.View>
      </Pressable>
      {open ? (
        <Animated.View
          style={[
            styles.accordionBody,
            {
              borderTopColor: ink.hairline,
              opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
            },
          ]}
        >
          {children}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 12 },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 16,
  },
  loadingCard: {
    paddingVertical: 20,
  },
  retryCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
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
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    fontFamily: 'Figtree',
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 21,
  },
  heroCount: {
    fontFamily: 'Figtree',
    fontSize: 22,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  stageList: { gap: 14 },
  stageItem: { gap: 6 },
  stageTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stageDot: { width: 8, height: 8, borderRadius: 4 },
  track: { height: 6, borderRadius: 999, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 999 },
  footerRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  inlineAction: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  inlineActionText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontWeight: '600',
  },
  accordion: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  accordionHeader: {
    minHeight: 62,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  accordionBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 12,
  },
  accordionLink: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  list: { gap: 0 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    minHeight: 56,
  },
  exitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
  },
  modelRow: {
    gap: 3,
    paddingVertical: 10,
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
  badgeValue: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  metaValue: {
    fontFamily: 'Figtree',
    fontSize: 14,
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
