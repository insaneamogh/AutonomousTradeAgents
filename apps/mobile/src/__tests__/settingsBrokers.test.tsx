
/**
 * Phone Settings: broker connect/verify flows and the trading-mode card.
 * Hooks are mocked; the screen's own state logic is what is under test.
 * (Lives outside app/ so expo-router does not treat it as a route.)
 */
import type * as ButtonModule from '../../../../packages/ui/src/Button';
import type * as CardModule from '../../../../packages/ui/src/Card';
import type * as ToggleModule from '../../../../packages/ui/src/Toggle';
import type * as PressModule from '../../../../packages/ui/src/press';
import type * as EmptyStateModule from '../../../../packages/ui/src/EmptyState';
import type * as ErrorStateModule from '../../../../packages/ui/src/ErrorState';
import type * as UtilsModule from '../../../../packages/ui/src/utils';
import { AppState, Linking, Platform } from 'react-native';
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';

import { BrokersCard } from '../../app/settings/brokers';
import { TradingModeCard } from '../../app/settings/risk';

// The @app/ui barrel pulls in reanimated + gesture-handler (native worklets),
// which this environment can't initialise. Load only the primitives used.
jest.mock('@app/ui', () => {
  return {
    ...jest.requireActual<typeof ButtonModule>('../../../../packages/ui/src/Button'),
    ...jest.requireActual<typeof CardModule>('../../../../packages/ui/src/Card'),
    ...jest.requireActual<typeof ToggleModule>('../../../../packages/ui/src/Toggle'),
    ...jest.requireActual<typeof PressModule>('../../../../packages/ui/src/press'),
    ...jest.requireActual<typeof EmptyStateModule>('../../../../packages/ui/src/EmptyState'),
    ...jest.requireActual<typeof ErrorStateModule>('../../../../packages/ui/src/ErrorState'),
    ...jest.requireActual<typeof UtilsModule>('../../../../packages/ui/src/utils'),
    Skeleton: () => null,
  };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
jest.mock('@/hooks/usePushRegistration', () => ({ revokeRegisteredDevice: jest.fn() }));
jest.mock('@/hooks/useBrokerConnections');
jest.mock('@/hooks/useAccount');
jest.mock('@/hooks/useTradingMode', () => ({
  LIVE_CONFIRM_PHRASE: 'ENABLE LIVE TRADING',
  useTradingMode: jest.fn(),
  useSetTradingMode: jest.fn(),
}));
jest.mock('@/lib/demoSession', () => ({
  DEMO_DISABLED_REASON: 'Disabled in read-only demo mode',
  useIsDemoSession: jest.fn(() => false),
}));

const { useAccount } = jest.requireMock<{ useAccount: jest.Mock }>('@/hooks/useAccount');
const bc = jest.requireMock<Record<string, jest.Mock>>('@/hooks/useBrokerConnections');
const tmHooks = jest.requireMock<Record<string, jest.Mock>>('@/hooks/useTradingMode');

const baseConn = {
  id: 'c1',
  broker: 'alpaca',
  isPaper: true,
  accountNumber: 'PA123',
  status: 'active',
  connectionSource: 'oauth',
  autoApproveConsent: false,
  createdAt: '2026-09-01T00:00:00Z',
  lastUsedAt: null,
  needsReconnect: false,
  tokenExpiresAt: null,
  market: 'US',
  currency: 'USD',
  liveTradingConsent: false,
};

const refetch = jest.fn();
const verifyAsync = jest.fn();
const openNsePaper = jest.fn();

function setConnections(list: unknown[]) {
  bc.useBrokerConnections.mockReturnValue({
    data: list,
    isLoading: false,
    isError: false,
    refetch,
  });
}

const mounted: ReactTestRenderer[] = [];
function render(el: React.ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(el);
  });
  mounted.push(tree);
  return tree;
}

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((t) => t.unmount());
  });
});

const text = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const byId = (tree: ReactTestRenderer, id: string) => tree.root.findByProps({ testID: id });
const press = (tree: ReactTestRenderer, id: string) =>
  (byId(tree, id).props as { onPress: () => unknown }).onPress();
const changeText = (tree: ReactTestRenderer, id: string, value: string) =>
  (byId(tree, id).props as { onChangeText: (text: string) => void }).onChangeText(value);

const has = (tree: ReactTestRenderer, id: string) => tree.root.findAllByProps({ testID: id }).length > 0;

beforeEach(() => {
  jest.clearAllMocks();
  useAccount.mockReturnValue({ data: undefined, refetch });
  bc.useBrokerCatalog.mockReturnValue({ data: undefined, isError: true });
  bc.useOpenNsePaper.mockReturnValue({ mutate: openNsePaper, isPending: false });
  bc.useRevokeBrokerConnection.mockReturnValue({ mutate: jest.fn(), isPending: false });
  bc.useVerifyBrokerConnection.mockReturnValue({ mutateAsync: verifyAsync, isPending: false });
  bc.useSetLiveTradingConsent.mockReturnValue({ mutate: jest.fn(), isPending: false });
  bc.startAlpacaOAuth.mockResolvedValue({
    authorizeUrl: 'https://alpaca.test/auth',
    state: 's1',
    expiresAt: '',
    devWarning: null,
    oauthNotConfigured: false,
  });
  bc.startZerodhaConnect.mockResolvedValue({ loginUrl: 'https://kite.test', state: 'z', expiresAt: '', devWarning: null });
  jest.spyOn(Linking, 'canOpenURL').mockResolvedValue(true);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});

describe('BrokersCard', () => {
  it('clears "Waiting for browser" and refetches when the app returns to the foreground', async () => {
    setConnections([]);
    let handler: ((s: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, h: (s: string) => void) => {
      handler = h;
      return { remove: jest.fn() };
    }) as never);

    const tree = render(<BrokersCard />);
    await act(async () => {
      await press(tree, 'connect-alpaca-paper');
    });
    expect(text(tree)).toContain('Waiting for browser');
    expect(byId(tree, 'connect-alpaca-paper').props.disabled).toBe(true);
    expect(has(tree, 'cancel-alpaca-pending')).toBe(true);

    act(() => {
      handler?.('active');
    });
    expect(text(tree)).not.toContain('Waiting for browser');
    expect(byId(tree, 'connect-alpaca-paper').props.disabled).toBe(false);
    expect(refetch).toHaveBeenCalled();
  });

  it('asks for the browser redirect on web, where the autotrader:// deep link cannot be caught', async () => {
    setConnections([]);
    const native = Platform.OS;
    Platform.OS = 'web';
    try {
      const tree = render(<BrokersCard />);
      await act(async () => {
        await press(tree, 'connect-alpaca-paper');
      });
      expect(bc.startAlpacaOAuth).toHaveBeenCalledWith(true, 'web');
    } finally {
      Platform.OS = native;
    }
  });

  it('uses the single registered HTTPS callback on a phone', async () => {
    setConnections([]);
    const tree = render(<BrokersCard />);
    await act(async () => {
      await press(tree, 'connect-alpaca-paper');
    });
    expect(bc.startAlpacaOAuth).toHaveBeenCalledWith(true, 'web');
  });

  it('Cancel stops waiting', async () => {
    setConnections([]);
    const tree = render(<BrokersCard />);
    await act(async () => {
      await press(tree, 'connect-alpaca-paper');
    });
    act(() => {
      press(tree, 'cancel-alpaca-pending');
    });
    expect(text(tree)).not.toContain('Waiting for browser');
  });

  it('a needsReconnect connection shows "Session expired" and Reconnect, not the green dot', () => {
    setConnections([{ ...baseConn, broker: 'zerodha', isPaper: false, market: 'IN', currency: 'INR', needsReconnect: true }]);
    const tree = render(<BrokersCard />);
    expect(text(tree)).toContain('Session expired');
    expect(has(tree, 'reconnect-zerodha')).toBe(true);
    expect(has(tree, 'broker-status-ok-zerodha')).toBe(false);
  });

  it('offers paper OAuth when the server cannot use its configured Alpaca keys', async () => {
    setConnections([{ ...baseConn, connectionSource: 'environment', needsReconnect: true }]);
    const tree = render(<BrokersCard />);
    const card = text(tree);
    expect(card).toContain('Paper access disabled');
    expect(card).toContain('Reconnect through Alpaca');
    expect(card).not.toMatch(/Session expired|Connected since|Connected via|relink automatically/i);
    expect(has(tree, 'broker-status-ok-alpaca')).toBe(false);
    expect(has(tree, 'verify-alpaca')).toBe(false);
    await act(async () => {
      await press(tree, 'reconnect-alpaca');
    });
    expect(bc.startAlpacaOAuth).toHaveBeenCalledWith(true, 'web');
  });

  it('still shows enabled server paper connections as healthy', () => {
    setConnections([{ ...baseConn, connectionSource: 'environment' }]);
    const tree = render(<BrokersCard />);
    expect(text(tree)).toContain('Connected via server configuration');
    expect(has(tree, 'broker-status-ok-alpaca')).toBe(true);
    expect(has(tree, 'reconnect-alpaca')).toBe(false);
  });

  it('reveals cash and open positions from the matched account snapshot together', () => {
    setConnections([baseConn]);
    const data = {
      connectionId: baseConn.id, status: 'connected', currency: 'USD', isPaper: true,
      capturedAt: '2026-09-01T00:01:00Z', equity: 2450, cash: 1000, buyingPower: 3000,
      openPositions: 2,
    };
    useAccount.mockReturnValue({ data: { ...data, snapshotPending: true }, refetch });
    const tree = render(<BrokersCard />);
    expect(text(tree)).toContain('Balance pending');
    expect(text(tree)).not.toContain('$2,450.00');
    expect(text(tree)).not.toContain('Positions received');

    useAccount.mockReturnValue({ data, refetch });
    act(() => tree.update(<BrokersCard />));
    expect(text(tree)).toContain('$2,450.00');
    expect(text(tree)).toContain('$1,000.00');
    expect(text(tree)).toContain('Positions received');

    setConnections([{ ...baseConn, needsReconnect: true }]);
    act(() => tree.update(<BrokersCard />));
    expect(text(tree)).toContain('Balance unavailable');
    expect(text(tree)).not.toContain('$2,450.00');
  });

  it('a healthy connection shows the green dot and no Reconnect', () => {
    setConnections([baseConn]);
    const tree = render(<BrokersCard />);
    expect(has(tree, 'broker-status-ok-alpaca')).toBe(true);
    expect(has(tree, 'reconnect-alpaca')).toBe(false);
  });

  it('verify failure shows the server error text', async () => {
    setConnections([baseConn]);
    verifyAsync.mockResolvedValue({ ok: false, error: 'Invalid API key', currency: 'USD' });
    const tree = render(<BrokersCard />);
    await act(async () => {
      await press(tree, 'verify-alpaca');
    });
    expect(text(tree)).toContain('Invalid API key');
  });

  it('verify success shows equity and buying power in the connection currency', async () => {
    setConnections([{ ...baseConn, broker: 'zerodha', isPaper: false, market: 'IN', currency: 'INR' }]);
    verifyAsync.mockResolvedValue({ ok: true, equity: 123456.5, buyingPower: 5000, currency: 'INR', error: null });
    const tree = render(<BrokersCard />);
    await act(async () => {
      await press(tree, 'verify-zerodha');
    });
    const out = text(tree);
    expect(out).toContain('₹1,23,456.50');
    expect(out).not.toContain('$');
  });

  it('renders needs_server_config and planned catalog entries disabled', () => {
    setConnections([]);
    bc.useBrokerCatalog.mockReturnValue({
      data: [
        { id: 'alpaca', name: 'Alpaca', market: 'US', currency: 'USD', auth: 'oauth', status: 'available', supportsPaper: true, supportsOptions: true, note: null, missingConfig: [] },
        { id: 'upstox', name: 'Upstox', market: 'IN', currency: 'INR', auth: 'oauth', status: 'needs_server_config', supportsPaper: false, supportsOptions: false, note: null, missingConfig: ['UPSTOX_API_KEY'] },
        { id: 'dhan', name: 'Dhan', market: 'IN', currency: 'INR', auth: 'token', status: 'planned', supportsPaper: false, supportsOptions: false, note: 'Coming later', missingConfig: [] },
      ],
      isError: false,
    });
    const tree = render(<BrokersCard />);
    expect(text(tree)).toContain('UPSTOX_API_KEY');
    expect(byId(tree, 'connect-upstox-disabled').props.disabled).toBe(true);
    expect(text(tree)).toContain('Coming later');
    expect(has(tree, 'connect-zerodha')).toBe(false);
  });

  it('opens the Indian paper account in one tap, then shows its balance in rupees', () => {
    const entry = {
      id: 'nse_paper', name: 'NSE paper', market: 'IN', currency: 'INR', auth: 'none',
      status: 'available', supportsPaper: true, supportsOptions: false, note: 'No broker', missingConfig: [],
    };
    bc.useBrokerCatalog.mockReturnValue({ data: [entry], isError: false });
    setConnections([]);
    const tree = render(<BrokersCard />);
    act(() => void press(tree, 'connect-nse-paper'));
    expect(openNsePaper).toHaveBeenCalledTimes(1);

    const conn = { ...baseConn, broker: 'nse_paper', market: 'IN', currency: 'INR' };
    setConnections([conn]);
    useAccount.mockReturnValue({
      data: {
        status: 'connected', connectionId: 'c1', isPaper: true, currency: 'INR', snapshotPending: false,
        capturedAt: '2026-12-24T06:00:00Z', equity: 1000000, cash: 1000000, buyingPower: 1000000, openPositions: 0,
      },
      refetch,
    });
    const open = render(<BrokersCard />);
    expect(has(open, 'connect-nse-paper')).toBe(false);
    expect(has(open, 'broker-card-nse_paper')).toBe(true);
    expect(useAccount).toHaveBeenLastCalledWith('nse_paper', true);
    expect(text(open)).toContain('₹10,00,000');
  });

  it('sends pasted Groww credentials once and forgets them', async () => {
    setConnections([]);
    const connect = jest.fn((_values: unknown, o: { onSuccess: () => void }) => o.onSuccess());
    bc.useConnectWithCredentials.mockReturnValue({ mutate: connect, isPending: false, isError: false });
    const field = (name: string, required: boolean) => ({
      name, label: name, secret: true, required, helpUrl: 'https://groww.in/trade-api/api-keys',
    });
    bc.useBrokerCatalog.mockReturnValue({
      data: [
        { id: 'groww', name: 'Groww', market: 'IN', currency: 'INR', auth: 'api_key', status: 'available', supportsPaper: true, supportsOptions: false, note: null, missingConfig: [], connectPath: '/api/v1/broker/connect/groww/credentials', fields: [field('api_key', true), field('api_secret', false)] },
      ],
      isError: false,
    });
    const tree = render(<BrokersCard />);
    expect(text(tree)).toContain('no order is sent');
    expect(byId(tree, 'connect-groww').props.disabled).toBe(true);
    expect(byId(tree, 'groww-api_key').props.secureTextEntry).toBe(true);
    act(() => {
      (byId(tree, 'groww-api_key').props.onChangeText as (text: string) => void)('k');
    });
    await act(async () => {
      await press(tree, 'connect-groww');
    });
    expect(connect).toHaveBeenCalledWith({ api_key: 'k' }, expect.anything());
    expect(bc.useConnectWithCredentials).toHaveBeenCalledWith('/api/v1/broker/connect/groww/credentials');
    expect(byId(tree, 'groww-api_key').props.value).toBe('');
  });

  it('real-money consent toggle appears only for non-paper connections', () => {
    setConnections([baseConn]);
    expect(has(render(<BrokersCard />), 'live-consent-alpaca')).toBe(false);
    setConnections([{ ...baseConn, isPaper: false }]);
    expect(has(render(<BrokersCard />), 'live-consent-alpaca')).toBe(true);
  });
});

describe('TradingModeCard', () => {
  const mutate = jest.fn();
  const mode = (over: Record<string, unknown> = {}) =>
    tmHooks.useTradingMode.mockReturnValue({
      data: { mode: 'paper', source: 'admin', locked: false, isAdmin: true, updatedBy: null, updatedAt: null, ...over },
    });

  beforeEach(() => {
    tmHooks.useSetTradingMode.mockReturnValue({ mutate, isPending: false });
  });

  it('renders nothing when the endpoint errors', () => {
    tmHooks.useTradingMode.mockReturnValue({ data: undefined, isError: true });
    expect(render(<TradingModeCard />).toJSON()).toBeNull();
  });

  it('is read-only for non-admins', () => {
    mode({ isAdmin: false });
    const tree = render(<TradingModeCard />);
    expect(text(tree)).toContain('PAPER');
    expect(has(tree, 'trading-mode-readonly')).toBe(true);
    expect(has(tree, 'trading-mode-to-live')).toBe(false);
  });

  it('live switch stays disabled until the phrase matches exactly', () => {
    mode();
    const tree = render(<TradingModeCard />);
    act(() => {
      press(tree, 'trading-mode-to-live');
    });
    expect(byId(tree, 'trading-mode-confirm-live').props.disabled).toBe(true);
    act(() => {
      changeText(tree, 'trading-mode-phrase', 'enable live trading');
    });
    expect(byId(tree, 'trading-mode-confirm-live').props.disabled).toBe(true);
    act(() => {
      changeText(tree, 'trading-mode-phrase', 'ENABLE LIVE TRADING');
    });
    expect(byId(tree, 'trading-mode-confirm-live').props.disabled).toBe(false);
    act(() => {
      press(tree, 'trading-mode-confirm-live');
    });
    expect(mutate).toHaveBeenCalledWith({ mode: 'live', confirm: 'ENABLE LIVE TRADING' }, expect.anything());
  });

  it('is disabled when locked', () => {
    mode({ locked: true });
    const tree = render(<TradingModeCard />);
    expect(byId(tree, 'trading-mode-to-live').props.disabled).toBe(true);
  });
});
