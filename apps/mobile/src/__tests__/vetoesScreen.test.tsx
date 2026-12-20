import { act, create } from 'react-test-renderer';

import type * as ButtonModule from '../../../../packages/ui/src/Button';
import type * as CardModule from '../../../../packages/ui/src/Card';
import type * as ToggleModule from '../../../../packages/ui/src/Toggle';
import type * as HapticPressableModule from '../../../../packages/ui/src/HapticPressable';
import type * as EmptyStateModule from '../../../../packages/ui/src/EmptyState';
import type * as ErrorStateModule from '../../../../packages/ui/src/ErrorState';
import type * as UtilsModule from '../../../../packages/ui/src/utils';
import VetoLedgerScreen from '../../app/vetoes';

// The @app/ui barrel pulls in reanimated + gesture-handler (native worklets),
// which this environment can't initialise. Load only the primitives used.
jest.mock('@app/ui', () => {
  return {
    ...jest.requireActual<typeof ButtonModule>('../../../../packages/ui/src/Button'),
    ...jest.requireActual<typeof CardModule>('../../../../packages/ui/src/Card'),
    ...jest.requireActual<typeof ToggleModule>('../../../../packages/ui/src/Toggle'),
    ...jest.requireActual<typeof HapticPressableModule>('../../../../packages/ui/src/HapticPressable'),
    ...jest.requireActual<typeof EmptyStateModule>('../../../../packages/ui/src/EmptyState'),
    ...jest.requireActual<typeof ErrorStateModule>('../../../../packages/ui/src/ErrorState'),
    ...jest.requireActual<typeof UtilsModule>('../../../../packages/ui/src/utils'),
    Skeleton: () => null,
  };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true }) }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
jest.mock('@/hooks/useInsights');
jest.mock('@/hooks/useFunnel');
jest.mock('@/hooks/useScanFunnel');

const { useVetoLedger, useGhostSummary } = jest.requireMock<{ useVetoLedger: jest.Mock; useGhostSummary: jest.Mock }>(
  '@/hooks/useInsights',
);
const { useFunnel } = jest.requireMock<{ useFunnel: jest.Mock }>('@/hooks/useFunnel');
const { useScanFunnel } = jest.requireMock<{ useScanFunnel: jest.Mock }>('@/hooks/useScanFunnel');

const ledger = (currency: string) => ({
  windowDays: 30,
  totalVetoes: 2,
  totalBlockedNotional: 120000,
  currency,
  totalTrims: 0,
  trims: [],
  rules: [{ rule: 'max_premium_pct', count: 2, blockedNotional: 120000, preventedLossUsd: 5000 }],
});

describe('VetoLedgerScreen', () => {
  beforeEach(() => {
    useGhostSummary.mockReturnValue({ data: undefined, isLoading: true });
    useFunnel.mockReturnValue({ data: undefined, isLoading: true });
    useScanFunnel.mockReturnValue({ data: undefined, isLoading: true });
  });

  it('opens real decision history even while the outcome is pending', () => {
    const { useVetoExemplar } = jest.requireMock<{ useVetoExemplar: jest.Mock }>('@/hooks/useInsights');
    useVetoExemplar.mockReturnValue({ isLoading: false });
    useVetoLedger.mockReturnValue({
      data: {
        ...ledger('USD'),
        rules: [{ rule: 'event_check_failed', count: 1, blockedNotional: 1234, ghostPnl: null,
          latestDecisionId: 'real-decision', latestSymbol: 'AAL' }],
      },
    });
    let tree!: ReturnType<typeof create>;
    act(() => { tree = create(<VetoLedgerScreen />); });
    act(() => {
      const { onPress } = tree.root.findByProps({ label: 'Inspect a blocked trade' }).props as { onPress: () => void };
      onPress();
    });
    expect(useVetoExemplar).toHaveBeenCalledWith(null, 'US');
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('Latest block · AAL');
    expect(json).toContain('See decision history');
    expect(json).not.toContain('event_check_failed');
    act(() => tree.unmount());
  });

  it('switches market, passes it to the hook, and formats with the returned currency', () => {
    useVetoLedger.mockImplementation((_d: number, market: string) => ({
      data: market === 'IN' ? ledger('INR') : ledger('USD'),
      isLoading: false,
    }));
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(<VetoLedgerScreen />);
    });
    expect(useVetoLedger).toHaveBeenLastCalledWith(30, 'US');
    expect(JSON.stringify(tree.toJSON())).toContain('$120,000');
    expect(JSON.stringify(tree.toJSON())).toContain('Max premium pct');
    expect(JSON.stringify(tree.toJSON())).not.toContain('max_premium_pct');

    act(() => {
      const { onPress } = tree.root.findByProps({ testID: 'veto-market-IN' }).props as { onPress: () => void };
      onPress();
    });
    expect(useVetoLedger).toHaveBeenLastCalledWith(30, 'IN');
    const out = JSON.stringify(tree.toJSON());
    expect(out).toContain('₹1,20,000');
    expect(out).not.toContain('$120,000');
    act(() => tree.unmount());
  });
});
