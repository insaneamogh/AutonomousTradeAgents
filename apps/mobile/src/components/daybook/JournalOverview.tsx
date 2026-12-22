import { ArrowUpRight, ChevronRight, Clock3, Layers3, ListChecks } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import type { ActivityEntryDto } from '@app/shared-types';
import { formatRelative } from '@app/ui';

import { useActivity } from '@/hooks/useActivity';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useAutonomy } from '@/hooks/useAutonomy';
import { useOpenPositions } from '@/hooks/usePositions';
import { plainHeadline } from '@/lib/autonomyCopy';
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
  const blocked = agent?.state === 'blocked';
  const nextSweep = agent?.nextSweepAt ? new Date(agent.nextSweepAt) : null;
  const sweepText =
    nextSweep && Number.isFinite(nextSweep.getTime())
      ? new Intl.DateTimeFormat(undefined, {
          weekday: 'short',
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short',
        }).format(nextSweep)
      : autonomy.isLoading
        ? 'Loading schedule…'
        : agent
          ? 'No sweep scheduled'
          : 'Schedule unavailable';

  return (
    <View className="gap-3">
      <Text
        accessibilityRole="header"
        className="font-serif text-[25px] text-text-primary dark:text-text-primary-dark"
      >
        Desk overview
      </Text>
      <View style={styles.row}>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel="View pending approvals"
          onPress={onApprovals}
          containerStyle={styles.flex}
          style={[
            styles.metricTile,
            { backgroundColor: ink.gainSubtle, borderColor: ink.mintSubtle },
          ]}
        >
          <View className="flex-row items-center justify-between gap-1">
            <ListChecks size={19} color={ink.accentPrimary} />
            <View style={[styles.pill, { backgroundColor: ink.mintSubtle }]}>
              <ArrowUpRight size={15} color={ink.accentPrimary} />
            </View>
          </View>
          <Text className="text-[13px] font-semibold text-text-primary dark:text-text-primary-dark">
            Pending approvals
          </Text>
          <Text className="font-mono text-[30px] font-semibold leading-[35px] text-gain dark:text-gain-dark">
            {pending?.length ?? '—'}
          </Text>
          <Text
            className="text-[12px] text-text-secondary dark:text-text-secondary-dark"
            numberOfLines={2}
          >
            {approvals.isLoading
              ? 'Loading approvals…'
              : !pending
                ? 'Approvals unavailable'
                : pending.length
                  ? pending
                      .slice(0, 2)
                      .map((pick) => `${pick.symbol} ${pick.side.toLowerCase()}`)
                      .join(' · ')
                  : 'No proposals waiting'}
          </Text>
        </PressScale>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel="View open positions"
          onPress={onPortfolio}
          containerStyle={styles.flex}
          style={[
            styles.metricTile,
            { backgroundColor: ink.gainSubtle, borderColor: ink.mintSubtle },
          ]}
        >
          <View className="flex-row items-center justify-between gap-1">
            <Layers3 size={19} color={ink.accentPrimary} />
            <View style={[styles.pill, { backgroundColor: ink.mintSubtle }]}>
              <ArrowUpRight size={15} color={ink.accentPrimary} />
            </View>
          </View>
          <Text className="text-[13px] font-semibold text-text-primary dark:text-text-primary-dark">
            Open positions
          </Text>
          <Text className="font-mono text-[30px] font-semibold leading-[35px] text-gain dark:text-gain-dark">
            {held?.length ?? '—'}
          </Text>
          <Text
            className="text-[12px] text-text-secondary dark:text-text-secondary-dark"
            numberOfLines={2}
          >
            {positions.isLoading
              ? 'Loading holdings…'
              : !held
                ? 'Holdings unavailable'
                : held.length
                  ? held
                      .slice(0, 3)
                      .map((position) => position.symbol)
                      .join(' · ')
                  : 'No filled positions'}
          </Text>
        </PressScale>
      </View>
      <View
        style={[
          styles.autonomyCard,
          blocked
            ? { backgroundColor: ink.roseSubtle, borderColor: ink.roseSubtle }
            : { backgroundColor: ink.gainSubtle, borderColor: ink.mintSubtle },
        ]}
      >
        <PressScale
          accessibilityRole="button"
          accessibilityLabel="View agent autonomy and sweep schedule"
          onPress={onAgents}
          style={styles.autonomy}
        >
          <Clock3 size={19} color={blocked ? ink.rose : ink.accentPrimary} />
          <View className="flex-1 gap-0.5">
            <Text className="text-[14px] font-semibold text-text-primary dark:text-text-primary-dark">
              {agent ? `Autonomy · ${stateLabel[agent.state]}` : 'Autonomy'}
            </Text>
            <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark">
              {agent
                ? plainHeadline(agent)
                : autonomy.isLoading
                  ? 'Loading autonomy…'
                  : 'Autonomy unavailable'}
            </Text>
            <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark">
              {nextSweep ? `Next look · ${sweepText}` : sweepText}
            </Text>
          </View>
          <View style={[styles.pill, { backgroundColor: blocked ? ink.bgTile : ink.mintSubtle }]}>
            <ArrowUpRight size={15} color={blocked ? ink.rose : ink.accentPrimary} />
          </View>
        </PressScale>
      </View>
    </View>
  );
}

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
              onPress={() =>
                entry.id.startsWith('act-') ? onDecision(entry.id.slice(4)) : onLedger()
              }
              style={[
                styles.activityRow,
                idx > 0 && {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: ink.hairline,
                },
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
  autonomyCard: { borderRadius: 22, borderWidth: 1, paddingHorizontal: 16 },
  row: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
  autonomy: {
    minHeight: 70,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  pill: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  metricTile: { minHeight: 124, flex: 1, padding: 14, gap: 4, borderRadius: 22, borderWidth: 1 },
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
