/**
 * Biometric gate — sits between the navigator and authenticated screens.
 *
 * Behavior:
 *   - On mount + when ``unlocked=false``, attempts ``LocalAuthentication.
 *     authenticateAsync()``. Success → flip ``unlocked=true`` AND unlock
 *     trading; failure / cancel → stay locked + show a "Try again" button.
 *   - When the app backgrounds + foregrounds, relock so the next
 *     foregrounding reprompts. Matches PLAN.md §3's "explicit
 *     acknowledgement on resume".
 *   - **No hardware / no enrolment → read-only, never a free pass.** This
 *     used to call ``unlock()`` unconditionally, so an attacker holding an
 *     unlocked phone could simply remove the enrolled face/finger and walk
 *     into a fully authenticated trading session. Now the app contents
 *     render (a demo device with flaky enrolment stays usable) but the
 *     trading lock in ``lib/api`` refuses every order-placing call, and a
 *     persistent banner says so.
 *   - **Web is out of scope.** Browsers expose no biometric API, so the
 *     gate passes through on ``Platform.OS === 'web'`` rather than pinning
 *     the web build to read-only forever.
 *   - Repeated failures are counted. After ``MAX_ATTEMPTS`` the prompt
 *     stops re-arming itself; the user has to press "Try again"
 *     deliberately, which kills silent brute-force retry loops.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppStateStatus } from 'react-native';
import { AppState, Platform, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as LocalAuthentication from 'expo-local-authentication';

import { Button } from '@app/ui';

import { setTradingUnlocked } from '@/lib/api';
import { useBiometricStore } from '@/stores/biometricStore';

interface Props {
  children: React.ReactNode;
  /** When false, the gate is a passthrough. Wire to "user is authenticated". */
  enabled: boolean;
}

/** Consecutive failures before we stop auto-prompting. */
const MAX_ATTEMPTS = 5;

const NO_BIOMETRICS_REASON =
  'This device has no enrolled biometrics, so trading actions are disabled. ' +
  'Enrol Face ID / Touch ID (or a device passcode) to approve trades.';

const LOCKED_REASON = 'Unlock with Face ID / Touch ID to approve trades.';

export function BiometricGate({ children, enabled }: Props) {
  const unlocked = useBiometricStore((s) => s.unlocked);
  const unlock = useBiometricStore((s) => s.unlock);
  const lock = useBiometricStore((s) => s.lock);

  const appState = useRef(AppState.currentState);
  const inFlight = useRef(false);
  // "Biometrics are unavailable on this device" — read-only mode, not a
  // lock screen. Distinct from "available but not yet passed".
  const [readOnly, setReadOnly] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);

  const prompt = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      // Web has no biometric API — expo-local-authentication reports "no
      // hardware" on every browser. Treating that as a failed enrolment
      // would put the web build permanently in read-only mode, which is
      // security theatre rather than security: on the web the equivalent
      // control is the OS/browser session, not Face ID. So the gate is
      // NOT APPLICABLE here and we pass through. Native keeps failing
      // closed — that is where a stolen unlocked phone is the real threat.
      if (Platform.OS === 'web') {
        setTradingUnlocked(true);
        unlock();
        return;
      }

      // Hardware probe. expo-local-authentication returns false on simulators
      // and on devices whose enrolment was removed.
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const enrolled = hasHardware ? await LocalAuthentication.isEnrolledAsync() : false;

      if (!hasHardware || !enrolled) {
        // Fail CLOSED for anything that moves money; let the rest render so a
        // device with broken enrolment can still be used to watch positions.
        setTradingUnlocked(false, NO_BIOMETRICS_REASON);
        setReadOnly(true);
        setLastError(null);
        unlock();
        return;
      }

      setReadOnly(false);
      const res = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock Morrow',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false,
        requireConfirmation: false,
      });
      if (res.success) {
        setAttempts(0);
        setLastError(null);
        setTradingUnlocked(true);
        unlock();
        return;
      }
      // Count every non-success and wait for explicit retry (no auto-loop).
      setLastError(res.warning ?? res.error);
      setAttempts((n) => n + 1);
    } finally {
      inFlight.current = false;
    }
  }, [unlock]);

  const retry = useCallback(() => {
    setAttempts(0);
    setLastError(null);
    void prompt();
  }, [prompt]);

  // Initial mount: prompt once when the gate enables while locked. Do NOT
  // re-run when `attempts` increments, or a single failure loops back-to-back.
  useEffect(() => {
    if (!enabled || unlocked) return;
    // Let transient mounts clean up before opening a system prompt.
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled && (Platform.OS === 'web' || appState.current !== 'background')) {
        void prompt();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, unlocked, prompt]);

  // Background → foreground → re-lock + re-prompt.
  //
  // NOT ON WEB. react-native-web's `AppState` is a thin polyfill over the
  // Page Visibility API (`document.visibilitychange`), so switching browser
  // tabs OR switching to a completely different application window both
  // fire it — there is no OS-level "backgrounded" concept to react to here,
  // only "not currently the focused tab". Locking on that would unmount
  // `children` (see the `unlocked` branch below), and `children` is
  // everything below the gate, the whole router and every screen's local
  // state. That reproduced exactly the reported bug: leave a tab for another
  // window, come back, and the app had reset to its first screen. `prompt()` above already treats web as
  // "not applicable" (no biometric API exists in a browser — the real
  // control there is the OS/browser session); this effect has to make the
  // same call for the exact same reason, or that pass-through is undone
  // the moment the tab loses focus.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    function handle(next: AppStateStatus) {
      const prev = appState.current;
      appState.current = next;
      if (!enabled) return;
      // Ignore `inactive` transitions triggered by iOS presenting the
      // Face ID / passcode dialog itself — only lock on true backgrounding.
      if (prev === 'active' && next === 'background') {
        setTradingUnlocked(false, LOCKED_REASON);
        lock();
      }
      // background → active: re-prompt once, unless a prompt is already open.
      if (prev === 'background' && next === 'active' && !inFlight.current) {
        setAttempts(0);
        setLastError(null);
        void prompt();
      }
    }
    const sub = AppState.addEventListener('change', handle);
    return () => sub.remove();
  }, [enabled, prompt, lock]);

  // The gate being disabled (signed out) must not leave trading unlocked.
  useEffect(() => {
    if (!enabled) setTradingUnlocked(false, LOCKED_REASON);
  }, [enabled]);

  // Web has no prompt. Keep the router mounted while session restoration
  // enables the gate, or it discards the URL opened by a notification.
  if (!enabled || Platform.OS === 'web') {
    return <>{children}</>;
  }

  if (unlocked) {
    if (!readOnly) return <>{children}</>;
    // The read-only notice owns the top inset. Measure the remaining
    // navigator area again so screens don't apply it a second time.
    return (
      <View className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
        <SafeAreaView edges={['top']}>
          <ReadOnlyBanner onRetry={retry} />
        </SafeAreaView>
        <SafeAreaProvider>{children}</SafeAreaProvider>
      </View>
    );
  }

  const exhausted = attempts >= MAX_ATTEMPTS;

  return (
    <SafeAreaView className="flex-1 bg-bg-base dark:bg-bg-base-dark">
      <View className="flex-1 items-center justify-center px-6 gap-4">
        <Text className="font-serif text-[29px] text-text-primary dark:text-text-primary-dark">
          Locked
        </Text>
        <Text className="text-center text-[14px] leading-[20px] text-text-secondary dark:text-text-secondary-dark">
          {exhausted
            ? `Too many failed attempts (${attempts}). Tap below to try again.`
            : 'Use Face ID / Touch ID to unlock the app.'}
        </Text>
        {lastError ? (
          <Text className="text-center text-[12px] leading-[18px] text-danger dark:text-danger-dark">
            {lastError}
          </Text>
        ) : null}
        <Button
          label="Try again"
          variant="primary"
          onPress={retry}
          accessibilityLabel="Retry biometric unlock"
          testID="biometric-retry"
        />
      </View>
    </SafeAreaView>
  );
}

/**
 * Persistent, non-dismissable notice that trading is disabled. Uses the
 * ``danger`` token per DESIGN.md — this is a capability the user expects to
 * have and doesn't, so it must not be mistakable for a passing toast.
 */
function ReadOnlyBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <View
      className="flex-row items-center gap-3 bg-danger dark:bg-danger-dark px-4 py-3"
      accessibilityRole="alert"
      accessibilityLabel="Trading disabled: this device has no enrolled biometrics"
    >
      {/* text-white on `danger` matches the Button's destructive label —
          the design system's established on-danger foreground. */}
      <Text className="flex-1 text-[13px] leading-[18px] font-semibold text-white">
        Read-only — no biometrics enrolled. Approvals and orders are disabled.
      </Text>
      <Button
        label="Retry"
        variant="secondary"
        onPress={onRetry}
        accessibilityLabel="Re-check biometric enrolment"
        testID="biometric-readonly-retry"
      />
    </View>
  );
}
