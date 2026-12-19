import { ArrowUpRight, ChevronRight } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import type { ActivityEntryDto } from '@app/shared-types';
import { formatRelative } from '@app/ui';

import { useActivity } from '@/hooks/useActivity';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useAutonomy } from '@/hooks/useAutonomy';
import { useOpenPositions } from '@/hooks/usePositions';
import { decisionText } from '@/lib/decisionText';

import { CompanyLogo } from './CompanyLogo';
import { PressScale } from './MotionPrimitives';
import { useInk } from './style';

const stateLabel = { running: 'Running', idle: 'Idle', blocked: 'Blocked' } as const;

const activityLabel: Record<ActivityEntryDto['kind'], string> = {
  proposal: 'Proposed',
  approved: 'Approved',
  declined: 'Declined',
  filled: 'Filled',
  vetoed: 'Blocked',
  hold: 'Held',
};

type JournalOverviewProps = {
  onPortfolio: () => void;
  onApprovals: () => void;
  onAgents: () => void;
};

/**
 * Compact, unboxed, hairline-divided 3-metric Desk strip.
 * Calm editorial rhythm with Fabric-safe spring pressables.
 */
export function JournalOverview({ onPortfolio, onApprovals, onAgents }: JournalOverviewProps) {
  const ink = useInk();
  const approvals = usePendingApprovals();
  const positions = useOpenPositions();
  const autonomy = useAutonomy();

  const held = positions.isError
    ? undefined
    : positions.data?.filter((position) => position.status === 'open');
  const pending = approvals.isError ? undefined : approvals.data;
  const agent = autonomy.isError ? undefined : autonomy.data;

  const nextSweep = agent?.nextSweepAt ? new Date(agent.nextSweepAt) : null;
  const sweepShort =
    nextSweep && Number.isFinite(nextSweep.getTime())
      ? new Intl.DateTimeFormat(undefined, {
          weekday: 'short',
          hour: 'numeric',
          minute: '2-digit',
        }).format(nextSweep)
      : autonomy.isLoading
        ? 'Loading…'
        : agent
          ? 'No sweep'
          : 'Unavailable';

  const autonomyColor =
    agent?.state === 'running'
      ? ink.mint
      : agent?.state === 'blocked'
        ? ink.rose
        : ink.textTertiary;

  return (
    <View
      accessibilityRole="summary"
      style={[
        styles.strip,
        {
          borderTopColor: ink.hairline,
          borderBottomColor: ink.hairline,
        },
      ]}
    >
      <PressScale
        accessibilityRole="button"
        accessibilityLabel={`View pending approvals, ${pending?.length ?? 'unavailable'}`}
        onPress={onApprovals}
        haptic="light"
        containerStyle={styles.cellFlex}
        style={styles.cell}
      >
        <View style={styles.labelRow}>
          <Text style={[styles.eyebrow, { color: ink.textTertiary }]}>PENDING</Text>
          <ArrowUpRight size={13} color={ink.textTertiary} />
        </View>
        <Text
          style={[
            styles.metric,
            { color: pending?.length ? ink.accentPrimary : ink.textPrimary },
          ]}
        >
          {pending?.length ?? '—'}
        </Text>
        <Text style={[styles.hint, { color: ink.textSecondary }]} numberOfLines={1}>
          {approvals.isLoading
            ? 'Loading…'
            : !pending
              ? 'Unavailable'
              : pending.length
                ? pending
                    .slice(0, 2)
                    .map((pick) => pick.symbol)
                    .join(' · ')
                : '0 waiting'}
        </Text>
      </PressScale>

      <View style={[styles.divider, { backgroundColor: ink.hairline }]} />

      <PressScale
        accessibilityRole="button"
        accessibilityLabel={`View open positions, ${held?.length ?? 'unavailable'}`}
        onPress={onPortfolio}
        haptic="light"
        containerStyle={styles.cellFlex}
        style={styles.cell}
      >
        <View style={styles.labelRow}>
          <Text style={[styles.eyebrow, { color: ink.textTertiary }]}>OPEN</Text>
          <ArrowUpRight size={13} color={ink.textTertiary} />
        </View>
        <Text style={[styles.metric, { color: ink.textPrimary }]}>{held?.length ?? '—'}</Text>
        <Text style={[styles.hint, { color: ink.textSecondary }]} numberOfLines={1}>
          {positions.isLoading
            ? 'Loading…'
            : !held
              ? 'Unavailable'
              : held.length
                ? held
                    .slice(0, 2)
                    .map((position) => position.symbol)
                    .join(' · ')
                : 'None open'}
        </Text>
      </PressScale>

      <View style={[styles.divider, { backgroundColor: ink.hairline }]} />

      <PressScale
        accessibilityRole="button"
        accessibilityLabel={`View agent autonomy and sweep schedule, ${agent ? stateLabel[agent.state] : 'unavailable'}`}
        onPress={onAgents}
        haptic="light"
        containerStyle={styles.cellFlex}
        style={styles.cell}
      >
        <View style={styles.labelRow}>
          <Text style={[styles.eyebrow, { color: ink.textTertiary }]}>AUTONOMY</Text>
          <ArrowUpRight size={13} color={ink.textTertiary} />
        </View>
        <View style={styles.statusRow}>
          <View style={[styles.statusDot, { backgroundColor: autonomyColor }]} />
          <Text
            style={[
              styles.stateText,
              {
                color:
                  agent?.state === 'blocked'
                    ? ink.rose
                    : agent?.state === 'running'
                      ? ink.mint
                      : ink.textPrimary,
              },
            ]}
            numberOfLines={1}
          >
            {agent ? stateLabel[agent.state] : '—'}
          </Text>
        </View>
        <Text style={[styles.hint, { color: ink.textSecondary }]} numberOfLines={1}>
          {sweepShort}
        </Text>
      </PressScale>
    </View>
  );
}

/**
 * Unboxed hairline-divided list of recent agent activity.
 * Passes valid decision IDs to `/decision/[id]` or falls back to the ledger.
 */
export function RecentActivity({
  onLedger,
  onDecision,
}: {
  onLedger: () => void;
  onDecision: (id: string) => void;
}) {
  const ink = useInk();
  const activity = useActivity(6);

  return (
    <View style={styles.activityWrap}>
      {activity.isLoading || activity.isError || !activity.data?.length ? (
        <Text style={[styles.emptyText, { color: ink.textSecondary }]}>
          {activity.isLoading
            ? 'Loading activity…'
            : activity.isError
              ? 'Activity unavailable'
              : 'No recent agent activity'}
        </Text>
      ) : (
        activity.data.slice(0, 5).map((entry, idx) => {
          const kindColor =
            entry.kind === 'filled' || entry.kind === 'approved'
              ? ink.mint
              : entry.kind === 'vetoed' || entry.kind === 'declined'
                ? ink.rose
                : ink.textSecondary;

          return (
            <PressScale
              key={entry.id}
              accessibilityRole="button"
              accessibilityLabel={`${entry.symbol} ${activityLabel[entry.kind]}, ${decisionText(entry.headline)}`}
              haptic="light"
              scaleTo={0.985}
              onPress={() =>
                entry.id.startsWith('act-') ? onDecision(entry.id.slice(4)) : onLedger()
              }
              style={[
                styles.activityRow,
                idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
              ]}
            >
              <CompanyLogo symbol={entry.symbol} size={34} />
              <View style={styles.activityBody}>
                <View style={styles.activityTitleRow}>
                  <Text style={[styles.activitySymbol, { color: ink.textPrimary }]}>
                    {entry.symbol}
                  </Text>
                  <Text style={[styles.activityKind, { color: kindColor }]}>
                    {activityLabel[entry.kind]}
                  </Text>
                </View>
                <Text
                  style={[styles.activityHeadline, { color: ink.textSecondary }]}
                  numberOfLines={1}
                >
                  {decisionText(entry.headline).replace(/\s*—\s*/g, ' · ')}
                </Text>
              </View>
              <View style={styles.activityRight}>
                <Text style={[styles.activityTime, { color: ink.textTertiary }]}>
                  {formatRelative(entry.timestamp)}
                </Text>
                <ChevronRight size={15} color={ink.textTertiary} />
              </View>
            </PressScale>
          );
        })
      )}
      <PressScale
        accessibilityRole="button"
        accessibilityLabel="View all agent activity in the ledger"
        onPress={onLedger}
        haptic="light"
        containerStyle={styles.ledgerLinkWrap}
        style={styles.ledgerLink}
      >
        <Text style={[styles.ledgerLinkText, { color: ink.accentText }]}>Open full ledger</Text>
        <ArrowUpRight size={15} color={ink.accentText} />
      </PressScale>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
  },
  cellFlex: {
    flex: 1,
    minWidth: 0,
  },
  cell: {
    minHeight: 58,
    paddingHorizontal: 10,
    justifyContent: 'center',
    gap: 3,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: 4,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  eyebrow: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  metric: {
    fontFamily: 'Figtree',
    fontSize: 26,
    lineHeight: 30,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.7,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 30,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  stateText: {
    fontFamily: 'Figtree',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  hint: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
  },
  activityWrap: { gap: 2 },
  emptyText: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
    paddingVertical: 8,
  },
  activityRow: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  activityBody: { flex: 1, minWidth: 0, gap: 2 },
  activityTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  activitySymbol: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  activityKind: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  activityHeadline: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  activityRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  activityTime: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  ledgerLinkWrap: {
    alignSelf: 'flex-start',
  },
  ledgerLink: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingTop: 4,
  },
  ledgerLinkText: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
});
