import { decisionText } from '@/lib/decisionText';
import { ArrowUpRight, CircleCheck, Clock3, Layers3, ListChecks } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ActivityEntryDto } from '@app/shared-types';
import { formatRelative } from '@app/ui';

import { useActivity } from '@/hooks/useActivity';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useAutonomy } from '@/hooks/useAutonomy';
import { useHealthFull } from '@/hooks/useHealthFull';
import { useOpenPositions } from '@/hooks/usePositions';

import { CompanyLogo } from './CompanyLogo';
import { Paper } from './Paper';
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
  wide?: boolean;
  onPortfolio: () => void;
  onApprovals: () => void;
  onAgents: () => void;
  onLedger: () => void;
  onDecision: (id: string) => void;
  onStatus: () => void;
};

export function JournalOverview({
  wide = false, onPortfolio, onApprovals, onAgents, onLedger, onDecision, onStatus,
}: JournalOverviewProps) {
  const ink = useInk();
  const approvals = usePendingApprovals();
  const positions = useOpenPositions();
  const autonomy = useAutonomy();
  const health = useHealthFull();
  const activity = useActivity(6);

  const held = positions.isError ? undefined : positions.data?.filter((position) => position.status === 'open');
  const pending = approvals.isError ? undefined : approvals.data;
  const agent = autonomy.isError ? undefined : autonomy.data;
  const status = health.isError ? undefined : health.data;
  const components = status && [
    ['Council', status.council],
    ['Approvals', status.approvals],
    ['Broker', status.broker],
    ['Reconciler', status.reconciler],
    ['LLM cost', status.llmCost],
  ] as const;
  const issues = components?.filter(([, component]) => component.status === 'danger' || component.status === 'warning');
  const healthy = components?.filter(([, component]) => component.status === 'ok').length;
  const nextSweep = agent?.nextSweepAt ? new Date(agent.nextSweepAt) : null;
  const sweepText = nextSweep && Number.isFinite(nextSweep.getTime())
    ? new Intl.DateTimeFormat(undefined, {
        weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      }).format(nextSweep)
    : autonomy.isLoading ? 'Loading schedule…' : agent ? 'No sweep scheduled' : 'Schedule unavailable';

  return (
    <View className="gap-3">
      <Text accessibilityRole="header" className="font-serif text-[25px] text-text-primary dark:text-text-primary-dark">
        Desk overview
      </Text>
      <View style={wide ? styles.wide : styles.column}>
        <View style={styles.column}>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityLabel="View pending approvals" onPress={onApprovals}
              className="min-h-[122px] flex-1 gap-1 overflow-hidden rounded-[22px] border border-hairline bg-bg-tile p-4 dark:border-hairline-dark dark:bg-bg-tile-dark">
              {pending?.length ? <Paper tone="lilac" /> : null}
              <View className="flex-row items-center justify-between gap-1">
                <ListChecks size={19} color={ink.accentPrimary} />
                <ArrowUpRight size={15} color={ink.accentPrimary} />
              </View>
              <Text className="text-[13px] font-semibold text-text-primary dark:text-text-primary-dark">Pending approvals</Text>
              <Text className="font-mono text-[30px] font-semibold leading-[35px] text-text-primary dark:text-text-primary-dark">{pending?.length ?? '—'}</Text>
              <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark" numberOfLines={2}>
                {approvals.isLoading ? 'Loading approvals…' : !pending ? 'Approvals unavailable' : pending.length
                  ? pending.slice(0, 2).map((pick) => `${pick.symbol} ${pick.side.toLowerCase()}`).join(' · ')
                  : 'No proposals waiting'}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="View open positions" onPress={onPortfolio}
              className="min-h-[122px] flex-1 gap-1 rounded-[22px] border border-hairline bg-bg-tile p-4 dark:border-hairline-dark dark:bg-bg-tile-dark">
              <View className="flex-row items-center justify-between gap-1">
                <Layers3 size={19} color={ink.accentPrimary} />
                <ArrowUpRight size={15} color={ink.accentPrimary} />
              </View>
              <Text className="text-[13px] font-semibold text-text-primary dark:text-text-primary-dark">Open positions</Text>
              <Text className="font-mono text-[30px] font-semibold leading-[35px] text-text-primary dark:text-text-primary-dark">{held?.length ?? '—'}</Text>
              <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark" numberOfLines={2}>
                {positions.isLoading ? 'Loading holdings…' : !held ? 'Holdings unavailable' : held.length
                  ? held.slice(0, 3).map((position) => position.symbol).join(' · ')
                  : 'No filled positions'}
              </Text>
            </Pressable>
          </View>
          <View className="rounded-[22px] border border-hairline bg-bg-tile px-4 dark:border-hairline-dark dark:bg-bg-tile-dark">
            <Pressable accessibilityRole="button" accessibilityLabel="View agent autonomy and sweep schedule" onPress={onAgents}
              className="min-h-[70px] flex-row items-center gap-3 py-3">
              <Clock3 size={19} color={ink.accentPrimary} />
              <View className="flex-1 gap-0.5">
                <Text className="text-[14px] font-semibold text-text-primary dark:text-text-primary-dark">
                  {agent ? `Autonomy · ${stateLabel[agent.state]}` : 'Autonomy'}
                </Text>
                <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark" numberOfLines={2}>
                  {agent?.headline ?? (autonomy.isLoading ? 'Loading autonomy…' : 'Autonomy unavailable')}
                </Text>
                <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark">
                  {nextSweep ? `Next sweep · ${sweepText}` : sweepText}
                </Text>
              </View>
              <ArrowUpRight size={15} color={ink.accentPrimary} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="View system checks" onPress={onStatus}
              className="min-h-[61px] flex-row items-center gap-3 border-t border-hairline py-3 dark:border-hairline-dark">
              <CircleCheck size={19} color={issues?.length ? ink.warning : ink.accentPrimary} />
              <View className="flex-1 gap-0.5">
                <Text className="text-[14px] font-semibold text-text-primary dark:text-text-primary-dark">System checks</Text>
                <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark" numberOfLines={2}>
                  {components && healthy != null
                    ? `${healthy} of ${components.length} healthy${issues?.length ? ` · Check ${issues.map(([name]) => name).join(', ')}` : ''}`
                    : health.isLoading ? 'Loading checks…' : 'Checks unavailable'}
                </Text>
              </View>
              <ArrowUpRight size={15} color={ink.accentPrimary} />
            </Pressable>
          </View>
        </View>
        <View className="gap-1 rounded-[22px] border border-hairline bg-bg-tile px-4 py-2 dark:border-hairline-dark dark:bg-bg-tile-dark" style={wide ? styles.activity : undefined}>
          <Pressable accessibilityRole="button" accessibilityLabel="View all agent activity in the ledger" onPress={onLedger}
            className="min-h-[44px] flex-row items-center justify-between gap-2">
            <Text accessibilityRole="header" className="font-serif text-[21px] text-text-primary dark:text-text-primary-dark">Recent agent activity</Text>
            <Text className="text-[13px] font-semibold text-cta dark:text-cta-dark">Ledger ↗</Text>
          </Pressable>
          {activity.isLoading || activity.isError || !activity.data?.length ? (
            <Text className="pb-3 text-[13px] text-text-secondary dark:text-text-secondary-dark">
              {activity.isLoading ? 'Loading activity…' : activity.isError ? 'Activity unavailable' : 'No recent agent activity'}
            </Text>
          ) : activity.data.slice(0, 4).map((entry) => (
            <Pressable key={entry.id} accessibilityRole="button"
              onPress={() => entry.id.startsWith('act-') ? onDecision(entry.id.slice(4)) : onLedger()}
              className="min-h-[53px] flex-row items-center gap-2 border-t border-hairline py-2 dark:border-hairline-dark">
              <CompanyLogo symbol={entry.symbol} size={31} />
              <View className="flex-1 gap-0.5">
                <Text className="text-[13px] font-semibold text-text-primary dark:text-text-primary-dark">
                  {entry.symbol} · {activityLabel[entry.kind]}
                </Text>
                <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark" numberOfLines={1}>
                  {decisionText(entry.headline).replace(/\s*—\s*/g, ' · ')}
                </Text>
              </View>
              <Text className="text-[11px] text-text-secondary dark:text-text-secondary-dark">
                {formatRelative(entry.timestamp)}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1, gap: 12, minWidth: 0 },
  row: { flexDirection: 'row', gap: 12 },
  wide: { flexDirection: 'row', gap: 16 },
  activity: { flex: 1, minWidth: 0 },
});
