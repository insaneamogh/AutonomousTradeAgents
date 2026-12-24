import { BrokerSync } from '@/components/daybook/BrokerSync';
import { MotionReveal } from '@/components/MotionReveal';

import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, Text, View } from 'react-native';

import { Button, Card, ErrorState, Skeleton, Toggle, cn } from '@app/ui';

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
  useOpenNsePaper,
  useRevokeBrokerConnection,
  useSetLiveTradingConsent,
  useVerifyBrokerConnection,
} from '@/hooks/useBrokerConnections';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';
import { confirmAction } from '@/lib/dialog';

import { CredentialsForm } from '@/components/settings/CredentialsForm';
import { detailFromError } from '@/components/settings/errors';
import { Page } from '@/components/settings/Page';

export default function Screen() {
  return (
    <Page title="Broker connections">
      <BrokersCard />
    </Page>
  );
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
  const [reconnecting, setReconnecting] = useState<string | null>(null);
  const waiting = Boolean(pendingState) || zerodhaPending;
  const nsePaper = useOpenNsePaper();
  const isDemo = useIsDemoSession();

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
      const started = await startAlpacaOAuth(isPaper, 'web');
      // oauthNotConfigured: Alpaca's own page would reject the placeholder
      // client id with a generic error, so show the server's warning instead.
      if (started.oauthNotConfigured) {
        setConnectError(started.devWarning ?? 'Alpaca OAuth is not configured on this server.');
        return;
      }
      setPendingState(started.state);
      if (Platform.OS === 'web') {
        window.location.assign(started.authorizeUrl);
        return;
      }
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

    if (!active && entry.status === 'needs_server_config') {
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

    if (entry.fields?.length && (!active || reconnecting === entry.id)) {
      return (
        <Card key={entry.id} variant="default" className="gap-3" testID={`broker-form-${entry.id}`}>
          <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
            Connect {entry.name}
          </Text>
          <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
            {entry.supportsPaper
              ? 'Paper mode is on: trades stay in Morrow’s own book at live prices, and no order is sent. '
              : 'Orders stay blocked until live trading is enabled on the server. '}
            {entry.note}
          </Text>
          <CredentialsForm entry={entry} onConnected={() => setReconnecting(null)} />
        </Card>
      );
    }

    if (entry.auth === 'none' && !active) {
      return (
        <Card key={entry.id} variant="default" className="gap-3">
          <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
            Indian paper account
          </Text>
          <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
            {entry.note}.
          </Text>
          <Button
            label={nsePaper.isPending ? 'Opening…' : 'Start with ₹10,00,000 paper money'}
            onPress={() => {
              setConnectError(null);
              nsePaper.mutate(undefined, {
                onError: (err) =>
                  setConnectError(detailFromError(err, "Couldn't open the Indian paper account.")),
              });
            }}
            disabled={nsePaper.isPending || isDemo}
            fullWidth
            accessibilityLabel="Open the Indian paper account"
            testID="connect-nse-paper"
          />
        </Card>
      );
    }

    // available
    if (!isAlpaca && !isZerodha && !entry.fields?.length && !active) {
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
          onReconnect={
            isAlpaca
              ? () => onConnect(active.isPaper)
              : isZerodha
                ? onConnectZerodha
                : () => setReconnecting(entry.id)
          }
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
            Sign in at Alpaca and choose your paper account. Review each order yourself or turn
            on automatic paper trading after connecting.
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

const BROKER_NAMES: Record<string, string> = {
  alpaca: 'Alpaca',
  zerodha: 'Zerodha',
  groww: 'Groww',
  indmoney: 'INDmoney',
  nse_paper: 'NSE',
};

function brokerLabel(connection: BrokerConnection): string {
  const name = BROKER_NAMES[connection.broker] ?? connection.broker;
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
  const [verification, setVerification] = useState<{
    session: string;
    outcome: VerifyOutcome;
  } | null>(null);
  const [consentError, setConsentError] = useState<string | null>(null);
  const isEnvLinked = connection.connectionSource === 'environment';
  const paperDisabled =
    isEnvLinked &&
    connection.broker === 'alpaca' &&
    connection.isPaper &&
    connection.status === 'active' &&
    connection.needsReconnect;
  const warning = paperDisabled ? 'Paper access disabled' : 'Session expired';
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
      setVerification({
        session,
        outcome: { kind: 'fail', text: detailFromError(err, 'Verification failed.') },
      });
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
      message:
        isEnvLinked && !paperDisabled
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
            {isEnvLinked && !paperDisabled ? (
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
          {!expired && (
            <Text className="font-sans text-[14px] text-text-tertiary dark:text-text-tertiary-dark">
              {connectedSince(connection.createdAt)}
            </Text>
          )}
        </View>
        {expired ? (
          <View
            className="rounded-full border border-warning px-2 py-0.5 dark:border-warning-dark"
            accessibilityLabel={warning}
            testID={`broker-status-${paperDisabled ? 'disabled' : 'expired'}-${connection.broker}`}
          >
            <Text className="font-sans text-[12px] font-semibold text-warning dark:text-warning-dark">
              {warning}
            </Text>
          </View>
        ) : (
          <View
            className="h-2 w-2 rounded-full bg-gain dark:bg-gain-dark"
            testID={`broker-status-ok-${connection.broker}`}
          />
        )}
      </View>

      {!paperDisabled && (
        <BrokerSync connection={connection} reconnectStartedAt={reconnectStartedAt} />
      )}
      {expired ? (
        <MotionReveal>
          <View className="gap-2">
            <Text className="font-sans text-[14px] leading-[21px] text-warning dark:text-warning-dark">
              {paperDisabled
                ? 'This server cannot use its Alpaca paper keys. Reconnect through Alpaca to restore balance updates and paper trading.'
                : connection.broker === 'zerodha'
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

      {!expired ? (
        <Button
          label={verify.isPending ? 'Verifying…' : 'Verify connection'}
          variant="secondary"
          onPress={runVerify}
          disabled={verify.isPending}
          fullWidth
          accessibilityLabel={`Verify the ${brokerLabel(connection)} connection`}
          testID={`verify-${connection.broker}`}
        />
      ) : null}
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
      ) : isEnvLinked && !paperDisabled ? (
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
