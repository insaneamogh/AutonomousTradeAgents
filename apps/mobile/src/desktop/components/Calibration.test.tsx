import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CalibrationPanel } from './Calibration';

jest.mock('@/hooks/useCalibration', () => ({
  useCalibrationScorecard: () => ({
    data: {
      windowDays: 180,
      totalScored: 4,
      agreementPct: 75,
      months: [
        { month: '2026-10', totalReviewed: 2, totalScored: 0, agreementPct: 0 },
        { month: '2026-11', totalReviewed: 4, totalScored: 4, agreementPct: 75 },
      ],
      overrides: { count: 0, operatorWins: 0, reflectionWins: 0, operatorWinRatePct: 0 },
    },
  }),
}));

it('updates the agreement arc and reviewed count when a month is selected', () => {
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<CalibrationPanel />); });
  const ring = () => tree.root.findByProps({ className: 'db-agreement-ring' });
  expect(ring().props['aria-label']).toBe('75 percent agreement');
  expect(JSON.stringify(tree.toJSON())).toContain('4 reviewed');

  const october = tree.root.findByProps({ 'aria-label': '2026-10, no score, 2 reviewed' });
  const selectOctober = october.props.onClick as () => void;
  act(() => { selectOctober(); });
  expect(ring().props['aria-label']).toBe('No agreement score');
  expect(JSON.stringify(tree.toJSON())).toContain('2 reviewed');
  expect(october.props['aria-pressed']).toBe(true);

  act(() => tree.unmount());
});
