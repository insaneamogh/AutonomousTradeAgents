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
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { Toggle } from '@app/ui';

import { HeroHeadline } from '@/components/bento';
import { IconSquircle, PressScale, SlidingSegmentedControl } from '@/components/daybook';
import { useInk } from '@/components/daybook/style';
import { MotionReveal } from '@/components/MotionReveal';
import { useAuthStore } from '@/stores/authStore';
import { useBiometricStore } from '@/stores/biometricStore';
import type { ThemePreference } from '@/stores/themeStore';
import { useThemeStore } from '@/stores/themeStore';

const ROW_PAD_H = 16;
const ICON_BOX = 36;
const ICON_SIZE = 18;
const ICON_RADIUS = 10;
const ROW_GAP = 14;
const DIVIDER_INSET = ROW_PAD_H + ICON_BOX + ROW_GAP;

export default function SettingsScreen() {
  const router = useRouter();
  const ink = useInk();

  return (
    <SafeAreaView edges={['top']} style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
        <MotionReveal delay={0}>
          <HeroHeadline>Settings</HeroHeadline>
        </MotionReveal>

        {/* Desk group */}
        <MotionReveal delay={50}>
          <View style={styles.section}>
            <SectionLabel>Desk</SectionLabel>
            <View
              style={[styles.group, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
            >
              <GroupRow
                icon={Landmark}
                title="Broker connections"
                hint="Link accounts and verify access"
                onPress={() => router.push('/settings/brokers')}
              />
              <GroupDivider />
              <GroupRow
                icon={ShieldCheck}
                title="Trading controls"
                hint="Paper & live mode, approvals, and operations"
                onPress={() => router.push('/settings/risk')}
              />
              <GroupDivider />
              <GroupRow
                icon={Bell}
                title="Notifications"
                hint="Proposal alerts and device permissions"
                onPress={() => router.push('/settings/notifications')}
              />
            </View>
          </View>
        </MotionReveal>

        {/* Appearance group */}
        <MotionReveal delay={100}>
          <View style={styles.section}>
            <SectionLabel>Appearance</SectionLabel>
            <AppearanceCard />
          </View>
        </MotionReveal>

        {/* Agent group */}
        <MotionReveal delay={150}>
          <View style={styles.section}>
            <SectionLabel>Agent</SectionLabel>
            <View
              style={[styles.group, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
            >
              <GroupRow
                icon={ListFilter}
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
                title="Positions"
                hint="Open holdings, exit plans, and manual closes"
                trailing="View"
                onPress={() => router.push('/positions')}
                accessibilityLabel="View open positions"
                testID="view-positions"
              />
            </View>
          </View>
        </MotionReveal>

        {Platform.OS !== 'web' && (
          <MotionReveal delay={200}>
            <View style={styles.section}>
              <SectionLabel>Security</SectionLabel>
              <SecurityCard />
            </View>
          </MotionReveal>
        )}
        {/* Account group */}
        <AccountSection />
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionLabel({ children }: { children: string }) {
  const ink = useInk();
  return <Text style={[styles.sectionLabel, { color: ink.textSecondary }]}>{children}</Text>;
}

function GroupDivider({ inset = DIVIDER_INSET }: { inset?: number }) {
  const ink = useInk();
  return <View style={[styles.divider, { backgroundColor: ink.hairline, marginLeft: inset }]} />;
}

function GroupRow({
  icon: Icon,
  title,
  hint,
  trailing,
  onPress,
  accessibilityLabel,
  testID,
}: {
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  title: string;
  hint: string;
  trailing?: string;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const ink = useInk();

  return (
    <PressScale
      haptic="selection"
      scaleTo={0.985}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      testID={testID}
      onPress={onPress}
      style={styles.row}
    >
      <IconSquircle
        icon={Icon}
        color={ink.textPrimary}
        bg={ink.bgTileInset}
        borderColor={ink.hairline}
        size={ICON_BOX}
        iconSize={ICON_SIZE}
        radius={ICON_RADIUS}
      />
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, { color: ink.textPrimary }]}>{title}</Text>
        <Text style={[styles.rowHint, { color: ink.textSecondary }]}>{hint}</Text>
      </View>
      <View style={styles.rowTrailing}>
        {trailing ? (
          <Text style={[styles.trailingText, { color: ink.textSecondary }]}>{trailing}</Text>
        ) : null}
        <ChevronRight size={16} strokeWidth={1.8} color={ink.textTertiary} />
      </View>
    </PressScale>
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
      style={[
        styles.group,
        styles.cardPad,
        { backgroundColor: ink.bgTile, borderColor: ink.hairline },
      ]}
    >
      <View style={styles.cardHeader}>
        <IconSquircle
          icon={Palette}
          color={ink.textPrimary}
          bg={ink.bgTileInset}
          borderColor={ink.hairline}
          size={ICON_BOX}
          iconSize={ICON_SIZE}
          radius={ICON_RADIUS}
        />
        <View style={styles.rowText}>
          <Text style={[styles.rowTitle, { color: ink.textPrimary }]}>Theme</Text>
          <Text style={[styles.rowHint, { color: ink.textSecondary }]}>
            System follows your device. Light and Dark apply everywhere.
          </Text>
        </View>
      </View>

      <SlidingSegmentedControl<ThemePreference>
        options={THEME_OPTIONS}
        value={preference}
        onChange={setPreference}
        testIDPrefix="theme"
      />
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
      style={[
        styles.group,
        styles.cardPad,
        { backgroundColor: ink.bgTile, borderColor: ink.hairline },
      ]}
    >
      <View style={styles.cardHeader}>
        <IconSquircle
          icon={Lock}
          color={ink.textPrimary}
          bg={ink.bgTileInset}
          borderColor={ink.hairline}
          size={ICON_BOX}
          iconSize={ICON_SIZE}
          radius={ICON_RADIUS}
        />
        <View style={styles.rowText}>
          <Text style={[styles.rowTitle, { color: ink.textPrimary }]}>
            {Platform.OS === 'ios' ? 'Require Face ID or Touch ID on launch' : 'Require biometrics on launch'}
          </Text>
          <Text style={[styles.rowHint, { color: ink.textSecondary }]}>
            When off, Morrow opens in view-only mode. Returning from the background still requires an unlock.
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
            { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
          ]}
        >
          <Text style={[styles.confirmTitle, { color: ink.textPrimary }]}>
            Disable biometric lock?
          </Text>
          <Text style={[styles.rowHint, { color: ink.textSecondary }]}>
            Anyone using your phone can see your positions. Approving or placing orders still requires an unlock.
          </Text>
          <View style={styles.confirmActions}>
            <PressScale
              haptic="selection"
              scaleTo={0.97}
              accessibilityRole="button"
              accessibilityLabel="Keep biometric enabled"
              onPress={() => setConfirmingOff(false)}
              containerStyle={styles.flex}
              style={[
                styles.confirmBtn,
                { backgroundColor: ink.bgTile, borderColor: ink.borderStrong },
              ]}
            >
              <Text style={[styles.confirmBtnLabel, { color: ink.textPrimary }]}>Keep enabled</Text>
            </PressScale>
            <PressScale
              haptic="medium"
              scaleTo={0.97}
              accessibilityRole="button"
              accessibilityLabel="Confirm disabling biometric"
              testID="confirm-biometric-off"
              onPress={confirmDisable}
              containerStyle={styles.flex}
              style={[
                styles.confirmBtn,
                { backgroundColor: ink.bgTile, borderColor: ink.hairline },
              ]}
            >
              <Text style={[styles.confirmBtnLabel, { color: ink.rose }]}>Disable</Text>
            </PressScale>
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
    <MotionReveal delay={250}>
      <View style={styles.section}>
        <SectionLabel>Account</SectionLabel>
        <View style={[styles.group, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
          <View style={styles.profileRow}>
            <View
              style={[
                styles.avatar,
                { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
              ]}
            >
              <Text style={[styles.avatarInitial, { color: ink.textPrimary }]}>{initial}</Text>
            </View>
            <View style={styles.rowText}>
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={[styles.profileEmail, { color: ink.textPrimary }]}
              >
                {user.email}
              </Text>
              <Text style={[styles.rowHint, { color: ink.textSecondary }]}>Signed in session</Text>
            </View>
          </View>

          <GroupDivider />

          <View style={styles.signOutWrap}>
            <PressScale
              haptic="medium"
              scaleTo={0.978}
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
              style={[
                styles.signOutBtn,
                signingOut && styles.signOutBusy,
                {
                  backgroundColor: ink.bgTileInset,
                  borderColor: ink.hairline,
                },
              ]}
            >
              {signingOut ? (
                <ActivityIndicator size="small" color={ink.rose} />
              ) : (
                <LogOut size={16} strokeWidth={1.75} color={ink.rose} />
              )}
              <Text style={[styles.signOutLabel, { color: ink.rose }]}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </Text>
            </PressScale>
          </View>
        </View>
      </View>
    </MotionReveal>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  page: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 120,
    gap: 20,
  },
  section: { gap: 8 },
  sectionLabel: {
    paddingHorizontal: ROW_PAD_H,
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    lineHeight: 16,
    textTransform: 'uppercase',
  },
  group: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardPad: {
    paddingHorizontal: ROW_PAD_H,
    paddingVertical: 14,
    gap: 14,
  },
  row: {
    minHeight: 62,
    paddingHorizontal: ROW_PAD_H,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: ROW_GAP,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: ROW_GAP,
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
    flexShrink: 0,
  },
  trailingText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
    includeFontPadding: false,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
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
    lineHeight: 19,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  confirmBtn: {
    minHeight: 42,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  confirmBtnLabel: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 18,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: ROW_GAP,
    paddingHorizontal: ROW_PAD_H,
    paddingVertical: 14,
  },
  avatar: {
    width: ICON_BOX,
    height: ICON_BOX,
    borderRadius: ICON_BOX / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarInitial: {
    fontFamily: 'Newsreader',
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 20,
    textAlign: 'center',
  },
  profileEmail: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  signOutWrap: {
    paddingHorizontal: ROW_PAD_H,
    paddingVertical: 12,
  },
  signOutBtn: {
    width: '100%',
    minHeight: 46,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
  },
  signOutBusy: { opacity: 0.6 },
  signOutLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
});
