import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type DesktopRoute =
  | { name: 'dashboard' }
  | { name: 'picks' }
  | { name: 'pick'; id: string }
  | { name: 'council'; runId: string; symbol: string }
  | { name: 'positions' }
  | { name: 'strategies' }
  | { name: 'decisions'; id?: string }
  | { name: 'status' }
  | { name: 'review'; decisionId?: string; calibration?: boolean }
  | { name: 'insights'; rule?: string }
  | { name: 'settings' };

/** Sidebar sections (§ the ask). Detail routes map back onto one of these. */
export type SectionId =
  | 'dashboard'
  | 'decisions'
  | 'status'
  | 'picks'
  | 'positions'
  | 'strategies'
  | 'review'
  | 'insights'
  | 'settings';

export const SECTION_LABEL: Record<SectionId, string> = {
  dashboard: 'Journal',
  decisions: 'Ledger',
  status: 'System status',
  picks: 'Approvals',
  positions: 'Portfolio',
  strategies: 'Agents',
  review: 'Review',
  insights: 'Ghost P&L',
  settings: 'Controls',
};

export function sectionOf(route: DesktopRoute): SectionId {
  switch (route.name) {
    case 'pick':
    case 'council':
      return 'picks';
    default:
      return route.name;
  }
}

interface NavValue {
  route: DesktopRoute;
  go: (route: DesktopRoute) => void;
  back: () => void;
  canGoBack: boolean;
}

const NavContext = createContext<NavValue | null>(null);

export function NavProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<DesktopRoute[]>([{ name: 'dashboard' }]);

  const value = useMemo<NavValue>(
    () => ({
      route: stack[stack.length - 1],
      go: (route) =>
        setStack((prev) => {
          // Top-level sections reset the stack; detail routes push onto it.
          const isDetail =
            route.name === 'pick' || route.name === 'council' ||
            (route.name === 'review' && (!!route.decisionId || !!route.calibration)) || (route.name === 'decisions' && !!route.id);
          return isDetail ? [...prev, route] : [route];
        }),
      back: () => setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev)),
      canGoBack: stack.length > 1,
    }),
    [stack],
  );

  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

export function useNav(): NavValue {
  const value = useContext(NavContext);
  if (!value) throw new Error('useNav must be used inside <NavProvider>');
  return value;
}
