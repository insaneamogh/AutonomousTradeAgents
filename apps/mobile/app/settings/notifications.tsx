import { IPhonePush } from '@/components/settings/IPhonePush';
import { Platform, Linking, Text, View } from 'react-native';

import { Button, Card, Toggle, cn } from '@app/ui';

import { revokeRegisteredDevice } from '@/hooks/usePushRegistration';
import { useNotificationsStore } from '@/stores/notificationsStore';

import { Page } from '@/components/settings/Page';

export default function Screen() {
  return (
    <Page title="Notifications">
      {Platform.OS === 'web' ? <IPhonePush /> : <NotificationsCard />}
    </Page>
  );
}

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
