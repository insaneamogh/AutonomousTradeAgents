import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ReportCard } from './ReportCard';

const mockReport = jest.fn<unknown, []>();
jest.mock('@/hooks/useTradeReport', () => ({ useTradeReport: () => mockReport() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('./CompanyLogo', () => ({ CompanyLogo: () => null }));
jest.mock('./style', () => ({ useInk: () => ({}), useReduced: () => true }));

const trade = (i: number) => ({
  decisionId: String(i),
  symbol: `T${i}`,
  kind: 'Shares bought',
  closedAt: '2026-12-21T15:00:00Z',
  pnl: 10,
  returnPct: 2.5,
  spyPct: -1,
  grade: 'A',
  score: 90,
  parts: [{ name: 'Timing', points: 18, outOf: 20 }],
  lesson: `Lesson ${i}.`,
});
const report = {
  grade: 'D',
  pnl: -8414,
  groups: [{ name: 'Options', trades: 13, wins: 1, pnl: -9055, score: 10, grade: 'F' }],
  trades: [1, 2, 3, 4, 5, 6, 7].map(trade),
};

function render(value: unknown): ReactTestRenderer {
  mockReport.mockReturnValue(value);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<ReportCard />);
  });
  return tree;
}

it('shows the grade, where the money went and each lesson, five at a time', () => {
  const tree = render({ data: report });
  const text = () => JSON.stringify(tree.toJSON());
  expect(text()).toContain('1 of 13 won');
  expect(text()).toContain('+2.5% · SPY −1.0%');
  expect(text()).toContain('Lesson 5.');
  expect(text()).not.toContain('Lesson 6.');
  expect(text()).not.toContain('18/20');
  const press = (label: string) =>
    act(() => {
      const button = tree.root.findAll(
        (n) =>
          typeof n.props.onPress === 'function' &&
          String(n.props.accessibilityLabel).startsWith(label),
      )[0];
      (button.props as { onPress: () => void }).onPress();
    });
  press('T1,');
  expect(text()).toContain('18/20');
  press('Show all 7');
  expect(text()).toContain('Lesson 7.');
});

it('tells loading, failure and no trades apart', () => {
  const text = (value: unknown) => JSON.stringify(render(value).toJSON());
  expect(text({ isLoading: true })).toContain('Grading');
  expect(text({ isError: true })).toContain('unavailable');
  expect(text({ data: { trades: [], groups: [], grade: null, pnl: 0 } })).toContain(
    'first closed trade',
  );
});
