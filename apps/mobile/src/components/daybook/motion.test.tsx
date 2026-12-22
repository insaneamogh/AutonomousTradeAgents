/** Rolling figures, unknown pipeline counts, order states, ledger default. */
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { AccessibilityInfo, Text } from 'react-native';
import { withTiming } from 'react-native-reanimated';

import type * as ButtonModule from '../../../../../packages/ui/src/Button';
import type * as EmptyStateModule from '../../../../../packages/ui/src/EmptyState';
import type * as ErrorStateModule from '../../../../../packages/ui/src/ErrorState';
import type * as UtilsModule from '../../../../../packages/ui/src/utils';
import LedgerScreen from '../../../app/(tabs)/approvals';
import { approvePhase, closePhase, orderLabel } from '@/lib/orderState';
import { pipelineStages } from './AgentPipeline';
import { RollingNumber } from './RollingNumber';

jest.mock('@app/ui', () => ({
  ...jest.requireActual<typeof ButtonModule>('../../../../../packages/ui/src/Button'),
  ...jest.requireActual<typeof EmptyStateModule>('../../../../../packages/ui/src/EmptyState'),
  ...jest.requireActual<typeof ErrorStateModule>('../../../../../packages/ui/src/ErrorState'),
  ...jest.requireActual<typeof UtilsModule>('../../../../../packages/ui/src/utils'),
  Skeleton: () => null,
  formatRelative: () => 'now',
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
jest.mock('@/components/CircuitBreakerBanner', () => ({ CircuitBreakerBanner: () => null }));
jest.mock('@/components/SymbolTypeahead', () => ({ SymbolTypeahead: () => null }));
jest.mock('@/components/daybook/CompanyLogo', () => ({ CompanyLogo: () => null }));
jest.mock('@/components/daybook/Paper', () => ({ Paper: () => null }));
jest.mock('@/hooks/useActivity', () => ({
  useActivity: () => ({ data: [], refetch: jest.fn() }),
}));
jest.mock('@/hooks/useWatchlist', () => ({ useWatchlist: () => ({ data: [] }) }));
jest.mock('@/hooks/useCouncilRun', () => ({ useStartCouncilRun: () => ({}) }));
jest.mock('@/hooks/useDecisionTimeline', () => ({ useDecisionTimeline: () => ({}) }));
jest.mock('@/hooks/useApprovalWindow', () => ({ useApprovalWindow: () => ({}) }));
jest.mock('@/hooks/useDecisions', () => ({
  useDecisions: () => ({ data: { decisions: [], total: 0 }, refetch: jest.fn() }),
}));
jest.mock('@/hooks/useApprovals', () => ({
  usePendingApprovals: () => ({
    data: [
      {
        id: 'p1',
        symbol: 'NVDA',
        side: 'BUY',
        qty: 2,
        estimatedNotional: 400,
        rationale: 'momentum',
        convictionLevel: 3,
        proposedAt: '2026-12-22T15:00:00Z',
      },
    ],
    refetch: jest.fn(),
  }),
}));

const reduceMotion = (on: boolean) =>
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(on);
interface Props {
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void;
}
const props = (node: ReactTestInstance) => node.props as Props;
const label = (tree: ReactTestRenderer) =>
  props(tree.root.findAll((n) => props(n).accessibilityRole === 'text')[0]).accessibilityLabel;
const words = (tree: ReactTestRenderer) =>
  tree.root
    .findAllByType(Text)
    .map((t) => (t.props as { children: string }).children)
    .join('');
const height = (tree: ReactTestRenderer) =>
  act(() => {
    tree.root
      .findAll((n) => typeof props(n).onLayout === 'function' && typeof n.type === 'string')
      .forEach((n) => props(n).onLayout?.({ nativeEvent: { layout: { height: 20 } } }));
  });
/** Let the mocked reduce-motion answer arrive. */
const render = async (element: React.ReactElement) => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(element);
    await Promise.resolve();
  });
  return tree;
};

describe('RollingNumber', () => {
  beforeEach(() => jest.mocked(withTiming).mockClear());

  async function mounted() {
    const tree = await render(<RollingNumber text="$1,000" value={1000} />);
    height(tree);
    return tree;
  }
  const change = (tree: ReactTestRenderer) => {
    act(() => tree.update(<RollingNumber text="$1,090" value={1090} />));
    height(tree);
  };

  it('paints the figure as given, without counting up', async () => {
    reduceMotion(false);
    const tree = await mounted();
    expect(label(tree)).toBe('$1,000');
    expect(withTiming).not.toHaveBeenCalled();
    expect(words(tree)).toBe('$1,000');
  });

  it('rolls only the digits that changed and announces the final value', async () => {
    reduceMotion(false);
    const tree = await mounted();
    change(tree);
    expect(label(tree)).toBe('$1,090');
    expect(withTiming).toHaveBeenCalledTimes(1);
  });

  it('swaps in place under reduced motion', async () => {
    reduceMotion(true);
    const tree = await mounted();
    change(tree);
    expect(withTiming).not.toHaveBeenCalled();
    expect(label(tree)).toBe('$1,090');
    expect(words(tree)).toBe('$1,090');
  });
});

describe('pipeline counts', () => {
  it('leaves unrecorded stages unknown, never zero', () => {
    const counts = Object.fromEntries(
      pipelineStages(null, undefined).map((s) => [s.key, s.count]),
    );
    expect(counts).toEqual({
      scanned: null,
      fit: null,
      risk: null,
      veto: null,
      submitted: null,
      filled: null,
    });
  });

  it('shows a recorded zero as zero', () => {
    const stages = pipelineStages(undefined, { cleared: 4, blocked: 1, filled: 0 });
    expect(stages.find((s) => s.key === 'filled')?.count).toBe(0);
    expect(stages.find((s) => s.key === 'submitted')?.count).toBeNull();
  });
});

describe('order button states', () => {
  const result = { proposalId: 'p1', outcome: 'approved' as const, decidedAt: '' };

  it('claims Accepted only after a success response', () => {
    expect(approvePhase({ pending: false }).kind).toBe('idle');
    expect(approvePhase({ pending: true }).kind).toBe('checking');
    expect(approvePhase({ pending: false, failed: true }).kind).toBe('failed');
    expect(approvePhase({ pending: false, result: { ...result, executed: false } }).kind).toBe(
      'failed',
    );
    expect(approvePhase({ pending: false, result }).kind).toBe('failed');
    expect(approvePhase({ pending: false, result: { ...result, executed: true } }).kind).toBe(
      'accepted',
    );
  });

  it('names the rule that blocked an order', () => {
    const phase = approvePhase({
      pending: false,
      result: { ...result, riskBlocked: true, riskVetoRule: 'max_premium_pct' },
    });
    expect(phase.kind).toBe('blocked');
    expect(orderLabel('approve', phase, 'Approve')).toMatch(/^Blocked · .*premium/i);
  });

  it('waits for the broker before calling a close Accepted', () => {
    const response = { decisionId: 'd', symbol: null, closed: true, error: null, detail: null };
    expect(closePhase({ action: 'close', pending: false, response }).kind).toBe('submitted');
    expect(closePhase({ action: 'cancel', pending: false, response }).kind).toBe('accepted');
    expect(
      closePhase({ action: 'close', pending: false, failed: true, errorCode: 'risk_vetoed' }).kind,
    ).toBe('blocked');
  });
});

describe('ledger', () => {
  it('opens on All, so a pending proposal is in view with nothing filled', async () => {
    reduceMotion(true);
    const tree = await render(<LedgerScreen />);
    const selected = tree.root.findAll(
      (n) => props(n).accessibilityState?.selected === true && !!props(n).accessibilityLabel,
    )[0];
    expect(props(selected).accessibilityLabel).toBe('Filter: All');
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Open NVDA pick detail' }).length,
    ).toBeGreaterThan(0);
  });
});
