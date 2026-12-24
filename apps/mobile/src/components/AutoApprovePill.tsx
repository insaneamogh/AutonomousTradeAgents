// Auto-approve mode pill (docs/PLAN_AUTO_APPROVE.md) — top-of-Home control.
//
// Shows the account's current entry-approval mode:
//   ASK  — every proposal waits for a human tap. The shipped default.
//   AUTO — the reconciler's sweeper may execute a pending proposal by
//          itself, within the risk limits, on the paper account only.
//
// Arming a real autonomous-trading feature is not a cosmetic switch, so
// turning it ON requires an explicit confirmation naming the actual
// consequence — mirroring CircuitBreakerBanner's "Acknowledge & resume"
// flow. Turning it back OFF (the safe direction) is immediate, the same
// asymmetry the breaker uses (halting needs no confirmation; resuming
// does). Reflects the server's `autoApproveConsent` only — see
// `useSetAutoApproveConsent`'s docstring for why there is no optimistic
// flip here.

import { useMemo, useState } from 'react';
import { Modal, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Zap } from 'lucide-react-native';

import { Button, Card, Toggle, cn } from '@app/ui';

import { useBrokerConnections, useSetAutoApproveConsent } from '@/hooks/useBrokerConnections';
import { notify } from '@/lib/dialog';
import { useIsDemoSession } from '@/lib/demoSession';
import { MotionReveal } from './MotionReveal';
import { Paper } from './daybook/Paper';
import { PressScale } from '@app/ui/press';

export function AutoApprovePill({
  compact = false,
  permissions = false,
}: {
  compact?: boolean;
  permissions?: boolean;
}) {
  const { data: connections } = useBrokerConnections();
  const setConsent = useSetAutoApproveConsent();

  const isDemo = useIsDemoSession();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // Auto-approve is paper-only, hard-coded server-side (plan §2, gate 2 —
  // not configurable) — the active paper Alpaca connection is the one
  // real thing this control can ever act on.
  const connection = useMemo(
    () =>
      (connections ?? []).find(
        (c) => c.broker === 'alpaca' && c.status === 'active' && !c.needsReconnect && c.isPaper,
      ),
    [connections],
  );

  const armed = connection?.autoApproveConsent === true;
  const busy = setConsent.isPending;
  const unavailable = !connection;

  const confirmTurnOn = () => {
    if (!connection) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    setConfirmingId(connection.id);
  };

  const turnOff = () => {
    if (!connection) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setConsent.mutate({ connectionId: connection.id, enabled: false });
  };

  const onPress = () => {
    if (isDemo || busy) return;
    if (unavailable) {
      notify(
        'Connect a broker first',
        'Auto-approve needs an active Alpaca paper connection before it ' +
          'can be armed. Add one from Settings.',
      );
      return;
    }
    if (armed) {
      turnOff();
    } else {
      confirmTurnOn();
    }
  };

  const accessibilityLabel = unavailable
    ? 'Auto-approve unavailable. Connect a broker in Settings first.'
    : armed
      ? 'Auto-approve is on. The agent can open paper trades without your ' +
        'approval, within the risk limits. Double tap to turn off.'
      : 'Auto-approve is off. Every trade waits for your approval. Double ' +
        'tap to turn on autonomous entries.';

  const iconColor = '#FA114F';

  const dialog =
    confirmingId != null ? (
      <Modal transparent visible animationType="none" onRequestClose={() => setConfirmingId(null)}>
        <View
          className="flex-1 items-center justify-center bg-black/60 p-5"
          accessibilityViewIsModal
        >
          <View className="w-full max-w-[416px]">
            <MotionReveal>
              <Card className="gap-3">
                <Text
                  accessibilityRole="header"
                  className="font-serif text-[25px] text-text-primary dark:text-text-primary-dark"
                >
                  Allow automatic entries?
                </Text>
                <Text className="text-[15px] leading-6 text-text-secondary dark:text-text-secondary-dark">
                  Morrow can open Alpaca paper positions without asking each time. Position
                  limits, stops and the daily loss halt still apply.
                </Text>
                <View className="flex-row gap-3">
                  <View className="flex-1">
                    <Button
                      label="No"
                      variant="secondary"
                      onPress={() => setConfirmingId(null)}
                      fullWidth
                    />
                  </View>
                  <View className="flex-1">
                    <Button
                      label="Yes, allow"
                      onPress={() => {
                        if (connection?.id === confirmingId && !armed && !isDemo && !busy) {
                          setConsent.mutate({ connectionId: connection.id, enabled: true });
                        }
                        setConfirmingId(null);
                      }}
                      disabled={connection?.id !== confirmingId || armed || isDemo || busy}
                      fullWidth
                    />
                  </View>
                </View>
              </Card>
            </MotionReveal>
          </View>
        </View>
      </Modal>
    ) : null;

  const saved =
    armed && setConsent.isSuccess && setConsent.variables?.enabled ? (
      <MotionReveal>
        <Text
          accessibilityLiveRegion="polite"
          className="text-[14px] font-semibold text-cta dark:text-cta-dark"
        >
          ✓ Paper consent saved
        </Text>
      </MotionReveal>
    ) : null;

  if (permissions) {
    return (
      <View className="gap-2">
        <View className="gap-3 overflow-hidden rounded-[22px] p-5">
          <Paper />
          <View className="flex-row items-center justify-between gap-2">
            <Text className="font-serif text-[24px] text-text-primary dark:text-text-primary-dark">
              Entry permissions
            </Text>
            <Toggle
              value={armed}
              onValueChange={onPress}
              disabled={unavailable || isDemo || busy}
              accessibilityLabel="Automatic paper entries"
              size="md"
            />
          </View>
          <Text className="text-[14px] text-text-primary dark:text-text-primary-dark">
            {unavailable
              ? 'Connect an Alpaca paper account first.'
              : armed
                ? 'Auto consent on · Alpaca paper'
                : 'Ask first · Alpaca paper'}
          </Text>
        </View>
        {saved}
        {busy ? (
          <Text
            accessibilityLiveRegion="polite"
            className="text-[14px] text-text-secondary dark:text-text-secondary-dark"
          >
            Saving paper consent…
          </Text>
        ) : null}
        {setConsent.isError ? (
          <Text accessibilityLiveRegion="polite" className="text-danger dark:text-danger-dark">
            Could not save paper consent. Try again.
          </Text>
        ) : null}
        {dialog}
      </View>
    );
  }

  return (
    <>
      <PressScale
        onPress={onPress}
        disabled={busy || isDemo}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: busy || isDemo, selected: armed }}
        testID="auto-approve-pill"
        className={cn(
          'min-h-[44px] flex-row items-center justify-center gap-2',
          compact ? 'self-center shrink-0 px-3' : 'self-start px-4',
          'rounded-full border',
          armed
            ? 'border-[#FA114F]/40 bg-[#FFEAF0] dark:border-[#FA114F]/40 dark:bg-[#390C19]'
            : 'border-hairline bg-bg-tile dark:border-hairline-dark dark:bg-bg-tile-dark',
          unavailable && 'opacity-50',
          busy && 'opacity-70',
        )}
      >
        {armed && !busy ? <Zap size={16} strokeWidth={2} color={iconColor} /> : null}
        <Text
          className={cn(
            'text-[13px] font-bold uppercase tracking-[0.6px] leading-[18px]',
            armed ? 'text-[#FA114F]' : 'text-text-secondary dark:text-text-secondary-dark',
          )}
        >
          {busy ? (armed ? 'Turning off…' : 'Arming…') : armed ? 'AUTO' : 'Manual'}
        </Text>
        {!compact && (
          <Text
            className="text-[13px] text-text-tertiary dark:text-text-tertiary-dark"
            numberOfLines={1}
          >
            {armed ? 'agent can enter trades' : 'entries need your tap'}
          </Text>
        )}
        {setConsent.isError ? (
          <Text className="text-[12px] font-medium text-danger dark:text-danger-dark">
            Failed — try again
          </Text>
        ) : null}
      </PressScale>
      {dialog}
    </>
  );
}
