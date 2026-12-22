/* eslint-disable no-undef */
// Shared Jest stand-in: worklets have no native module here. Animations resolve
// to their final value at once, and `withTiming` / `withSpring` are spies so a
// test can assert whether anything animated at all.
const React = require('react');
const RN = require('react-native');

const chain = () => {
  const builder = new Proxy(function () {}, { get: () => () => builder });
  return builder;
};

module.exports = {
  __esModule: true,
  default: {
    View: RN.View,
    Text: RN.Text,
    ScrollView: RN.ScrollView,
    createAnimatedComponent: (Component) => Component,
  },
  Easing: { bezier: () => 0, out: () => 0, quad: 0, linear: 0, cubic: 0 },
  Extrapolation: { CLAMP: 'clamp' },
  ReduceMotion: { System: 'system' },
  FadeIn: chain(),
  FadeInDown: chain(),
  FadeOut: chain(),
  LinearTransition: chain(),
  LayoutAnimationConfig: ({ children }) => children,
  useSharedValue: (value) => React.useRef({ value }).current,
  useDerivedValue: (compute) => ({ value: compute() }),
  useAnimatedStyle: (style) => style(),
  useAnimatedProps: (props) => props(),
  useAnimatedScrollHandler: () => () => {},
  useReducedMotion: () => false,
  interpolate: (value) => value,
  cancelAnimation: () => {},
  runOnJS: (fn) => fn,
  withTiming: jest.fn((value, _config, done) => {
    done?.(true);
    return value;
  }),
  withSpring: jest.fn((value, _config, done) => {
    done?.(true);
    return value;
  }),
};
