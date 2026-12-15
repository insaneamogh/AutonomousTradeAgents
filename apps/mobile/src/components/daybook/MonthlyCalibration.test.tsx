import type * as UtilsModule from '../../../../../packages/ui/src/utils';
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';
import type { ScorecardMonth } from '@app/shared-types';

import { MonthlyCalibration } from './MonthlyCalibration';

// Native animation and svg modules cannot load under jest.
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { createAnimatedComponent: (component: unknown) => component },
  Easing: { out: () => 0, cubic: 0 },
  ReduceMotion: { System: 0 },
  useAnimatedProps: () => ({}),
  useSharedValue: (value: number) => ({ value }),
  withTiming: (value: number) => value,
}));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Circle: 'Circle' }));
jest.mock('./Paper', () => ({ Paper: () => null }));
jest.mock('@app/ui', () => ({
  ...jest.requireActual<typeof UtilsModule>('../../../../../packages/ui/src/utils'),
}));

const MONTHS: ScorecardMonth[] = [
  { month: '2026-10', totalReviewed: 2, totalScored: 0, agreementPct: 0 },
  { month: '2026-11', totalReviewed: 4, totalScored: 4, agreementPct: 75 },
];

const OCTOBER = '2026-10, no score, 2 reviewed';

it('shows the latest month, and switches the score and reviewed count when another is selected', () => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<MonthlyCalibration months={MONTHS} />);
  });
  const text = () => JSON.stringify(tree.toJSON());
  expect(text()).toContain('4 reviewed');
  expect(text()).toContain('75%');

  const october = () =>
    tree.root.find(
      (node) => node.props.accessibilityLabel === OCTOBER && typeof node.props.onPress === 'function',
    );
  act(() => {
    (october().props as { onPress: () => void }).onPress();
  });
  expect(text()).toContain('2 reviewed');
  expect(text()).toContain('No agreement score');
  expect(october().props.accessibilityState).toEqual({ selected: true });
  act(() => tree.unmount());
});
