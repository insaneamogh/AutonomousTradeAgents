import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { Card, Button } from '@app/ui';
import { request } from '@/lib/api';

const root = '/api/v1/notifications/iphone';
const worker = '/push-worker.js';

export function IPhonePush() {
  const [state, setState] = useState('Checking this device…');
  const [key, setKey] = useState<Uint8Array<ArrayBuffer>>();
  const [busy, setBusy] = useState(false);
  const [registered, setRegistered] = useState(false);
  const unsupported =
    typeof window === 'undefined' ||
    !window.matchMedia('(display-mode: standalone)').matches ||
    !('PushManager' in window) ||
    !('serviceWorker' in navigator);
  useEffect(() => {
    if (unsupported) return;
    void (async () => {
      const { key: publicKey } = await request<{ key: string }>(root + '/key');
      await navigator.serviceWorker.register(worker);
      const sw = await navigator.serviceWorker.ready;
      const sub = await sw.pushManager.getSubscription();
      setRegistered(!!sub);
      setKey(
        Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) =>
          c.charCodeAt(0),
        ),
      );
      setState(
        sub
          ? 'This phone has a subscription. Send a test to confirm delivery.'
          : 'Paper trade details and P&L may appear on your lock screen. Tap below, then tap Allow.',
      );
    })().catch(() =>
      setState('Push setup is unavailable. Sign in with the paper account owner profile.'),
    );
  }, [unsupported]);
  async function change(enable: boolean) {
    if (!key || busy) return;
    setBusy(true);
    try {
      if (enable && (await Notification.requestPermission()) !== 'granted') {
        setState('Allow alerts in iPhone Settings → Notifications → Morrow.');
        return;
      }
      const sw = await navigator.serviceWorker.ready;
      const current = await sw.pushManager.getSubscription();
      if (enable) {
        const sub =
          current ??
          (await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
        setRegistered(true);
        await request(root + '/register', { method: 'POST', body: sub.toJSON() });
        setState('Apple accepted the test. Check Notification Center for Morrow.');
      } else {
        if (current) {
          await current.unsubscribe();
          await request(root + '/disable', { method: 'POST', body: current.toJSON() });
        }
        setRegistered(false);
        setState('Alerts are off on this iPhone.');
      }
    } catch {
      setState('Could not confirm the change. Check notification permissions and retry.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="gap-3">
      <Text className="font-sans text-[17px] font-semibold text-text-primary dark:text-text-primary-dark">
        iPhone · Paper exits
      </Text>
      <Text className="font-sans text-[15px] text-text-secondary dark:text-text-secondary-dark">
        Alerts include the symbol, entry and exit reasons and P&amp;L. These may appear on your lock
        screen. Turn off alerts before sharing your device.
      </Text>
      <Text
        accessibilityLiveRegion="polite"
        className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark"
      >
        {unsupported
          ? 'On iPhone, open Morrow in Safari. Tap Share → Add to Home Screen, then open the new icon and sign in. Requires iOS 16.4 or newer.'
          : state}
      </Text>
      {key && (
        <Button
          disabled={busy}
          label={registered ? 'Send test notification' : 'Enable alerts & send test'}
          onPress={() => void change(true)}
        />
      )}
      {registered && (
        <Button
          disabled={busy}
          variant="secondary"
          label="Turn off alerts"
          onPress={() => void change(false)}
        />
      )}
    </Card>
  );
}
