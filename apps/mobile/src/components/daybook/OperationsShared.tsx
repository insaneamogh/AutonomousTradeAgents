import { StyleSheet, Text, View } from 'react-native';
import { type, useInk } from './style';
import { PressScale } from '@app/ui/press';

export interface Task {
  key: string;
  label: string;
  at: string | null;
  lagSeconds: number | null;
  source: string;
}
export interface Report {
  asOf: string;
  councilMode: string;
  errors: Record<string, string>;
  runtime: {
    tasks: Task[];
    postgres: { status: string };
    redis: { status: string };
    brokerTokens: {
      broker: string;
      isPaper: boolean;
      active: number;
      expired: number;
      inactive: number;
    }[];
    marketOpenSource: string | null;
  } | null;
  safety: {
    trading: { mode: 'paper' | 'live' | null; source: string | null; locked: boolean | null };
    breaker: {
      halted: boolean;
      reason: string | null;
      haltedAt: string | null;
      drawdownPct: number | null;
      thresholdPct: number | null;
      haltedAccounts: number;
      lastReset: { by: string | null; at: string; note: string | null } | null;
    };
    buyPauses: Record<string, boolean>;
    autoApprove: {
      enabled: boolean;
      todayTotal: number;
      todayBusiestUser: number;
      /** null: no limit on the number of trades. */
      maxPerUserPerDay: number | null;
    };
  } | null;
  paper: {
    rows: {
      strategy: string | null;
      mode: string;
      realized: number | null;
      filled: number;
      orders: number;
      slippage_bps: number | null;
    }[];
    account: {
      capturedAt: string;
      unrealized: number | null;
      maxDrawdownPct: number | null;
    } | null;
  } | null;
  funnel: {
    steps: { key: string; label: string; count: number | null }[];
    evaluated: number;
    modelReviews: number;
    vetoes: { kind: 'risk' | 'event'; rule: string; total: number }[];
  } | null;
  spend: {
    spentUsd: number;
    limitUsd: number;
    calls: number;
    callLimit: number | null;
    fallbackCalls: number | null;
    degradedDecisions: number;
    signedInUsers: number;
    sharedAccounts: number;
    unverifiedAccounts: number;
  } | null;
}

export const label = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
export const usd = (x: unknown) =>
  num(x) ? x.toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : 'unavailable';
export const fixed = (x: unknown, suffix = '') =>
  num(x) ? Number(x).toFixed(2) + suffix : 'unavailable';
export const count = (x: unknown) => (num(x) ? String(x) : 'unavailable');
export function lag(seconds: number | null): string {
  if (seconds == null) return 'unavailable';
  if (seconds < 90) return Math.round(seconds) + 's ago';
  if (seconds < 5400) return Math.round(seconds / 60) + 'm ago';
  return Math.round(seconds / 3600) + 'h ago';
}

export function StyledText({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  const ink = useInk();
  return (
    <Text
      style={[
        type.label,
        { color: strong ? ink.textPrimary : ink.textSecondary, fontVariant: ['tabular-nums'] },
      ]}
    >
      {children}
    </Text>
  );
}

export function Panel({
  title,
  data,
  children,
}: {
  title: string;
  data: unknown;
  children: React.ReactNode;
}) {
  const ink = useInk();
  return (
    <View accessibilityLabel={title} style={[styles.panel, { backgroundColor: ink.bgTileInset }]}>
      <Text accessibilityRole="header" style={[type.title, { color: ink.textPrimary }]}>
        {title}
      </Text>
      {data ? children : <StyledText>Unavailable. This panel could not be read.</StyledText>}
    </View>
  );
}

export function Action({
  text,
  onPress,
  disabled,
  tone,
}: {
  text: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'danger';
}) {
  const ink = useInk();
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        type.button,
        disabled ? styles.actionDisabled : styles.actionEnabled,
        { backgroundColor: ink.bgTile },
      ]}
    >
      <Text style={[type.label, { color: tone === 'danger' ? ink.loss : ink.textPrimary }]}>
        {text}
      </Text>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: 18, padding: 16, gap: 9 },
  actionDisabled: { opacity: 0.5 },
  actionEnabled: { opacity: 1 },
});
