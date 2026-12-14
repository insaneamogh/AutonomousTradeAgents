import { TradingProtection } from './TradingProtection';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useColorScheme } from 'nativewind';

import { usePendingApprovals } from '@/hooks/useApprovals';
import { useAccount } from '@/hooks/useAccount';
import { useTradingMode } from '@/hooks/useTradingMode';
import { useThemeStore } from '@/stores/themeStore';
import { useAuthStore } from '@/stores/authStore';

import {
  IconDashboard,
  IconLedger,
  IconStatus,
  IconDate,
  IconInsights,
  IconLogout,
  IconMoon,
  IconPicks,
  IconPositions,
  IconReview,
  IconSettings,
  IconStrategies,
  IconSun,
} from './icons';
import { Pill, Row } from './primitives';
import { signedPct, money, tone } from './format';
import { displayDailyPnl } from './portfolioPnl';
import { useRegime } from './regime';
import { SECTION_LABEL, sectionOf, useNav } from './nav';
import { useIsCompact } from './viewport';
import type { SectionId } from './nav';

/** The five phone tabs. Everything else is behind the "More" sheet. */
export const TAB_IDS: SectionId[] = ['dashboard', 'picks', 'positions', 'insights', 'settings'];
export const MORE_IDS: SectionId[] = ['strategies','decisions','review','status'];

const NAV = [
  { id: 'dashboard', icon: IconDashboard },
  { id: 'strategies', icon: IconStrategies },
  { id: 'decisions', icon: IconLedger },
  { id: 'picks', icon: IconPicks },
  { id: 'insights', icon: IconInsights },
  { id: 'positions', icon: IconPositions },
  { id: 'review', icon: IconReview },
  { id: 'settings', icon: IconSettings },
  { id: 'status', icon: IconStatus },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { route } = useNav();
  const compact = useIsCompact();

  return (
    <div
      className="pg-root"
      data-pg-theme={isDark ? 'dark' : 'light'}
      data-compact={compact ? 'true' : undefined}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          position: 'relative',
          zIndex: 1,
        }}
      >
        {compact ? <CompactHeader /> : null}
        <div className="pg-body">
          {compact ? null : <Sidebar />}
          <main className="pg-main" key={route.name}>
            {compact ? null : <Header />}
            <div className="pg-main-inner">
              <TradingProtection />
              <div className="pg-fade-up" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--pg-gutter)' }}>{children}</div>
            </div>
          </main>
        </div>
        {compact ? <BottomNav /> : null}
      </div>
    </div>
  );
}

function Header() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const setPreference = useThemeStore((s) => s.setPreference);
  const account = useAccount();
  const tradingMode = useTradingMode();
  const { regime, label, loading } = useRegime();

  const pnl = displayDailyPnl(account.data?.todayPnlPct);

  return (
    <header className="pg-header">
      <Row gap={7} style={{color:'var(--pg-outline)',fontSize:14}}>
        <IconDate size={16} />
        {new Intl.DateTimeFormat('en-US',{weekday:'long',month:'short',day:'numeric'}).format(new Date())}
      </Row>
      <div style={{ flex: 1 }} />

      {loading ? null : (
        <div className="db-regime">
        <Pill tone={regime}>
          <span aria-hidden style={{ fontSize: 9 }}>
            ◆
          </span>
          {label}
        </Pill>
        </div>
      )}

      {account.data?.status === 'connected' ? (
        <Row gap={10}>
          <span className="pg-num db-equity" style={{ fontSize: 15, fontWeight: 500 }}>
            {account.data.snapshotPending ? "Awaiting sync" : money(account.data.equity,account.data.currency)}
          </span>
          {!account.data.snapshotPending && <Pill tone={tone(pnl)}>{signedPct(pnl)}</Pill>}
          <Pill>{account.data.brokerName} · {account.data.isPaper ? 'Paper' : 'LIVE'}</Pill>
          {/* The pill above is the ACCOUNT (paper or live keys). This one is
              the platform switch: when an admin has turned real trading on,
              every screen says so, not just Settings. */}
          {tradingMode.data?.mode === 'live' ? (
            <Pill tone="bear" title="An admin has switched real-money trading on.">
              LIVE TRADING ON
            </Pill>
          ) : null}
        </Row>
      ) : null}

      <button
        type="button"
        className="pg-icon-btn"
        aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
        title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
        onClick={() => setPreference(isDark ? 'light' : 'dark')}
      >
        <span aria-hidden>{isDark ? <IconSun /> : <IconMoon />}</span>
      </button>
    </header>
  );
}

function Mark() {
  return <span className="db-brand"><IconDashboard size={28} />Morrow</span>;
}

function Sidebar() {
  const { route, go } = useNav();
  const active = sectionOf(route);
  const pending = usePendingApprovals();
  const signOut = useAuthStore((s) => s.signOut);
  const email = useAuthStore((s) => s.user?.email ?? '');
  const pendingCount = pending.data?.length ?? 0;

  return (
    <nav className="pg-sidebar" aria-label="Primary">
      <Mark />
      {NAV.map((item) => {
        const Icon = item.icon;
        const isActive = active === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className="pg-sidebar-link"
            data-section={item.id}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => go({ name: item.id })}
          >
            <Icon size={18} />
            {SECTION_LABEL[item.id]}
            {item.id === 'picks' && pendingCount > 0 ? (
              <span className="pg-sidebar-badge" aria-label={`${pendingCount} pending`}>
                {pendingCount}
              </span>
            ) : null}
          </button>
        );
      })}

      <div style={{ flex: 1, minHeight: 24 }} />

      <div className="db-user">
        <span aria-hidden>{email.slice(0,2).toUpperCase()}</span>
        <div className="pg-truncate" title={email}>{email}</div>
      </div>
      <button
        type="button"
        className="pg-sidebar-link"
        onClick={() => void signOut()}
        aria-label="Sign out"
      >
        <IconLogout size={18} />
        Sign out
      </button>
    </nav>
  );
}

/* ── Phone shell (< 768px) ─────────────────────────────────────────── */

/** Title + mode pills + a More button. No equity, no regime: the Home tiles
 * carry those. */
function CompactHeader() {
  const account = useAccount();
  const tradingMode = useTradingMode();
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <header className="pg-header pg-header--compact">
      <Mark />
      <div style={{ flex: 1 }} />
      {account.data?.status === 'connected' ? <Pill>{account.data.isPaper ? 'PAPER' : 'LIVE'}</Pill> : null}
      {tradingMode.data?.mode === 'live' ? <Pill tone="bear">LIVE ON</Pill> : null}
      <button
        type="button"
        className="pg-icon-btn"
        aria-label="More"
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen(true)}
      >
        <span aria-hidden style={{ fontSize: 18, lineHeight: 1 }}>
          ⋯
        </span>
      </button>
      {moreOpen ? <MoreSheet onClose={() => setMoreOpen(false)} /> : null}
    </header>
  );
}

function BottomNav() {
  const { route, go } = useNav();
  const active = sectionOf(route);
  const pending = usePendingApprovals();
  const pendingCount = pending.data?.length ?? 0;

  return (
    <nav className="pg-bottom-nav" aria-label="Primary">
      {TAB_IDS.map((id) => {
        const item = NAV.find((n) => n.id === id);
        if (!item) return null;
        const Icon = item.icon;
        return (
          <button
            key={id}
            type="button"
            className="pg-bottom-tab"
            aria-current={active === id ? 'page' : undefined}
            onClick={() => go({ name: id })}
          >
            <span className="pg-bottom-tab-icon">
              <Icon size={22} />
              {id === 'picks' && pendingCount > 0 ? (
                <span className="pg-bottom-tab-badge" aria-label={`${pendingCount} pending`}>
                  {pendingCount}
                </span>
              ) : null}
            </span>
            <span>{SECTION_LABEL[id]}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** Bottom sheet for everything that is not one of the five tabs. */
function MoreSheet({ onClose }: { onClose: () => void }) {
  const { go } = useNav();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const setPreference = useThemeStore((s) => s.setPreference);
  const signOut = useAuthStore((s) => s.signOut);
  const email = useAuthStore((s) => s.user?.email ?? '');

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="pg-sheet-wrap">
      <button type="button" className="pg-sheet-backdrop" aria-label="Close menu" onClick={onClose} />
      <div className="pg-sheet" role="dialog" aria-modal="true" aria-label="More">
        <span className="label-caps">More</span>
        {MORE_IDS.map((id) => {
          const item = NAV.find((n) => n.id === id);
          if (!item) return null;
          const Icon = item.icon;
          return (
            <button
              key={id}
              type="button"
              className="pg-sidebar-link"
              onClick={() => {
                go({ name: id });
                onClose();
              }}
            >
              <Icon size={18} />
              {SECTION_LABEL[item.id]}
            </button>
          );
        })}
        <button
          type="button"
          className="pg-sidebar-link"
          onClick={() => setPreference(isDark ? 'light' : 'dark')}
        >
          {isDark ? <IconSun size={18} /> : <IconMoon size={18} />}
          {isDark ? 'Light theme' : 'Dark theme'}
        </button>
        <button type="button" className="pg-sidebar-link" onClick={() => void signOut()}>
          <IconLogout size={18} />
          Sign out
        </button>
        <div className="pg-caption pg-truncate" title={email} style={{ padding: '0 16px' }}>
          {email}
        </div>
      </div>
    </div>
  );
}
