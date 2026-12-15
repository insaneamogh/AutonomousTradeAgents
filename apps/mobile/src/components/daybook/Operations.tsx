import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { type, useInk, useReveal } from './style';

interface Report {
  mode: string;
  live: boolean;
  locked: boolean;
  automatic: boolean;
  halted: number;
  automatic_today: number;
  budget: number;
  spent: number;
  asOf: string;
  lastScan: string | null;
  lastRun: string | null;
  clock: string | null;
  heartbeats: Record<string, string>;
  strategies: Record<string, boolean>;
  sweep: { watchlist_size: number; cleared_math: number } | null;
  account?: { captured: string; unrealized: number | null; drawdown: number | null };
  paper: {
    strategy: string | null;
    mode: string;
    realized: number | null;
    filled: number;
    orders: number;
    slippage_bps: number | null;
  }[];
  funnel: Record<string, number>;
  vetoes: { rule: string; total: number }[];
  accounts: {
    broker: string;
    is_paper: boolean;
    owners: number;
    connections: number;
    expired: number;
  }[];
  shared_accounts: number;
  unknown_accounts: number;
  signed_in: number;
}
const path = '/api/v1/admin/operations';
const label = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const usd = (x: number | null) =>
  x == null ? '—' : Number(x).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const fmt = (x: number | null, suffix: string) => (x == null ? '—' : Number(x).toFixed(2) + suffix);

export function Operations() {
  const [open, setOpen] = useState(false);
  const ink = useInk();
  return (
    <View style={{ gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={[type.button, { backgroundColor: ink.bgTileInset }]}
      >
        <Text style={[type.body, { color: ink.textPrimary }]}>
          {open ? 'Close operations' : 'Open operations'}
        </Text>
      </Pressable>
      {open && <Snapshot />}
    </View>
  );
}

function Snapshot() {
  const ink = useInk();
  const id = useAuthStore((s) => s.user?.userId);
  const opacity = useReveal('operations', 220);
  const q = useQuery({
    queryKey: ['admin', 'operations', id],
    queryFn: () => request<Report>(path),
    enabled: !!id,
    retry: false,
    refetchInterval: 60000,
    gcTime: 0,
  });
  const [confirm, setConfirm] = useState<string>();
  const change = useMutation({
    mutationFn: ({ key, paused }: { key: string; paused: boolean }) =>
      request(path + '/buys/' + encodeURIComponent(key) + '?paused=' + paused, { method: 'PUT' }),
    onSuccess: async () => {
      setConfirm(undefined);
      await q.refetch();
    },
  });
  const d = q.data;
  const line = (s: string) => (
    <Text style={[type.label, { color: ink.textSecondary, fontVariant: ['tabular-nums'] }]}>
      {s}
    </Text>
  );
  const button = (s: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      disabled={change.isPending || q.isFetching}
      onPress={onPress}
      style={[type.button, { backgroundColor: ink.bgTile }]}
    >
      <Text style={[type.label, { color: ink.textPrimary }]}>{s}</Text>
    </Pressable>
  );
  if (q.isError)
    return (
      <View>
        {line('Operations unavailable. Verify admin access and Postgres.')}
        {button('Retry', () => void q.refetch())}
      </View>
    );
  if (!d) return line('Reading operations…');
  const ago = (s?: string | null) =>
    s
      ? Math.max(0, Math.floor((Date.parse(d.asOf) - Date.parse(s)) / 1000)) + 's ago'
      : 'No observation';
  const panel = (title: string, body: React.ReactNode) => (
    <View style={{ backgroundColor: ink.bgTileInset, borderRadius: 18, padding: 16, gap: 9 }}>
      <Text style={[type.title, { color: ink.textPrimary }]}>{title}</Text>
      {body}
    </View>
  );
  return (
    <Animated.View style={{ opacity, gap: 12 }}>
      {panel(
        'Runtime',
        <>
          {line(
            'Postgres connected · ' + label(d.mode) + ' · ' + new Date(d.asOf).toLocaleTimeString(),
          )}
          {line('This worker · latest completed tasks')}
          {['Reconciler', 'Order sync', 'Position manager'].map((k) => (
            <View key={k}>{line(k + ' · ' + ago(d.heartbeats[k]))}</View>
          ))}
          {line('Your scan · ' + ago(d.lastScan) + ' · ' + (d.clock ?? 'Clock unknown'))}
          {line('Your council · ' + ago(d.lastRun))}
          {button(q.isFetching ? 'Refreshing…' : 'Refresh', () => void q.refetch())}
        </>,
      )}
      {panel(
        'Safety',
        <>
          {line(
            (d.live ? 'Live enabled' : d.locked ? 'Paper locked' : 'Paper') +
              ' · ' +
              d.halted +
              ' halted accounts',
          )}
          {line(
            'Automatic approvals ' +
              (d.automatic ? 'enabled' : 'off') +
              ' · ' +
              d.automatic_today +
              ' today UTC',
          )}
          {line('All accounts · New Alpaca equity buys only. Open orders and exits stay active.')}
          {Object.entries(d.strategies).map(([key, paused]) => {
            const action = (paused ? 'Resume ' : 'Pause ') + label(key);
            const pending = confirm === action;
            return (
              <View key={key} style={{ gap: 5 }}>
                {button((pending ? 'Confirm · ' : '') + action, () =>
                  pending ? change.mutate({ key, paused: !paused }) : setConfirm(action),
                )}
                {pending && button('Cancel', () => setConfirm(undefined))}
              </View>
            );
          })}
          {change.isError && line('Update failed. Refresh to verify the saved state.')}
        </>,
      )}
      {panel(
        'Paper results',
        <>
          {line('Your Alpaca snapshot · ' + ago(d.account?.captured))}
          {line(
            'Unrealized ' +
              usd(d.account?.unrealized ?? null) +
              ' · 180-day peak drawdown ' +
              fmt(d.account?.drawdown ?? null, '%'),
          )}
          {line('All accounts · 180-day Alpaca equity buys · USD · Ghost P&L excluded')}
          {!d.paper.length && line('No verified paper entries.')}
          {d.paper.map((r) => (
            <View key={r.mode + String(r.strategy)} style={{ gap: 3 }}>
              {line(label(r.strategy ?? 'Unclassified') + ' · ' + label(r.mode))}
              <Text style={[type.number, { color: ink.textPrimary }]}>
                {usd(r.realized)} realized
              </Text>
              {line(
                r.filled + '/' + r.orders + ' filled · ' + fmt((100 * r.filled) / r.orders, '%'),
              )}
              {line('Mean cost vs limit · ' + fmt(r.slippage_bps, ' bps'))}
            </View>
          ))}
        </>,
      )}
      {panel(
        'Decisions today',
        <>
          {d.sweep &&
            line(
              'Your last sweep · ' +
                d.sweep.cleared_math +
                ' of ' +
                d.sweep.watchlist_size +
                ' passed screening',
            )}
          {line('All accounts · UTC · Model reviews optional')}
          {Object.entries(d.funnel).map(([k, v]) => (
            <View key={k}>{line(label(k) + ' · ' + v)}</View>
          ))}
          {d.vetoes.map((v) => (
            <View key={v.rule}>{line(label(v.rule) + ' · ' + v.total + ' blocked')}</View>
          ))}
        </>,
      )}
      {panel(
        'Cost & access',
        <>
          {line('Recorded calls today UTC · ' + usd(d.spent) + ' · Daily cap ' + usd(d.budget))}
          {line(
            d.signed_in +
              ' signed in · ' +
              d.shared_accounts +
              ' duplicate account numbers · ' +
              d.unknown_accounts +
              ' unverified',
          )}
          {d.accounts.map((a) => (
            <View key={a.broker + String(a.is_paper)}>
              {line(
                label(a.broker) +
                  (a.is_paper ? ' paper' : ' live') +
                  ' · ' +
                  a.connections +
                  ' links · ' +
                  a.owners +
                  ' owners · ' +
                  a.expired +
                  ' expired',
              )}
            </View>
          ))}
        </>,
      )}
    </Animated.View>
  );
}
