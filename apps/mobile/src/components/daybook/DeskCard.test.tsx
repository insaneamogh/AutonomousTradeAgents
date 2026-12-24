import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DeskCard, holdText } from './DeskCard';

const mockDesk = jest.fn<unknown, []>();
jest.mock('@/hooks/useDesk', () => ({ useDesk: () => mockDesk() }));
jest.mock('./CompanyLogo', () => ({ CompanyLogo: () => null }));
jest.mock('./style', () => ({ useInk: () => ({}), useReduced: () => true }));

function shown(value: unknown): string {
  mockDesk.mockReturnValue(value);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<DeskCard />);
  });
  return JSON.stringify(tree.toJSON());
}

const on = { enabled: true, everyMinutes: 30, nextAt: '2026-12-22T14:40:00Z' };
const run = { at: '2026-12-22T14:40:00Z', problem: null, picks: [], exits: [], passed: [] };

it('shows a pick with its form, hold and reason', () => {
  const pick = {
    symbol: 'LEN',
    kind: 'breakdown',
    form: 'put',
    hold: '10d',
    conviction: 3,
    reason: 'Broken trend.',
  };
  const text = shown({ data: { ...on, latest: { ...run, picks: [pick] } } });
  expect(text).toContain('Put option · hold 10 trading days');
  expect(text).toContain('Broken trend.');
});

it('says what became of a pick, and which shorts had no room', () => {
  const pick = {
    symbol: 'IYT', kind: 'fade', direction: 'short', form: 'shares', hold: '4d', conviction: 3,
    reason: 'Too fast.', outcome: 'blocked', outcomeReason: 'Too many shorts',
  };
  const text = shown({ data: { ...on, latest: { ...run, picks: [pick], noShortRoom: ['XLB'], cannotShort: ['IYT'] } } });
  expect(text).toContain('Not placed: Too many shorts');
  expect(text).toContain('used up: XLB');
  expect(text).toContain('does not allow a short sale: IYT');
});

it('names a short sale and shows where idle cash went', () => {
  const pick = {
    symbol: 'KRE',
    kind: 'fade',
    direction: 'short',
    form: 'shares',
    hold: '4d',
    conviction: 2,
    reason: 'Too fast.',
  };
  const cashFund = { side: 'BUY', qty: 28, price: 680 };
  const text = shown({ data: { ...on, latest: { ...run, picks: [pick], cashFund } } });
  expect(text).toContain('Short sale · hold 4 trading days');
  expect(text).toContain('bought 28 SPY');
});

it('tells off, no run, no trade and a problem apart', () => {
  expect(shown({ data: { ...on, enabled: false, latest: null } })).toContain('Off.');
  expect(shown({ data: { ...on, latest: null } })).toContain('No run yet.');
  expect(shown({ data: { ...on, latest: run } })).toContain('No trade chosen');
  const failed = shown({ data: { ...on, latest: { ...run, problem: 'Model budget: used up.' } } });
  expect(failed).toContain('Model budget');
  expect(failed).not.toContain('No trade chosen');
  expect(shown({ isError: true })).toContain('unavailable');
});

it.each([
  ['20m', '20 minutes'],
  ['60m', '1 hour'],
  ['180m', '3 hours'],
  ['1d', '1 trading day'],
  ['40d', 'about 2 months'],
  ['504d', 'about 2 years'],
])('reads %s as %s', (hold, text) => expect(holdText(hold)).toBe(text));
