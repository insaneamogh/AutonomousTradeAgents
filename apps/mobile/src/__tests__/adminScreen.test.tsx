import { act, create } from 'react-test-renderer';
import AdminScreen from '../../app/admin';

const mockMode = jest.fn<
  { isLoading: boolean; isError?: boolean; data?: { isAdmin: boolean } },
  []
>();
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
jest.mock('@/hooks/useTradingMode', () => ({ useTradingMode: () => mockMode() }));
jest.mock('@/lib/navigation', () => ({ goBack: jest.fn() }));
jest.mock('@/components/daybook/OperationsConsole', () => ({ OperationsConsole: () => 'CONSOLE' }));
jest.mock('@/components/daybook/style', () => ({ useInk: () => ({}), type: {} }));

const render = () => {
  let t!: ReturnType<typeof create>;
  act(() => {
    t = create(<AdminScreen />);
  });
  return JSON.stringify(t.toJSON());
};

it('shows the console only to admins', () => {
  mockMode.mockReturnValue({ isLoading: false, data: { isAdmin: true } });
  expect(render()).toContain('CONSOLE');
  mockMode.mockReturnValue({ isLoading: false, data: { isAdmin: false } });
  const out = render();
  expect(out).toContain('not available');
  expect(out).not.toContain('CONSOLE');
  mockMode.mockReturnValue({ isLoading: false, isError: true, data: undefined });
  expect(render()).toContain('not available');
});
