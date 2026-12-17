import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { TextInput } from 'react-native';
import { OperationsConsole } from './OperationsConsole';
import type { Report } from './OperationsShared';

interface ReportQuery {
  data?: Report;
  isError: boolean;
  isFetching: boolean;
  dataUpdatedAt: number;
  refetch: () => void;
}

const mockQuery = jest.fn<ReportQuery, [unknown]>();
const mockMutate = jest.fn();
jest.mock('@tanstack/react-query', () => ({
  useQuery: (q: unknown) => mockQuery(q),
  useMutation: () => ({ mutate: mockMutate, isPending: false, isError: false }),
}));
jest.mock('@/stores/authStore', () => ({ useAuthStore: () => 'admin-id' }));
jest.mock('@/lib/api', () => ({ request: jest.fn() }));
jest.mock('./style', () => ({ useInk: () => ({}), type: {}, useReveal: () => 1 }));

const report = (over: Partial<Report> = {}): Report => ({
  asOf: new Date().toISOString(),
  councilMode: 'quant',
  errors: {},
  runtime: {
    tasks: [
      {
        key: 'reconciler',
        label: 'Reconciler',
        at: '2026-12-15T10:00:00Z',
        lagSeconds: 30,
        source: 'heartbeat',
      },
      { key: 'order_sync', label: 'Order sync', at: null, lagSeconds: null, source: 'heartbeat' },
    ],
    postgres: { status: 'ok' },
    redis: { status: 'not_configured' },
    brokerTokens: [{ broker: 'alpaca', isPaper: true, active: 2, expired: 1, inactive: 0 }],
    marketOpenSource: null,
  },
  safety: {
    trading: { mode: 'paper', source: 'default', locked: false },
    breaker: {
      halted: true,
      reason: 'drawdown',
      haltedAt: null,
      drawdownPct: -3,
      thresholdPct: -3,
      haltedAccounts: 1,
      lastReset: null,
    },
    buyPauses: { momentum: false },
    autoApprove: { enabled: false, todayTotal: 0, todayBusiestUser: 0, maxPerUserPerDay: 5 },
  },
  paper: {
    rows: [],
    account: { capturedAt: '2026-12-15T10:00:00Z', unrealized: null, maxDrawdownPct: null },
  },
  funnel: {
    steps: [{ key: 'scanned', label: 'Scanned (last sweep)', count: null }],
    evaluated: 0,
    modelReviews: 0,
    vetoes: [],
  },
  spend: null,
  ...over,
});
const words = (n: ReactTestInstance | string): string =>
  typeof n === 'string' ? n : n.children.map(words).join('');
const text = (t: ReactTestRenderer) => words(t.root);
const button = (t: ReactTestRenderer, name: string) =>
  t.root.findAll((n) => n.props.accessibilityRole === 'button' && words(n) === name)[0];
const press = (t: ReactTestRenderer, name: string) =>
  act(() => {
    (button(t, name).props as { onPress: () => void }).onPress();
  });
const render = (data: Report | undefined, extra: Partial<ReportQuery> = {}) => {
  mockQuery.mockReturnValue({
    data,
    isError: false,
    isFetching: false,
    dataUpdatedAt: Date.now(),
    refetch: jest.fn(),
    ...extra,
  });
  let t!: ReactTestRenderer;
  act(() => {
    t = create(<OperationsConsole />);
  });
  return t;
};

beforeEach(() => mockMutate.mockClear());

it('shows missing data as unavailable, never as zero or healthy', () => {
  const out = text(render(report()));
  expect(out).toContain('no completion recorded');
  expect(out).toContain('not configured');
  expect(out).toContain('Unavailable. This panel could not be read.');
  expect(out).toContain('Scanned (last sweep)');
  expect(out).toContain('Unrealized unavailable');
  expect(out).not.toContain('$0.00');
  expect(out).toContain('unavailable');
});

it('requires a 10 character note and a second tap before resetting the breaker', () => {
  const t = render(report());
  const input = t.root.findByType(TextInput).props as { onChangeText: (value: string) => void };
  const resetButton = () => button(t, 'Reset circuit breaker');
  expect(resetButton().props.disabled).toBe(true);
  act(() => input.onChangeText('too short'));
  expect(resetButton().props.disabled).toBe(true);
  act(() => input.onChangeText('reviewed the drawdown'));
  expect(resetButton().props.disabled).toBe(false);
  press(t, 'Reset circuit breaker');
  expect(mockMutate).not.toHaveBeenCalled();
  expect(text(t)).toContain('Confirm reset');
  press(t, 'Confirm reset');
  expect(mockMutate).toHaveBeenCalledTimes(1);
});

it('asks for confirmation before pausing a strategy', () => {
  const t = render(report());
  press(t, 'Pause Momentum');
  expect(mockMutate).not.toHaveBeenCalled();
  press(t, 'Confirm: Pause Momentum');
  expect(mockMutate).toHaveBeenCalledWith({ key: 'momentum', paused: true });
});

it('marks old or failed refreshes as stale and offers retry when nothing loaded', () => {
  expect(text(render(report(), { dataUpdatedAt: Date.now() - 10 * 60_000 }))).toContain('Stale');
  expect(text(render(undefined, { isError: true }))).toContain('Operations unavailable');
  expect(text(render(undefined))).toContain('Reading operations');
});
