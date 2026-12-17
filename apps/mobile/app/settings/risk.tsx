import { AutoApprovePill } from '@/components/AutoApprovePill';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button, Card, cn } from '@app/ui';

import { LIVE_CONFIRM_PHRASE, useSetTradingMode, useTradingMode } from '@/hooks/useTradingMode';
import { DEMO_DISABLED_REASON, useIsDemoSession } from '@/lib/demoSession';

import { detailFromError } from '@/components/settings/errors';
import { Page } from '@/components/settings/Page';

export default function Screen() {
  return (
    <Page title="Trading controls">
      <TradingModeCard />
      <AutoApprovePill permissions />
    </Page>
  );
}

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
