import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DeskScore } from './DeskScore';

const mockDesk = jest.fn<unknown, []>();
jest.mock('@/hooks/useDesk', () => ({ useDesk: () => mockDesk() }));
jest.mock('./style', () => ({ useInk: () => ({}) }));

function shown(score: unknown): string {
  mockDesk.mockReturnValue({ data: { score } });
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<DeskScore />);
  });
  return JSON.stringify(tree.toJSON());
}

const score = {
  since: '2026-12-22',
  at: '2026-12-23T14:40:00Z',
  taken: { setups: 1, finished: 1, gainPct: 1.24, vsSpyPct: -0.36 },
  refused: { setups: 2, finished: 0, gainPct: -0.5, vsSpyPct: 0 },
  every: { setups: 0, finished: 0, gainPct: null, vsSpyPct: null },
  verdict: { state: 'early', text: 'Too early to judge.' },
  waiting: 3,
  money: { trades: 4, pnl: -5.2, spyPnl: 1234 },
};

it('shows the verdict, each group and what the account made', () => {
  const text = shown(score);
  const parts = ['Too early to judge.', '+1.2%', '−0.4%', '−0.5%', '"0.0%"', '1 setup, 1 finished'];
  parts.push('2 setups, 0 finished', '4 trades made −$5.', 'would have made +$1,234 in SPY');
  parts.push('3 not measured yet', '"–"');
  for (const part of parts) expect(text).toContain(part);
});

it('says nothing before there is a score or a trade', () => {
  expect(shown(null)).toBe('null');
  const quiet = shown({ ...score, waiting: 0, money: { trades: 0, pnl: 0, spyPnl: 0 } });
  expect(quiet).not.toContain('On the account');
  expect(quiet).not.toContain('not measured');
});
