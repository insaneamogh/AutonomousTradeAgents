import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type * as Native from 'react-native';
import { ChatIdeas, ChatInsight } from './ChatCards';

jest.mock('./CompanyLogo', () => ({ CompanyLogo: () => null }));
jest.mock('./style', () => ({ useInk: () => ({}), useIsDark: () => true, type: {} }));
jest.mock('./MotionPrimitives', () => ({
  PressScale: jest.requireActual<typeof Native>('react-native').Pressable,
}));
jest.mock('../MotionReveal', () => ({
  MotionReveal: jest.requireActual<typeof Native>('react-native').View,
}));

it('offers six editable research prompts including the exact options constraints', () => {
  const choose = jest.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<ChatIdeas onChoose={choose} />);
  });
  const buttons = tree.root.findAll(
    (node) => typeof node.props.onPress === 'function' && node.props.accessibilityRole === 'button',
  );
  expect(buttons).toHaveLength(6);
  expect(choose).not.toHaveBeenCalled();
  act(() => {
    for (const button of buttons) (button.props as { onPress: () => void }).onPress();
  });
  expect(choose).toHaveBeenCalledWith('Find an options trade with $100 and 5% drawdown.');
  act(() => tree.unmount());
});

it('hides follow-up actions while a paper preview is awaiting confirmation', () => {
  const card = { symbol: 'TSLA', title: 'Pending', detail: 'Test', prompt: 'Approve TSLA' };
  const choose = jest.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<ChatInsight card={card} onChoose={choose} disabled />);
  });
  expect(
    tree.root.findAll(
      (node) =>
        typeof node.props.onPress === 'function' && node.props.accessibilityRole === 'button',
    ),
  ).toHaveLength(0);
  act(() => {
    tree.update(<ChatInsight card={card} onChoose={choose} disabled={false} />);
  });
  act(() => {
    (
      tree.root.find(
        (node) =>
          typeof node.props.onPress === 'function' && node.props.accessibilityRole === 'button',
      ).props as { onPress: () => void }
    ).onPress();
  });
  expect(choose).toHaveBeenCalledWith('Approve TSLA');
  act(() => tree.unmount());
});
