import { Paper } from '@/components/daybook/Paper';
import { HeroHeadline, HeroSub } from '@/components/bento';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { Button, Card, HapticPressable, Toggle, cn } from '@app/ui';

import { useAuthStore } from '@/stores/authStore';
import { useBiometricStore } from '@/stores/biometricStore';
import type { ThemePreference } from '@/stores/themeStore';
import { useThemeStore } from '@/stores/themeStore';

export default function SettingsScreen() {
  const router = useRouter();
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView contentContainerClassName="px-5 pb-20 pt-5 gap-4">
        <HeroHeadline>Settings</HeroHeadline>

        <View className="overflow-hidden rounded-[22px] p-5 gap-2">
          <Paper tone="blue" />
          <Text className="font-serif text-[26px] text-text-primary dark:text-text-primary-dark">
            Your trading desk
          </Text>
          <HeroSub>Manage accounts, trading permissions and alerts.</HeroSub>
        </View>
        <Card className="gap-2">
          {(
            [
              ['brokers', 'Broker connections', 'Link accounts and verify access'],
              ['risk', 'Trading controls', 'Paper and live mode, approvals and operations'],
              ['notifications', 'Notifications', 'Proposal alerts and device permissions'],
            ] as const
          ).map(([key, title, hint]) => (
            <HapticPressable
              key={key}
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel={title}
              onPress={() => router.push(`/settings/${key}`)}
              className="flex-row items-center gap-4 py-3"
            >
              <View className="flex-1 gap-1">
                <Text className="font-sans text-[17px] text-text-primary dark:text-text-primary-dark">
                  {title}
                </Text>
                <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
                  {hint}
                </Text>
              </View>
              <Text className="text-[22px] text-text-secondary dark:text-text-secondary-dark">
                ›
              </Text>
            </HapticPressable>
          ))}
        </Card>
        <SectionLabel>Appearance</SectionLabel>
        <AppearanceCard />
        <SectionLabel>Agent</SectionLabel>
        <WatchlistCard />
        <PositionsCard />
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
