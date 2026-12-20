import type * as Native from 'react-native';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual<typeof Native>('react-native').View },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: (style: () => object) => style(),
  withSpring: (value: number) => value,
  withTiming: (value: number) => value,
}));
/** Home tiles + decision screen states. Hooks mocked; component logic under test. */
import type * as ButtonModule from '../../../../packages/ui/src/Button';
import type * as CardModule from '../../../../packages/ui/src/Card';
import type * as HapticPressableModule from '../../../../packages/ui/src/HapticPressable';
import type * as EmptyStateModule from '../../../../packages/ui/src/EmptyState';
import type * as ErrorStateModule from '../../../../packages/ui/src/ErrorState';
import type * as UtilsModule from '../../../../packages/ui/src/utils';
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';

import DecisionBiographyScreen from '../../app/decision/[id]';
import { AutonomyTile } from '@/components/home/AutonomyTile';
import { EquityTile } from '@/components/home/EquityTile';

jest.mock('@app/ui', () => {
  return {
    ...jest.requireActual<typeof ButtonModule>('../../../../packages/ui/src/Button'),
    ...jest.requireActual<typeof CardModule>('../../../../packages/ui/src/Card'),
    ...jest.requireActual<typeof HapticPressableModule>('../../../../packages/ui/src/HapticPressable'),
    ...jest.requireActual<typeof EmptyStateModule>('../../../../packages/ui/src/EmptyState'),
    ...jest.requireActual<typeof ErrorStateModule>('../../../../packages/ui/src/ErrorState'),
    ...jest.requireActual<typeof UtilsModule>('../../../../packages/ui/src/utils'),
    Skeleton: () => null,
  };
});
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ id: 'abc' }),
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
jest.mock('@/hooks/useAutonomy');
jest.mock('@/hooks/useAccount');
jest.mock('@/hooks/useBrokerConnections');
jest.mock('@/hooks/useDecisionTimeline');
jest.mock('@/hooks/useFunnel', () => ({ useFunnel: () => ({ data: undefined }) }));

const { useAutonomy } = jest.requireMock<Record<string, jest.Mock>>('@/hooks/useAutonomy');
const { useAccount } = jest.requireMock<Record<string, jest.Mock>>('@/hooks/useAccount');
const { useBrokerConnections } = jest.requireMock<Record<string, jest.Mock>>('@/hooks/useBrokerConnections');
const { useDecisionTimeline } = jest.requireMock<Record<string, jest.Mock>>('@/hooks/useDecisionTimeline');

const mounted: ReactTestRenderer[] = [];
function render(el: React.ReactElement) {
  let t!: ReactTestRenderer;
  act(() => {
    t = create(el);
  });
  mounted.push(t);
  return t;
}
afterEach(() => act(() => mounted.splice(0).forEach((t) => t.unmount())));
const text = (t: ReactTestRenderer) => JSON.stringify(t.toJSON());

const blocked = {
  state: 'blocked',
  headline: 'Nothing can trade',
  checks: [
    { id: 'llm', label: 'LLM usable', ok: false, severity: 'blocker', detail: 'MOCK', fix: 'set GLM_API_KEY on Railway' },
    { id: 'mkt', label: 'Market open', ok: true, severity: 'info', detail: 'open', fix: null },
  ],
  lastSweepAt: null,
  nextSweepAt: null,
  asOf: '',
};

describe('AutonomyTile', () => {
  it('shows BLOCKED and, once expanded, the failing check fix', () => {
    useAutonomy.mockReturnValue({ data: blocked, isLoading: false, isError: false });
    const t = render(<AutonomyTile />);
    expect(text(t)).toContain('BLOCKED');
    expect(text(t)).not.toContain('GLM_API_KEY');
    const { onPress } = t.root.findByProps({ testID: 'autonomy-toggle' }).props as { onPress: () => void };
    act(() => onPress());
    expect(text(t)).toContain('set GLM_API_KEY on Railway');
  });

  it('survives an errored query', () => {
    useAutonomy.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    const t = render(<AutonomyTile />);
    expect(text(t)).toContain('Status unavailable');
  });

  it('shows the routing order and reveals observed provider failures in the checklist', () => {
    useAutonomy.mockReturnValue({
      data: {
        ...blocked,
        checks: [
          { id: 'llm', label: 'Model routing', ok: true, severity: 'info', detail: 'Hybrid model order: OpenAI → Gemini.', fix: null },
          { id: 'model_openai', label: 'OpenAI', ok: false, severity: 'warning', detail: 'Latest model call was rate limited.', fix: null },
        ],
      },
      isLoading: false,
      isError: false,
    });
    const tile = render(<AutonomyTile />);
    expect(text(tile)).toContain('Hybrid model order: OpenAI → Gemini.');
    expect(text(tile)).not.toContain('rate limited');
    const { onPress } = tile.root.findByProps({ testID: 'autonomy-toggle' }).props as { onPress: () => void };
    act(() => onPress());
    expect(text(tile)).toContain('Latest model call was rate limited.');
  });
});

describe('EquityTile', () => {
  const account = { equity: 102847, todayPnl: 10, todayPnlPct: 0.1, brokerName: 'Alpaca', isPaper: true, openPositions: 1, currency: 'USD' };

  it('with no active broker shows the connect prompt and no dollar figure', () => {
    useBrokerConnections.mockReturnValue({ data: [], isLoading: false, isError: false });
    useAccount.mockReturnValue({ data: account, isLoading: false, isError: false, refetch: jest.fn() });
    const t = render(<EquityTile />);
    expect(text(t)).toContain('No broker connected');
    expect(text(t)).not.toContain('$');
    expect(text(t)).not.toContain('102');
  });

  it('with an active broker shows equity in the account currency', () => {
    useBrokerConnections.mockReturnValue({ data: [{ status: 'active' }], isLoading: false, isError: false });
    useAccount.mockReturnValue({ data: { ...account, currency: 'INR' }, isLoading: false, isError: false, refetch: jest.fn() });
    const t = render(<EquityTile />);
    expect(text(t)).toContain('₹1,02,847');
    expect(text(t)).not.toContain('$');
  });
});

describe('DecisionBiographyScreen', () => {
  it('shows not-found on a 404 instead of a blank page', () => {
    useDecisionTimeline.mockReturnValue({ data: undefined, isLoading: false, isError: true, error: { status: 404 }, refetch: jest.fn() });
    const t = render(<DecisionBiographyScreen />);
    expect(text(t)).toContain('Decision not found');
  });

  it('shows an error with retry on a server failure', () => {
    useDecisionTimeline.mockReturnValue({ data: undefined, isLoading: false, isError: true, error: { status: 500 }, refetch: jest.fn() });
    const t = render(<DecisionBiographyScreen />);
    expect(text(t)).toContain("Couldn't load this trade");
  });
});
