import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MarketScan } from './AgentProgress';

const mockScan = jest.fn<unknown, []>();
jest.mock('@/hooks/useScanFunnel', () => ({ useScanFunnel: () => mockScan() }));
jest.mock('@/hooks/useAutonomy', () => ({
  useAutonomy: () => ({ data: { headline: 'Waiting for the market' } }),
}));
jest.mock('./Paper', () => ({ Paper: () => null }));
jest.mock('./style', () => ({
  useInk: () => ({}),
  useReduced: () => true,
  useReveal: () => 1,
  type: {},
}));

it('keeps scan status visible before the first sweep and shows zero results when recorded', () => {
  mockScan.mockReturnValue({ data: { sweep: null } });
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<MarketScan />);
  });
  const content = () => JSON.stringify(tree.toJSON());
  expect(content()).toContain('Waiting for the market');
  mockScan.mockReturnValue({
    data: {
      sweep: {
        watchlistSize: 0,
        clearedMath: 0,
        admittedToLlm: 0,
        generatedAt: '2026-01-01',
        cappedBreakdown: {},
      },
    },
  });
  act(() => tree.update(<MarketScan />));
  expect(content()).toContain('Passed screening');
  expect(content()).not.toContain('Waiting for the market');
  mockScan.mockReturnValue({ isError: true });
  act(() => tree.update(<MarketScan />));
  expect(content()).toContain('Unable to load');
  act(() => tree.unmount());
});
