/**
 * The shell is the one place that decides tabs or rail, so what it must NOT
 * wrap matters as much as what it does: sign-in screens and signed-out
 * sessions never get the rail.
 */
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';
import { Text } from 'react-native';
import type { palette } from '@app/ui/tokens';

import { useIsWide } from '@/lib/layout';

import { AppShell, RAIL_ITEMS, railItemFor } from './AppShell';

let mockPathname = '/';
let mockStatus = 'authenticated';

jest.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
  usePathname: () => mockPathname,
}));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => 'Icon' }));
jest.mock('@/lib/layout', () => ({ useIsWide: jest.fn() }));
jest.mock('@/components/ModeBadges', () => ({ ModeBadges: () => null }));
jest.mock('@/hooks/useApprovals', () => ({ usePendingApprovals: () => ({ data: [{}, {}] }) }));
jest.mock('@/components/daybook/style', () => ({
  useInk: () => jest.requireActual<{ palette: typeof palette }>('@app/ui/tokens').palette.light,
  useIsDark: () => false,
}));
jest.mock('@/stores/themeStore', () => ({
  useThemeStore: (select: (s: unknown) => unknown) => select({ setPreference: jest.fn() }),
}));
jest.mock('@/stores/authStore', () => ({
  useAuthStore: (select: (s: unknown) => unknown) =>
    select({ status: mockStatus, user: { email: 'a@b.c' }, signOut: jest.fn() }),
}));

function render(): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <AppShell>
        <Text>screen</Text>
      </AppShell>,
    );
  });
  return tree;
}
const hasRail = (tree: ReactTestRenderer) => tree.root.findAllByProps({ role: 'navigation' }).length > 0;

beforeEach(() => {
  mockPathname = '/';
  mockStatus = 'authenticated';
  jest.mocked(useIsWide).mockReturnValue(true);
});

describe('AppShell', () => {
  it('wraps the routes in a rail when wide and signed in', () => {
    const tree = render();
    expect(hasRail(tree)).toBe(true);
    expect(JSON.stringify(tree.toJSON())).toContain('screen');
    for (const item of RAIL_ITEMS) expect(JSON.stringify(tree.toJSON())).toContain(item.label);
  });

  it('shows the pending approvals count on the Ledger link', () => {
    expect(render().root.findAllByProps({ accessibilityLabel: 'Ledger, 2 pending' }).length).toBeGreaterThan(0);
  });

  it('renders the route alone below the breakpoint', () => {
    jest.mocked(useIsWide).mockReturnValue(false);
    expect(hasRail(render())).toBe(false);
  });

  it('never wraps sign-in routes or a signed-out session', () => {
    mockPathname = '/auth/login';
    expect(hasRail(render())).toBe(false);
    mockPathname = '/';
    mockStatus = 'unauthenticated';
    expect(hasRail(render())).toBe(false);
  });
});

describe('railItemFor', () => {
  it('keeps a detail screen under the section that owns it', () => {
    expect(railItemFor('/')?.label).toBe('Journal');
    expect(railItemFor('/decision/abc')?.label).toBe('Ledger');
    expect(railItemFor('/pick/abc')?.label).toBe('Ledger');
    expect(railItemFor('/council/run-1')?.label).toBe('Ledger');
    expect(railItemFor('/calibration')?.label).toBe('Review');
    expect(railItemFor('/watchlist')?.label).toBe('Settings');
    expect(railItemFor('/nowhere')).toBeUndefined();
  });
});
