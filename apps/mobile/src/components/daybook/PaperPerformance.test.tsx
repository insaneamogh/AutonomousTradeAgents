jest.mock('@app/ui', () => ({ cn: jest.fn() }));
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { PaperPerformance } from './PaperPerformance';

const mockQuery = jest.fn<{data:unknown}, [unknown]>();
jest.mock('@/stores/authStore', () => ({ useAuthStore: () => 'owner' }));
jest.mock('@tanstack/react-query', () => ({ useQuery: (opts: unknown) => mockQuery(opts) }));
jest.mock('./style', () => ({ useReveal: () => 1, useInk:()=>({}) }));
jest.mock('./MotionPrimitives', () => ({ AnimatedBar: () => null }));

it('separates the new baseline from history and handles incomplete exit and comparison data', () => {
  const g = {
    label: 'sma_crossover',
    trades: 2,
    wins: 1,
    winRate: 0.5,
    pnl: -5,
    drawdown: 10,
    expectancy: -2.5,
    avgReturn: -0.002,
  };
  const comparison = { pairs: 0, gemini: null, deterministic: null };
  mockQuery.mockReturnValue({
    data: {
      baseline: {
        startedAt: '2026-12-19T12:00:00Z',
        initial: 100000,
        balance: 100000,
        closed: 0,
        open: 0,
        pnl: 0,
      },
      overlaps: [{ symbol: 'AVGO', lots: 2 }],
      history: {
        strategies: [g],
        entries: [{ ...g, label: 'Long' }],
        exits: [{ ...g, label: 'stop_loss', observed: 0, giveback: null }],
        comparison,
      },
      experiment: { strategies: [], entries: [], exits: [], comparison },
    },
  });
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<PaperPerformance />);
  });
  const content = () => JSON.stringify(tree.toJSON());
  const tap = (i: number) =>
    act(() => {
      (
        tree.root.findAll(
          (node) =>
            typeof node.props.onPress === 'function' &&
            node.props.accessibilityRole === 'tab' &&
            node.parent?.props.accessibilityRole !== 'tab',
        )[i].props as { onPress: () => void }
      ).onPress();
    });
  expect(content()).toContain('SMA crossover');
  expect(content()).toContain('AVGO × 2 lots');
  tap(3);
  expect(content()).toContain('Long');
  tap(4);
  expect(content()).toContain('No positive peak');
  tap(5);
  expect(content()).toContain('Waiting for comparable');
  tap(1);
  tap(2);
  expect(content()).toContain('$100,000.00');
  expect(content()).not.toContain('SMA crossover');
  expect(content()).toContain('No eligible closed');
});
