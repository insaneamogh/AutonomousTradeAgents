import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { TextInput } from 'react-native';
import { PaperComparison } from './PaperComparison';

const mockConnections = jest.fn<
  { data: { broker: string; isPaper: boolean; status: string; id?: string }[] },
  []
>();
const mockQuery = jest.fn<{ data?: unknown }, [unknown]>();
jest.mock('@/hooks/useBrokerConnections', () => ({
  useBrokerConnections: () => mockConnections(),
}));
jest.mock('@/stores/authStore', () => ({ useAuthStore: () => 'paper-user' }));
jest.mock('@tanstack/react-query', () => ({ useQuery: (q: unknown) => mockQuery(q) }));
jest.mock('./style', () => ({ useInk: () => ({}), type: {}, useReveal: () => 1 }));

it('requests a symbol on demand and explains the review sample', () => {
  mockConnections.mockReturnValue({
    data: [{ broker: 'alpaca', isPaper: true, status: 'active', id: 'paper-id' }],
  });
  mockQuery.mockReturnValue({
    data: {
      comparison: {
        status: 'ready',
        pairs: 1,
        limited: true,
        minSample: 20,
        portfolios: {
          Quant: { netPct: 2, exposurePct: 100, drawdownPct: 1, trades: 1 },
          Hybrid: { netPct: 0, exposurePct: 0, drawdownPct: 0, trades: 0 },
          SPY: { netPct: 1, exposurePct: 100, drawdownPct: 2, trades: 1 },
        },
        byRiskRule: [],
        byModel: [],
        byTrigger: [],
        byStrategyRegime: [],
      },
    },
  });
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<PaperComparison />);
  });
  expect(mockQuery).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
  act(() => {
    (
      tree.root.findByType(TextInput).props as { onChangeText: (value: string) => void }
    ).onChangeText('aapl');
  });
  act(() => {
    (tree.root.findByType(TextInput).props as { onSubmitEditing: () => void }).onSubmitEditing();
  });
  expect(mockQuery).toHaveBeenLastCalledWith(
    expect.objectContaining({
      enabled: true,
      queryKey: ['strategies', 'paperComparison', 'paper-user', 'paper-id', 'AAPL'],
    }),
  );
  expect(JSON.stringify(tree.toJSON())).toContain('Early results');
  expect(JSON.stringify(tree.toJSON())).toContain('+2.00');
  act(() => {
    const toggle = tree.root.findAll((node) => {
      const state = node.props.accessibilityState as { expanded?: boolean } | undefined;
      return typeof node.props.onPress === 'function' && state?.expanded === false;
    })[0];
    (toggle.props as { onPress: () => void }).onPress();
  });
  expect(JSON.stringify(tree.toJSON())).toContain('Average Hybrid return');
  act(() => tree.unmount());
});

it('does not request paper results on a live-only account', () => {
  mockConnections.mockReturnValue({
    data: [{ broker: 'alpaca', isPaper: false, status: 'active' }],
  });
  mockQuery.mockReturnValue({});
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<PaperComparison />);
  });
  expect(JSON.stringify(tree.toJSON())).toContain('Connect an Alpaca paper account');
  expect(mockQuery).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
  act(() => tree.unmount());
});
