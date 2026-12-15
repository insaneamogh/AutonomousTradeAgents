import { BrokerSync } from '@/components/daybook/BrokerSync';
import { AutoApprovePill } from '@/components/AutoApprovePill';
import { MotionReveal } from '@/components/MotionReveal';
import { Paper } from '@/components/daybook/Paper';
import { HeroHeadline, HeroSub } from '@/components/bento';
import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { Button, Card, ErrorState, HapticPressable, Skeleton, Toggle, cn } from '@app/ui';

import { ApiError } from '@/lib/api';
import type {
  BrokerCatalogEntry,
  BrokerConnection,
  VerifyConnectionResult,
} from '@/hooks/useBrokerConnections';
import {
  startAlpacaOAuth,
  startZerodhaConnect,
  useBrokerCatalog,
  useBrokerConnections,
  useRevokeBrokerConnection,
  useSetLiveTradingConsent,
  useVerifyBrokerConnection,
} from '@/hooks/useBrokerConnections';
import { LIVE_CONFIRM_PHRASE, useSetTradingMode, useTradingMode } from '@/hooks/useTradingMode';
import { revokeRegisteredDevice } from '@/hooks/usePushRegistration';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { confirmAction } from '@/lib/dialog';
import { useAuthStore } from '@/stores/authStore';
import { useBiometricStore } from '@/stores/biometricStore';
import { useNotificationsStore } from '@/stores/notificationsStore';
import type { ThemePreference } from '@/stores/themeStore';
import { useThemeStore } from '@/stores/themeStore';

export default function SettingsScreen() {
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView contentContainerClassName="px-5 pb-20 pt-5 gap-4">
        <HeroHeadline>Settings</HeroHeadline>
        <View className="gap-1 overflow-hidden rounded-[22px] p-5">
          <Paper tone="blue" />
          <Text className="font-serif text-[26px] text-text-primary dark:text-text-primary-dark">
            Broker connections
          </Text>
          <HeroSub>Link your accounts, verify access and choose where agents can trade.</HeroSub>
        </View>
        <BrokersCard />
        <SectionLabel>Trading mode</SectionLabel>
        <TradingModeCard />
        <AutoApprovePill permissions />
        <SectionLabel>Appearance</SectionLabel>
        <AppearanceCard />
        <SectionLabel>Agent</SectionLabel>
        <WatchlistCard />
        <PositionsCard />
        <SectionLabel>Notifications</SectionLabel>
        <NotificationsCard />
        <SectionLabel>Security</SectionLabel>
        <SecurityCard />

        <SectionLabel>Account</SectionLabel>
        <AccountCard />
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <Text className="mt-2 font-serif text-[27px] text-text-primary dark:text-text-primary-dark">
      {children}
    </Text>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Appearance — light / dark / system theme override
// ─────────────────────────────────────────────────────────────────────

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function AppearanceCard() {
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);

  return (
    <Card variant="default" className="gap-3">
      <View className="gap-1">
        <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
          Theme
        </Text>
        <Text className="font-sans text-[14px] leading-[19px] text-text-tertiary dark:text-text-tertiary-dark">
          System follows your device. Light and Dark override it everywhere in the app.
        </Text>
      </View>
      <View className="flex-row gap-1 rounded-full bg-bg-surface-muted p-1 dark:bg-bg-surface-muted-dark">
        {THEME_OPTIONS.map((opt) => {
          const active = preference === opt.value;
          return (
            <HapticPressable
              key={opt.value}
              haptic="selection"
              onPress={() => setPreference(opt.value)}
              accessibilityRole="button"
              accessibilityLabel={`Set theme to ${opt.label}`}
              accessibilityState={{ selected: active }}
              testID={`theme-${opt.value}`}
              className={cn(
                'min-h-[44px] flex-1 items-center justify-center rounded-full py-2',
                active && 'bg-bg-surface dark:bg-bg-surface-elevated-dark',
              )}
            >
              <Text
                className={cn(
                  'text-[14px] font-medium',
                  active
                    ? 'text-text-primary dark:text-text-primary-dark'
                    : 'text-text-secondary dark:text-text-secondary-dark',
                )}
              >
                {opt.label}
              </Text>
            </HapticPressable>
          );
        })}
      </View>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Agent — watchlist entry point
// ─────────────────────────────────────────────────────────────────────

function WatchlistCard() {
  const router = useRouter();
  return (
    <Card>
      <View className="flex-row items-center justify-between">
        <View className="flex-1 pr-3">
          <Text className="font-sans text-[15px] font-medium text-text-primary dark:text-text-primary-dark">
            Watchlist
          </Text>
          <Text className="mt-0.5 text-[14px] leading-[19px] text-text-secondary dark:text-text-secondary-dark">
            The symbols the agent evaluates every trading day. Stocks &amp; ETFs only in v1.
          </Text>
        </View>
        <Button
          label="Manage"
          variant="secondary"
          onPress={() => router.push('/watchlist')}
          accessibilityLabel="Manage the agent watchlist"
          testID="manage-watchlist"
        />
      </View>
    </Card>
  );
}

function PositionsCard() {
  const router = useRouter();
  return (
    <Card>
      <View className="flex-row items-center justify-between">
        <View className="flex-1 pr-3">
          <Text className="font-sans text-[15px] font-medium text-text-primary dark:text-text-primary-dark">
            Positions
          </Text>
          <Text className="mt-0.5 text-[14px] leading-[19px] text-text-secondary dark:text-text-secondary-dark">
            Open holdings the agent is managing — see the exit plan or close one yourself.
          </Text>
        </View>
        <Button
          label="View"
          variant="secondary"
          onPress={() => router.push('/positions')}
          accessibilityLabel="View open positions"
          testID="view-positions"
        />
      </View>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Notifications
// ─────────────────────────────────────────────────────────────────────

function NotificationsCard() {
  const permission = useNotificationsStore((s) => s.permission);
  const enabled = useNotificationsStore((s) => s.enabled);
  const setEnabled = useNotificationsStore((s) => s.setEnabled);
  const registeredDeviceId = useNotificationsStore((s) => s.registeredDeviceId);
  const lastError = useNotificationsStore((s) => s.lastError);

  const statusTone: 'gain' | 'warning' | 'neutral' = (() => {
    if (permission === 'granted' && registeredDeviceId) return 'gain';
    if (permission === 'denied' || permission === 'unsupported') return 'warning';
    return 'neutral';
  })();
  const statusLabel: string = (() => {
    if (!enabled) return 'OFF';
    if (permission === 'unsupported') return 'NOT SUPPORTED';
    if (permission === 'denied') return 'BLOCKED';
    if (permission === 'granted' && registeredDeviceId) return 'ACTIVE';
    if (permission === 'granted') return 'REGISTERING…';
    return 'AWAITING PERMISSION';
  })();

  async function onToggle(next: boolean) {
    setEnabled(next);
    if (!next) {
      await revokeRegisteredDevice();
    }
    // When next=true, the usePushRegistration hook in the root layout
    // will re-run on the state change and re-register.
  }

  return (
    <Card variant="default" className="gap-3">
      <View className="flex-row items-center justify-between">
        <View className="flex-1 gap-1 pr-3">
          <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
            Proposal alerts
          </Text>
          <Text className="font-sans text-[14px] leading-[19px] text-text-tertiary dark:text-text-tertiary-dark">
            Get a push when the agent council has a new trade for you to approve.
          </Text>
        </View>
        <Toggle
          value={enabled}
          onValueChange={onToggle}
          accessibilityLabel="Toggle proposal-pending notifications"
          testID="toggle-notifications"
        />
      </View>

      <View className="flex-row items-center gap-2">
        <View
          className={cn(
            'h-2 w-2 rounded-full',
            statusTone === 'gain' && 'bg-gain dark:bg-gain-dark',
            statusTone === 'warning' && 'bg-warning dark:bg-warning-dark',
            statusTone === 'neutral' && 'bg-text-tertiary dark:bg-text-tertiary-dark',
          )}
        />
        <Text className="font-sans text-[13px] font-semibold text-text-secondary dark:text-text-secondary-dark">
          {statusLabel}
        </Text>
      </View>

      {permission === 'denied' && enabled ? (
        <View className="gap-2">
          <Text className="font-sans text-[14px] leading-[19px] text-text-secondary dark:text-text-secondary-dark">
            Notifications are blocked in iOS / Android settings. Open the system settings to grant
            permission.
          </Text>
          <Button
            label="Open system settings"
            variant="secondary"
            onPress={() => Linking.openSettings()}
            accessibilityLabel="Open system settings to grant notification permission"
            testID="open-system-settings"
          />
        </View>
      ) : null}

      {lastError ? (
        <Text className="font-sans text-[14px] leading-[19px] text-danger dark:text-danger-dark">
          {lastError}
        </Text>
      ) : null}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Brokers — Alpaca (OAuth deep-link) + Zerodha (browser-completed).
// ─────────────────────────────────────────────────────────────────────

function detailFromError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return typeof err.body === 'object' && err.body && 'detail' in err.body
      ? String(err.body.detail)
      : err.message;
  }
  return fallback;
}

/** `$1,204.50` / `₹1,20,450.00` in the amount's own currency. */
export function formatMoney(
  value: number | null | undefined,
  currency: 'USD' | 'INR' = 'USD',
  digits = 2,
): string {
  if (value == null || Number.isNaN(value)) return '—';
  return value.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

// ─────────────────────────────────────────────────────────────────────
// Trading mode — global paper / live switch (admin only).
// ─────────────────────────────────────────────────────────────────────

export function TradingModeCard() {
  const query = useTradingMode();
  const setMode = useSetTradingMode();
  const isDemo = useIsDemoSession();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Endpoint missing or failed: render nothing rather than something broken.
  if (!query.data) return null;
  const tm = query.data;
  const live = tm.mode === 'live';
  const canChange = tm.isAdmin && !tm.locked && !isDemo;
  const phraseOk = phrase === LIVE_CONFIRM_PHRASE;

  const submit = (mode: 'paper' | 'live') => {
    setError(null);
    setMode.mutate(mode === 'live' ? { mode, confirm: phrase } : { mode }, {
      onSuccess: () => {
        setConfirming(false);
        setPhrase('');
      },
      onError: (err) => {
        const status = (err as { status?: number } | null)?.status;
        const fallback =
          status === 403
            ? 'Only an administrator can change the trading mode.'
            : status === 409
              ? 'The server environment locks the trading mode.'
              : status === 400
                ? 'The confirmation phrase was not accepted.'
                : "Couldn't change the trading mode.";
        setError(detailFromError(err, fallback));
      },
    });
  };

  return (
    <Card variant="default" className="gap-3" testID="trading-mode-card">
      <View className="flex-row items-center justify-between">
        <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
          Trading mode
        </Text>
        <View
          className={cn(
            'rounded-full border px-2.5 py-0.5',
            live ? 'border-loss dark:border-loss-dark' : 'border-gain dark:border-gain-dark',
          )}
          accessibilityLabel={`Trading mode is ${live ? 'live' : 'paper'}`}
          testID="trading-mode-badge"
        >
          <Text
            className={cn(
              'text-[13px] font-semibold',
              live ? 'text-loss dark:text-loss-dark' : 'text-gain dark:text-gain-dark',
            )}
          >
            {live ? 'LIVE' : 'PAPER'}
          </Text>
        </View>
      </View>

      {tm.locked ? (
        <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
          The server environment locks the trading mode; it cannot be changed here.
        </Text>
      ) : !tm.isAdmin ? (
        <Text
          className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark"
          testID="trading-mode-readonly"
        >
          {live
            ? 'The desk is in live mode. Only an administrator can change this.'
            : 'The desk trades on paper accounts only. Only an administrator can change this.'}
        </Text>
      ) : null}

      {isDemo && tm.isAdmin ? (
        <Text className="font-sans text-[14px] leading-[19px] text-text-tertiary dark:text-text-tertiary-dark">
          {DEMO_DISABLED_REASON}.
        </Text>
      ) : null}

      {tm.isAdmin && !isDemo ? (
        <Button
          label="Operations"
          variant="secondary"
          onPress={() => router.push('/admin')}
          fullWidth
          accessibilityLabel="Open the administrator operations screen"
          testID="open-admin"
        />
      ) : null}
      {tm.isAdmin ? (
        live ? (
          <Button
            label={setMode.isPending ? 'Switching…' : 'Return to paper'}
            variant="secondary"
            onPress={() => submit('paper')}
            disabled={!canChange || setMode.isPending}
            fullWidth
            accessibilityLabel="Switch the trading mode back to paper"
            testID="trading-mode-to-paper"
          />
        ) : confirming ? (
          <View className="gap-2" accessibilityLabel="Confirm live trading">
            <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
              Live mode sends real orders with real money. Each broker connection still needs its
              own real-money consent. Auto-approve and the options agents stay paper-only.
            </Text>
            <Text className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark">
              Type {LIVE_CONFIRM_PHRASE} to confirm
            </Text>
            <TextInput
              value={phrase}
              onChangeText={setPhrase}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder={LIVE_CONFIRM_PHRASE}
              accessibilityLabel={`Type ${LIVE_CONFIRM_PHRASE} to confirm live trading`}
              testID="trading-mode-phrase"
              className="min-h-[44px] rounded-lg border border-hairline px-3 text-[14px] text-text-primary dark:border-hairline-dark dark:text-text-primary-dark"
            />
            <Button
              label={setMode.isPending ? 'Switching…' : 'Switch to LIVE'}
              variant="destructive"
              onPress={() => submit('live')}
              disabled={!canChange || !phraseOk || setMode.isPending}
              fullWidth
              accessibilityLabel="Confirm switching the trading mode to live"
              testID="trading-mode-confirm-live"
            />
            <Button
              label="Cancel"
              variant="secondary"
              onPress={() => {
                setConfirming(false);
                setPhrase('');
                setError(null);
              }}
              fullWidth
              accessibilityLabel="Cancel switching to live"
              testID="trading-mode-cancel"
            />
          </View>
        ) : (
          <Button
            label="Switch to live…"
            variant="destructive"
            onPress={() => setConfirming(true)}
            disabled={!canChange}
            fullWidth
            accessibilityLabel={`Switch the trading mode to live${isDemo ? ` — ${DEMO_DISABLED_REASON}` : ''}`}
            testID="trading-mode-to-live"
          />
        )
      ) : null}

      {error ? (
        <Text
          className="font-sans text-[14px] leading-[21px] text-danger dark:text-danger-dark"
          testID="trading-mode-error"
        >
          {error}
        </Text>
      ) : null}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Brokers
// ─────────────────────────────────────────────────────────────────────

/** Used when /broker/catalog is unreachable: today's two cards. */
const FALLBACK_CATALOG: BrokerCatalogEntry[] = [
  {
    id: 'alpaca',
    name: 'Alpaca',
    market: 'US',
    currency: 'USD',
    auth: 'oauth',
    status: 'available',
    supportsPaper: true,
    supportsOptions: true,
    note: null,
    missingConfig: [],
  },
  {
    id: 'zerodha',
    name: 'Zerodha',
    market: 'IN',
    currency: 'INR',
    auth: 'kite',
    status: 'available',
    supportsPaper: false,
    supportsOptions: false,
    note: null,
    missingConfig: [],
  },
];

export function BrokersCard() {
  const { data, isLoading, isError, refetch } = useBrokerConnections();
  const catalogQuery = useBrokerCatalog();
  const [connectError, setConnectError] = useState<string | null>(null);
  const [pendingState, setPendingState] = useState<string | null>(null);
  const [zerodhaPending, setZerodhaPending] = useState(false);
  const waiting = Boolean(pendingState) || zerodhaPending;

  // The user may back out of the browser without finishing. When the app
  // comes back to the foreground, stop waiting and re-read the connections:
  // if the login did complete, the new connection shows up on its own.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      if (waiting) {
        setPendingState(null);
        setZerodhaPending(false);
        void refetch();
      }
    });
    return () => sub.remove();
  }, [waiting, refetch]);

  async function onConnect(isPaper: boolean) {
    setConnectError(null);
    try {
      // A browser cannot catch the autotrader:// deep link, so on web the
      // server hands back its own HTTPS landing page as the redirect.
      const started = await startAlpacaOAuth(isPaper, Platform.OS === 'web' ? 'web' : undefined);
      // oauthNotConfigured: Alpaca's own page would reject the placeholder
      // client id with a generic error, so show the server's warning instead.
      if (started.oauthNotConfigured) {
        setConnectError(started.devWarning ?? 'Alpaca OAuth is not configured on this server.');
        return;
      }
      setPendingState(started.state);
      const canOpen = await Linking.canOpenURL(started.authorizeUrl);
      if (!canOpen) {
        setConnectError("Couldn't open the broker authorization page.");
        setPendingState(null);
        return;
      }
      await Linking.openURL(started.authorizeUrl);
    } catch (err) {
      setConnectError(detailFromError(err, "Couldn't start the OAuth flow."));
      setPendingState(null);
    }
  }

  async function onConnectZerodha() {
    setConnectError(null);
    try {
      const started = await startZerodhaConnect();
      setZerodhaPending(true);
      // Kite completes the connection on the API's redirect page — the app
      // just opens the login URL and refreshes the list when the user is back.
      await Linking.openURL(started.loginUrl);
    } catch (err) {
      setConnectError(detailFromError(err, "Couldn't start the Zerodha connect flow."));
      setZerodhaPending(false);
    }
  }

  if (isLoading) {
    return (
      <Card variant="default" className="gap-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-11 w-full" />
      </Card>
    );
  }

  if (isError) {
    return (
      <Card variant="default">
        <ErrorState
          title="Couldn't load brokers"
          description="The agent server isn't reachable. Try again in a moment."
          onRetry={() => refetch()}
        />
      </Card>
    );
  }

  const catalog =
    catalogQuery.data && catalogQuery.data.length > 0 ? catalogQuery.data : FALLBACK_CATALOG;
  const connections = data ?? [];

  const renderEntry = (entry: BrokerCatalogEntry) => {
    const active = connections.find((c) => c.broker === entry.id && c.status !== 'revoked');
    const isAlpaca = entry.id === 'alpaca';
    const isZerodha = entry.id === 'zerodha';

    if (entry.status === 'planned') {
      return (
        <Card
          key={entry.id}
          variant="inset"
          className="gap-0.5 opacity-70"
          testID={`broker-planned-${entry.id}`}
        >
          <Text className="font-sans text-[14px] font-semibold text-text-secondary dark:text-text-secondary-dark">
            {entry.name} · {entry.market} · planned
          </Text>
          {entry.note ? (
            <Text className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark">
              {entry.note}
            </Text>
          ) : null}
        </Card>
      );
    }

    if (entry.status === 'needs_server_config') {
      return (
        <Card
          key={entry.id}
          variant="default"
          className="gap-2 opacity-70"
          testID={`broker-needs-config-${entry.id}`}
        >
          <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
            Connect {entry.name}
          </Text>
          <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
            Not set up on this server yet.
            {entry.missingConfig.length > 0 ? ` Missing: ${entry.missingConfig.join(', ')}.` : ''}
            {entry.note ? ` ${entry.note}` : ''}
          </Text>
          <Button
            label={`Connect ${entry.name}`}
            onPress={() => undefined}
            disabled
            fullWidth
            accessibilityLabel={`Connect ${entry.name} — needs server configuration`}
            testID={`connect-${entry.id}-disabled`}
          />
        </Card>
      );
    }

    // available
    if (!isAlpaca && !isZerodha) {
      return (
        <Card
          key={entry.id}
          variant="inset"
          className="gap-0.5"
          testID={`broker-nophone-${entry.id}`}
        >
          <Text className="font-sans text-[14px] font-semibold text-text-secondary dark:text-text-secondary-dark">
            {entry.name} · {entry.market}
          </Text>
          <Text className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark">
            {entry.note ?? 'Connecting this broker is not supported in the app yet.'}
          </Text>
        </Card>
      );
    }

    if (active) {
      return (
        <ConnectedBrokerCard
          key={entry.id}
          connection={active}
          onReconnect={isAlpaca ? () => onConnect(active.isPaper) : onConnectZerodha}
          reconnectBusy={isAlpaca ? Boolean(pendingState) : zerodhaPending}
        />
      );
    }

    if (isAlpaca) {
      return (
        <Card key={entry.id} variant="default" className="gap-3">
          <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
            Connect Alpaca
          </Text>
          <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
            Link your Alpaca account so the agent can read positions and (with your approval per
            trade) place orders. Paper-only in Phase 3 - live is gated on the paper-validation
            phase.
          </Text>
          <Button
            label={pendingState ? 'Waiting for browser…' : 'Connect Alpaca paper'}
            onPress={() => onConnect(true)}
            disabled={Boolean(pendingState)}
            fullWidth
            accessibilityLabel="Connect Alpaca paper account"
            testID="connect-alpaca-paper"
          />
          {pendingState ? (
            <Button
              label="Cancel"
              variant="secondary"
              onPress={() => setPendingState(null)}
              fullWidth
              accessibilityLabel="Cancel the Alpaca connection"
              testID="cancel-alpaca-pending"
            />
          ) : null}
        </Card>
      );
    }

    return (
      <Card key={entry.id} variant="default" className="gap-3">
        <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
          Connect Zerodha
        </Text>
        <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
          Log in at Kite in the browser; the connection completes there. Kite tokens expire daily
          around 6:00 IST, so you reconnect each trading day. Live account - orders stay blocked
          until live trading is enabled on the server.
        </Text>
        <Button
          label={zerodhaPending ? 'Finish login in browser, then refresh' : 'Connect Zerodha'}
          onPress={onConnectZerodha}
          disabled={zerodhaPending}
          fullWidth
          accessibilityLabel="Connect Zerodha Kite account"
          testID="connect-zerodha"
        />
        {zerodhaPending ? (
          <Button
            label="I've logged in - refresh"
            variant="secondary"
            onPress={() => {
              setZerodhaPending(false);
              void refetch();
            }}
            fullWidth
            accessibilityLabel="Refresh broker connections after Zerodha login"
            testID="refresh-after-zerodha"
          />
        ) : null}
      </Card>
    );
  };

  return (
    <View className="gap-3">
      {catalog.map(renderEntry)}

      {connectError ? (
        <Text className="font-sans text-[14px] leading-[21px] text-danger dark:text-danger-dark">
          {connectError}
        </Text>
      ) : null}

      {connections
        .filter((c) => c.status === 'revoked')
        .map((c) => (
          <RevokedBrokerCard key={c.id} connection={c} />
        ))}
    </View>
  );
}

function brokerLabel(connection: BrokerConnection): string {
  const name = connection.broker === 'zerodha' ? 'Zerodha' : 'Alpaca';
  return `${name} ${connection.isPaper ? 'paper' : 'live'}`;
}

/** `Connected since Aug 26, 2026` — an absolute date, deliberately not a
 * relative "6d ago": the whole reason this line exists is to answer "is
 * this a fresh account?" concretely, and a relative string still asks the
 * reader to do the subtraction that produces that exact confusion. */
function connectedSince(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `Connected since ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

type VerifyOutcome = { kind: 'ok' | 'fail'; text: string };

function verifyOutcome(r: VerifyConnectionResult): VerifyOutcome {
  if (!r.ok) return { kind: 'fail', text: r.error || 'Verification failed.' };
  return {
    kind: 'ok',
    text: `Verified · equity ${formatMoney(r.equity, r.currency)} · buying power ${formatMoney(r.buyingPower, r.currency)}`,
  };
}

function ConnectedBrokerCard({
  connection,
  onReconnect,
  reconnectBusy,
}: {
  connection: BrokerConnection;
  onReconnect: () => void;
  reconnectBusy: boolean;
}) {
  const revoke = useRevokeBrokerConnection();
  const verify = useVerifyBrokerConnection();
  const consent = useSetLiveTradingConsent();
  const [verification, setVerification] = useState<{ session: string; outcome: VerifyOutcome } | null>(null);
  const [consentError, setConsentError] = useState<string | null>(null);
  const isEnvLinked = connection.connectionSource === 'environment';
  const isDemo = useIsDemoSession();
  const expired = connection.needsReconnect || connection.status === 'expired';
  const [reconnectStartedAt, setReconnectStartedAt] = useState<number>();

  const session = `${connection.id}:${connection.tokenExpiresAt ?? ''}`;
  const outcome = verification?.session === session ? verification.outcome : null;
  const runVerify = async () => {
    setVerification(null);
    try {
      setVerification({ session, outcome: verifyOutcome(await verify.mutateAsync(connection.id)) });
    } catch (err) {
      setVerification({ session, outcome: { kind: 'fail', text: detailFromError(err, 'Verification failed.') } });
    }
  };

  const setConsent = (enabled: boolean) => {
    setConsentError(null);
    consent.mutate(
      { connectionId: connection.id, enabled },
      { onError: (err) => setConsentError(detailFromError(err, "Couldn't update consent.")) },
    );
  };

  const onConsentToggle = async (next: boolean) => {
    if (!next) {
      setConsent(false);
      return;
    }
    const ok = await confirmAction({
      title: `Allow real-money trading on ${brokerLabel(connection)}?`,
      message:
        'Orders approved on this connection will use real money. The agent still proposes and you still approve each trade; auto-approve stays paper-only.',
      confirmLabel: 'Allow real money',
      destructive: true,
    });
    if (ok) setConsent(true);
  };

  const confirmDisconnect = async () => {
    const ok = await confirmAction({
      title: `Disconnect ${brokerLabel(connection)}?`,
      message: isEnvLinked
        ? 'The agent can no longer read positions or place orders for this account. Because it was linked from the server’s own Alpaca keys (not your own login), it will relink automatically the next time the server restarts while those keys stay configured.'
        : 'The agent can no longer read positions or place orders for this account. You can reconnect anytime.',
      confirmLabel: 'Disconnect',
      destructive: true,
    });
    if (ok) revoke.mutate(connection.id);
  };

  return (
    <Card variant="default" className="gap-3" testID={`broker-card-${connection.broker}`}>
      <View className="flex-row items-center justify-between">
        <View className="flex-1 gap-1">
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
              {brokerLabel(connection)}
            </Text>
            {isEnvLinked ? (
              <View
                className={cn(
                  'rounded-full px-2 py-0.5',
                  'border border-hairline dark:border-hairline-dark',
                )}
              >
                <Text className="font-sans text-[12px] text-text-secondary dark:text-text-secondary-dark">
                  Connected via server configuration
                </Text>
              </View>
            ) : null}
          </View>
          {connection.accountNumber ? (
            <Text
              className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {connection.accountNumber}
            </Text>
          ) : null}
          <Text className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark">
            {connectedSince(connection.createdAt)}
          </Text>
        </View>
        {expired ? (
          <View
            className="rounded-full border border-warning px-2 py-0.5 dark:border-warning-dark"
            accessibilityLabel="Session expired"
            testID={`broker-status-expired-${connection.broker}`}
          >
            <Text className="font-sans text-[12px] font-semibold text-warning dark:text-warning-dark">
              Session expired
            </Text>
          </View>
        ) : (
          <View
            className="h-2 w-2 rounded-full bg-gain dark:bg-gain-dark"
            testID={`broker-status-ok-${connection.broker}`}
          />
        )}
      </View>

      <BrokerSync connection={connection} reconnectStartedAt={reconnectStartedAt} />
      {expired ? (
        <MotionReveal>
          <View className="gap-2">
          <Text className="font-sans text-[14px] leading-[21px] text-warning dark:text-warning-dark">
            {connection.broker === 'zerodha'
              ? 'Kite tokens expire daily. Reconnect to refresh balances and positions.'
              : 'This session expired. Reconnect to refresh balances and positions.'}
          </Text>
          <Button
            label={reconnectBusy ? 'Waiting for browser…' : 'Reconnect'}
            onPress={() => {
              setVerification(null);
              setReconnectStartedAt(Date.now());
              onReconnect();
            }}
            disabled={reconnectBusy || isDemo}
            fullWidth
            accessibilityLabel={`Reconnect ${brokerLabel(connection)}${isDemo ? ` — ${DEMO_DISABLED_REASON}` : ''}`}
            testID={`reconnect-${connection.broker}`}
          />
          </View>
        </MotionReveal>
      ) : null}

      {!expired ? <Button
        label={verify.isPending ? 'Verifying…' : 'Verify connection'}
        variant="secondary"
        onPress={runVerify}
        disabled={verify.isPending}
        fullWidth
        accessibilityLabel={`Verify the ${brokerLabel(connection)} connection`}
        testID={`verify-${connection.broker}`}
      /> : null}
      {!expired && outcome ? (
        <Text
          className={cn(
            'text-[14px] leading-[21px]',
            outcome.kind === 'ok'
              ? 'text-gain dark:text-gain-dark'
              : 'text-danger dark:text-danger-dark',
          )}
          accessibilityLiveRegion="polite"
          testID={`verify-result-${connection.broker}`}
        >
          {outcome.text}
        </Text>
      ) : null}

      {!expired && !connection.isPaper ? (
        <View className="gap-1">
          <View className="flex-row items-center justify-between gap-3">
            <Text className="flex-1 text-[14px] text-text-primary dark:text-text-primary-dark">
              Real-money consent
            </Text>
            <Toggle
              value={connection.liveTradingConsent}
              onValueChange={(next) => void onConsentToggle(next)}
              disabled={consent.isPending || isDemo}
              accessibilityLabel={`Real-money consent for ${brokerLabel(connection)}: ${connection.liveTradingConsent ? 'on' : 'off'}`}
              testID={`live-consent-${connection.broker}`}
            />
          </View>
          {consentError ? (
            <Text className="font-sans text-[14px] text-danger dark:text-danger-dark">
              {consentError}
            </Text>
          ) : null}
        </View>
      ) : null}

      <Button
        label={revoke.isPending ? 'Disconnecting…' : 'Disconnect'}
        onPress={() => void confirmDisconnect()}
        variant="destructive"
        disabled={revoke.isPending || isDemo}
        accessibilityLabel={`Disconnect ${brokerLabel(connection)}${isDemo ? ` — ${DEMO_DISABLED_REASON}` : ''}`}
        testID={`disconnect-${connection.broker}`}
      />
      {isDemo ? (
        <Text className="font-sans text-[14px] leading-[19px] text-text-tertiary dark:text-text-tertiary-dark">
          {DEMO_DISABLED_REASON}.
        </Text>
      ) : isEnvLinked ? (
        <Text className="font-sans text-[14px] leading-[19px] text-text-tertiary dark:text-text-tertiary-dark">
          Will relink automatically while the server has Alpaca keys configured.
        </Text>
      ) : null}
    </Card>
  );
}

function RevokedBrokerCard({ connection }: { connection: BrokerConnection }) {
  return (
    <Card variant="inset" className="gap-1">
      <Text className="font-sans text-[14px] font-semibold text-text-secondary dark:text-text-secondary-dark">
        {brokerLabel(connection)} - revoked
      </Text>
      <Text className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark">
        Reconnect anytime above.
      </Text>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Security — biometric toggle
// ─────────────────────────────────────────────────────────────────────

function SecurityCard() {
  const requireOnLaunch = useBiometricStore((s) => s.requireOnLaunch);
  const setRequireOnLaunch = useBiometricStore((s) => s.setRequireOnLaunch);
  const [confirmingOff, setConfirmingOff] = useState(false);

  function onToggle(next: boolean) {
    if (!next) {
      // Disabling biometric is sensitive — PLAN.md §3 requires an
      // explicit confirmation. We expand the card to ask first.
      setConfirmingOff(true);
      return;
    }
    setRequireOnLaunch(true);
    setConfirmingOff(false);
  }

  function confirmDisable() {
    setRequireOnLaunch(false);
    setConfirmingOff(false);
  }

  return (
    <Card variant="default" className="gap-3">
      <View className="flex-row items-center justify-between">
        <View className="flex-1 gap-1 pr-3">
          <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
            Require Face ID on launch
          </Text>
          <Text className="font-sans text-[14px] leading-[19px] text-text-tertiary dark:text-text-tertiary-dark">
            Re-locks when you background the app - recommended for any device that holds broker
            access.
          </Text>
        </View>
        <Toggle
          value={requireOnLaunch}
          onValueChange={onToggle}
          accessibilityLabel="Require biometric unlock on launch"
          testID="toggle-biometric"
        />
      </View>

      {confirmingOff ? (
        <View className="gap-2 rounded-md bg-warning/10 px-3 py-3 dark:bg-warning-dark/10">
          <Text className="font-sans text-[14px] font-semibold text-warning dark:text-warning-dark">
            Disable biometric?
          </Text>
          <Text className="font-sans text-[14px] leading-[19px] text-text-secondary dark:text-text-secondary-dark">
            Anyone who can unlock your phone will be able to see open positions and approve trades.
            The session refresh token is still encrypted at rest, but the in-app gate is gone.
          </Text>
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button
                label="Keep enabled"
                variant="secondary"
                onPress={() => setConfirmingOff(false)}
                fullWidth
                accessibilityLabel="Keep biometric enabled"
              />
            </View>
            <View className="flex-1">
              <Button
                label="Disable"
                variant="destructive"
                onPress={confirmDisable}
                fullWidth
                accessibilityLabel="Confirm disabling biometric"
                testID="confirm-biometric-off"
              />
            </View>
          </View>
        </View>
      ) : null}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Account
// ─────────────────────────────────────────────────────────────────────

function AccountCard() {
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const [signingOut, setSigningOut] = useState(false);

  if (!user) return null;

  return (
    <Card variant="default" className="gap-3">
      <View className="gap-1">
        <Text className="font-sans text-[13px] font-semibold text-text-secondary dark:text-text-secondary-dark">
          Signed in as
        </Text>
        <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
          {user.email}
        </Text>
      </View>
      <Button
        label={signingOut ? 'Signing out…' : 'Sign out'}
        onPress={async () => {
          setSigningOut(true);
          try {
            await signOut();
          } finally {
            setSigningOut(false);
          }
        }}
        variant="destructive"
        disabled={signingOut}
        fullWidth
        accessibilityLabel="Sign out"
        testID="sign-out"
      />
    </Card>
  );
}
