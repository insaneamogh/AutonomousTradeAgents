import {
  Bell,
  ChevronRight,
  Landmark,
  Layers,
  ListFilter,
  Lock,
  LogOut,
  Moon,
  Palette,
  ShieldCheck,
  Smartphone,
  Sun,
} from 'lucide-react-native';
import { useState, type ComponentType } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { HapticPressable, Toggle } from '@app/ui';

import { HeroHeadline } from '@/components/bento';
import { Paper } from '@/components/daybook/Paper';
import { useInk } from '@/components/daybook/style';
import { useAuthStore } from '@/stores/authStore';
import { useBiometricStore } from '@/stores/biometricStore';
import type { ThemePreference } from '@/stores/themeStore';
import { useThemeStore } from '@/stores/themeStore';

export default function SettingsScreen() {
  const router = useRouter();
  const ink = useInk();

  return (
    <SafeAreaView edges={['top']} style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView contentContainerStyle={styles.page}>
        <HeroHeadline>Settings</HeroHeadline>

        {/* Editorial desk hero card */}
        <View style={[styles.heroCard, { borderColor: ink.hairline }]}>
          <Paper tone="blue" />
          <Text style={[styles.heroTitle, { color: ink.textPrimary }]}>Your trading desk</Text>
          <Text style={[styles.heroSub, { color: ink.textSecondary }]}>
            Manage broker access, safety controls, appearance, and account security.
          </Text>
        </View>

        {/* Desk group */}
        <View style={styles.section}>
          <SectionLabel>Desk</SectionLabel>
          <View style={[styles.group, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
            <GroupRow
              icon={Landmark}
              iconColor={ink.accentPrimary}
              iconBg={ink.bgTileInset}
              title="Broker connections"
              hint="Link accounts and verify access"
              onPress={() => router.push('/settings/brokers')}
            />
            <GroupDivider />
            <GroupRow
              icon={ShieldCheck}
              iconColor={ink.mint}
              iconBg={ink.mintSubtle}
              title="Trading controls"
              hint="Paper & live mode, approvals, and operations"
              onPress={() => router.push('/settings/risk')}
            />
            <GroupDivider />
            <GroupRow
              icon={Bell}
              iconColor={ink.warning}
              iconBg={ink.warningSubtle}
              title="Notifications"
              hint="Proposal alerts and device permissions"
              onPress={() => router.push('/settings/notifications')}
            />
          </View>
        </View>

        {/* Appearance group */}
        <View style={styles.section}>
          <SectionLabel>Appearance</SectionLabel>
          <AppearanceCard />
        </View>

        {/* Agent group */}
        <View style={styles.section}>
          <SectionLabel>Agent</SectionLabel>
          <View style={[styles.group, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
            <GroupRow
              icon={ListFilter}
              iconColor={ink.accentPrimary}
              iconBg={ink.bgTileInset}
              title="Watchlist"
              hint="US stocks & ETFs evaluated on Alpaca"
              trailing="Manage"
              onPress={() => router.push('/watchlist')}
              accessibilityLabel="Manage the agent watchlist"
              testID="manage-watchlist"
            />
            <GroupDivider />
            <GroupRow
              icon={Layers}
              iconColor={ink.accentPrimary}
              iconBg={ink.bgTileInset}
              title="Positions"
              hint="Open holdings, exit plans, and manual closes"
              trailing="View"
              onPress={() => router.push('/positions')}
              accessibilityLabel="View open positions"
              testID="view-positions"
            />
          </View>
        </View>

        {/* Security group */}
        <View style={styles.section}>
          <SectionLabel>Security</SectionLabel>
          <SecurityCard />
        </View>

        {/* Account group */}
        <AccountSection />
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionLabel({ children }: { children: string }) {
  const ink = useInk();
  return <Text style={[styles.sectionLabel, { color: ink.textTertiary }]}>{children}</Text>;
}

function GroupDivider() {
  const ink = useInk();
  return <View style={[styles.divider, { backgroundColor: ink.hairline }]} />;
}

function GroupRow({
  icon: Icon,
  iconColor,
  iconBg,
  title,
  hint,
  trailing,
  onPress,
  accessibilityLabel,
  testID,
}: {
  icon: ComponentType<{ size?: number; color?: string }>;
  iconColor: string;
  iconBg: string;
  title: string;
  hint: string;
  trailing?: string;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const ink = useInk();
  return (
    <HapticPressable
      haptic="selection"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? ink.bgTileInset : 'transparent' },
      ]}
    >
      <View style={[styles.iconBadge, { backgroundColor: iconBg }]}>
        <Icon size={17} color={iconColor} />
      </View>
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, { color: ink.textPrimary }]}>{title}</Text>
        <Text style={[styles.rowHint, { color: ink.textSecondary }]}>{hint}</Text>
      </View>
      <View style={styles.rowTrailing}>
        {trailing ? (
          <Text style={[styles.trailingText, { color: ink.textTertiary }]}>{trailing}</Text>
        ) : null}
        <ChevronRight size={18} color={ink.textTertiary} />
      </View>
    </HapticPressable>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Appearance — light / dark / system theme override
// ─────────────────────────────────────────────────────────────────────

const THEME_OPTIONS: {
  value: ThemePreference;
  label: string;
  icon: ComponentType<{ size?: number; color?: string }>;
}[] = [
  { value: 'system', label: 'System', icon: Smartphone },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

function AppearanceCard() {
  const ink = useInk();
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);

  return (
    <View
      style={[styles.group, styles.cardPad, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
    >
      <View style={styles.cardHeader}>
        <View style={[styles.iconBadge, { backgroundColor: ink.bgTileInset }]}>
          <Palette size={17} color={ink.accentPrimary} />
        </View>
        <View style={styles.rowText}>
          <Text style={[styles.rowTitle, { color: ink.textPrimary }]}>Theme</Text>
          <Text style={[styles.rowHint, { color: ink.textSecondary }]}>
            System follows your device. Light and Dark apply everywhere.
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.segmentedTrack,
          { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
        ]}
      >
        {THEME_OPTIONS.map((opt) => {
          const active = preference === opt.value;
          const Icon = opt.icon;
          return (
            <HapticPressable
              key={opt.value}
              haptic="selection"
              onPress={() => setPreference(opt.value)}
              accessibilityRole="button"
              accessibilityLabel={`Set theme to ${opt.label}`}
              accessibilityState={{ selected: active }}
              testID={`theme-${opt.value}`}
              style={[
                styles.segment,
                active && styles.segmentActive,
                active && {
                  backgroundColor: ink.bgTile,
                  borderColor: ink.borderStrong,
                },
              ]}
            >
              <Icon size={14} color={active ? ink.textPrimary : ink.textTertiary} />
              <Text
                style={[
                  styles.segmentLabel,
                  active ? styles.segmentLabelActive : styles.segmentLabelIdle,
                  { color: active ? ink.textPrimary : ink.textSecondary },
                ]}
              >
                {opt.label}
              </Text>
            </HapticPressable>
          );
        })}
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Security — biometric unlock gate
// ─────────────────────────────────────────────────────────────────────

function SecurityCard() {
  const ink = useInk();
  const requireOnLaunch = useBiometricStore((s) => s.requireOnLaunch);
  const setRequireOnLaunch = useBiometricStore((s) => s.setRequireOnLaunch);
  const [confirmingOff, setConfirmingOff] = useState(false);

  function onToggle(next: boolean) {
    if (!next) {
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
    <View
      style={[styles.group, styles.cardPad, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
    >
      <View style={styles.cardHeader}>
        <View style={[styles.iconBadge, { backgroundColor: ink.bgTileInset }]}>
          <Lock size={17} color={ink.accentPrimary} />
        </View>
        <View style={styles.rowText}>
          <Text style={[styles.rowTitle, { color: ink.textPrimary }]}>
            Require Face ID on launch
          </Text>
          <Text style={[styles.rowHint, { color: ink.textSecondary }]}>
            Re-locks when you background the app. Recommended with broker access.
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
        <View
          style={[
            styles.confirmBox,
            { backgroundColor: ink.warningSubtle, borderColor: ink.warning },
          ]}
        >
          <Text style={[styles.confirmTitle, { color: ink.warning }]}>Disable biometric lock?</Text>
          <Text style={[styles.rowHint, { color: ink.textSecondary }]}>
            Anyone who can unlock your phone can view open positions and approve trades. Your
            refresh token remains encrypted at rest.
          </Text>
          <View style={styles.confirmActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Keep biometric enabled"
              onPress={() => setConfirmingOff(false)}
              style={({ pressed }) => [
                styles.confirmBtn,
                {
                  backgroundColor: ink.bgTile,
                  borderColor: ink.borderStrong,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <Text style={[styles.confirmBtnLabel, { color: ink.textPrimary }]}>
                Keep enabled
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Confirm disabling biometric"
              testID="confirm-biometric-off"
              onPress={confirmDisable}
              style={({ pressed }) => [
                styles.confirmBtn,
                {
                  backgroundColor: ink.roseSubtle,
                  borderColor: ink.rose,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <Text style={[styles.confirmBtnLabel, { color: ink.rose }]}>Disable</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Account — refined profile row + calm sign-out action
// ─────────────────────────────────────────────────────────────────────

function AccountSection() {
  const ink = useInk();
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const [signingOut, setSigningOut] = useState(false);

  if (!user) return null;

  const initial = (user.email?.trim()[0] ?? 'A').toUpperCase();

  return (
    <View style={styles.section}>
      <SectionLabel>Account</SectionLabel>
      <View style={[styles.group, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
        <View style={styles.profileRow}>
          <View style={[styles.avatar, { backgroundColor: ink.bgTileInset, borderColor: ink.hairline }]}>
            <Text style={[styles.avatarInitial, { color: ink.accentPrimary }]}>{initial}</Text>
          </View>
          <View style={styles.rowText}>
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              style={[styles.profileEmail, { color: ink.textPrimary }]}
            >
              {user.email}
            </Text>
            <Text style={[styles.rowHint, { color: ink.textTertiary }]}>Signed in session</Text>
          </View>
        </View>

        <View style={[styles.fullDivider, { backgroundColor: ink.hairline }]} />

        <View style={styles.signOutWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sign out"
            testID="sign-out"
            disabled={signingOut}
            onPress={async () => {
              setSigningOut(true);
              try {
                await signOut();
              } finally {
                setSigningOut(false);
              }
            }}
            style={({ pressed }) => [
              styles.signOutBtn,
              {
                backgroundColor: ink.roseSubtle,
                borderColor: ink.rose,
                opacity: signingOut ? 0.6 : pressed ? 0.8 : 1,
              },
            ]}
          >
            {signingOut ? (
              <ActivityIndicator size="small" color={ink.rose} />
            ) : (
              <LogOut size={16} color={ink.rose} />
            )}
            <Text style={[styles.signOutLabel, { color: ink.rose }]}>
              {signingOut ? 'Signing out…' : 'Sign out'}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1 },
  page: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 96,
    gap: 20,
  },
  heroCard: {
    overflow: 'hidden',
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    gap: 6,
  },
  heroTitle: {
    fontFamily: 'Newsreader',
    fontSize: 27,
    lineHeight: 33,
    letterSpacing: -0.5,
  },
  heroSub: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
  },
  section: { gap: 8 },
  sectionLabel: {
    paddingHorizontal: 6,
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  group: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardPad: {
    padding: 16,
    gap: 14,
  },
  row: {
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  rowHint: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  rowTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  trailingText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontWeight: '500',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 64,
  },
  fullDivider: {
    height: StyleSheet.hairlineWidth,
  },
  segmentedTrack: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  segmentActive: {
    borderWidth: 1,
  },
  segmentLabelActive: {
    fontWeight: '600',
  },
  segmentLabelIdle: {
    fontWeight: '500',
  },
  segmentLabel: {
    fontFamily: 'Figtree',
    fontSize: 13,
  },
  confirmBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  confirmTitle: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 8,
  },
  confirmBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  confirmBtnLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    fontFamily: 'Newsreader',
    fontSize: 20,
    fontWeight: '600',
  },
  profileEmail: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  signOutWrap: {
    padding: 12,
  },
  signOutBtn: {
    minHeight: 46,
    borderRadius: 13,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  signOutLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
  },
});
