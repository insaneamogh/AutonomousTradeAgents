import {
  Bell,
  ChevronRight,
  Compass,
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
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { Toggle } from '@app/ui';
import { paperTones, type PaperTone } from '@app/ui/tokens';

import { HeroHeadline } from '@/components/bento';
import {
  IconSquircle,
  Paper,
  PressScale,
  SlidingSegmentedControl,
} from '@/components/daybook';
import { useInk, useIsDark } from '@/components/daybook/style';
import { MotionReveal } from '@/components/MotionReveal';
import { useAuthStore } from '@/stores/authStore';
import { useBiometricStore } from '@/stores/biometricStore';
import type { ThemePreference } from '@/stores/themeStore';
import { useThemeStore } from '@/stores/themeStore';

export default function SettingsScreen() {
  const router = useRouter();
  const ink = useInk();
  const dark = useIsDark();
  const blueTone = paperTones[dark ? 'dark' : 'light'].blue;

  return (
    <SafeAreaView edges={['top']} style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView
        contentContainerStyle={styles.page}
        showsVerticalScrollIndicator={false}
      >
        <MotionReveal delay={0}>
          <View style={styles.heroWrap}>
            <HeroHeadline>Settings</HeroHeadline>

            {/* Luminous Daybook desk hero banner */}
            <View style={[styles.heroCard, { borderColor: blueTone.border }]}>
              <Paper tone="blue" variant="banner" />
              <View pointerEvents="none" style={styles.heroWatermark}>
                <Compass size={96} color={blueTone.ink} strokeWidth={1.25} />
              </View>
              <View style={styles.heroHeaderRow}>
                <View
                  style={[
                    styles.heroBadge,
                    { backgroundColor: blueTone.badgeBg, borderColor: blueTone.border },
                  ]}
                >
                  <Compass size={18} color={blueTone.badgeInk} strokeWidth={2} />
                </View>
                <Text style={[styles.heroEyebrow, { color: blueTone.badgeInk }]}>
                  Preferences
                </Text>
              </View>
              <Text style={[styles.heroTitle, { color: blueTone.ink }]}>
                Your trading desk
              </Text>
              <Text style={[styles.heroSub, { color: blueTone.muted }]}>
                Manage broker access, safety controls, appearance, and account security.
              </Text>
            </View>
          </View>
        </MotionReveal>

        {/* Desk group */}
        <MotionReveal delay={50}>
          <View style={styles.section}>
            <SectionLabel>Desk</SectionLabel>
            <View
              style={[
                styles.group,
                { backgroundColor: ink.bgTile, borderColor: ink.hairline },
              ]}
            >
              <GroupRow
                icon={Landmark}
                tone="blue"
                title="Broker connections"
                hint="Link accounts and verify access"
                onPress={() => router.push('/settings/brokers')}
              />
              <GroupDivider />
              <GroupRow
                icon={ShieldCheck}
                tone="mint"
                title="Trading controls"
                hint="Paper & live mode, approvals, and operations"
                onPress={() => router.push('/settings/risk')}
              />
              <GroupDivider />
              <GroupRow
                icon={Bell}
                tone="gold"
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
              style={[
                styles.group,
                { backgroundColor: ink.bgTile, borderColor: ink.hairline },
              ]}
            >
              <GroupRow
                icon={ListFilter}
                tone="lavender"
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
                tone="cyan"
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

        {/* Security group */}
        <MotionReveal delay={200}>
          <View style={styles.section}>
            <SectionLabel>Security</SectionLabel>
            <SecurityCard />
          </View>
        </MotionReveal>

        {/* Account group */}
        <AccountSection />
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionLabel({ children }: { children: string }) {
  const ink = useInk();
  return (
    <Text style={[styles.sectionLabel, { color: ink.textTertiary }]}>
      {children}
    </Text>
  );
}

function GroupDivider({ inset = 70 }: { inset?: number }) {
  const ink = useInk();
  return (
    <View
      style={[styles.divider, { backgroundColor: ink.hairline, marginLeft: inset }]}
    />
  );
}

function GroupRow({
  icon: Icon,
  tone,
  title,
  hint,
  trailing,
  onPress,
  accessibilityLabel,
  testID,
}: {
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  tone: PaperTone;
  title: string;
  hint: string;
  trailing?: string;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const ink = useInk();
  const dark = useIsDark();
  const p = paperTones[dark ? 'dark' : 'light'][tone];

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
        color={p.badgeInk}
        bg={p.start}
        borderColor={p.border}
        size={40}
        iconSize={19}
        radius={13}
      />
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, { color: ink.textPrimary }]}>{title}</Text>
        <Text style={[styles.rowHint, { color: ink.textSecondary }]}>{hint}</Text>
      </View>
      <View style={styles.rowTrailing}>
        {trailing ? (
          <Text style={[styles.trailingText, { color: ink.textTertiary }]}>
            {trailing}
          </Text>
        ) : null}
        <ChevronRight size={18} color={ink.textTertiary} />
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
  const dark = useIsDark();
  const p = paperTones[dark ? 'dark' : 'light'].pink;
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
          color={p.badgeInk}
          bg={p.start}
          borderColor={p.border}
          size={40}
          iconSize={19}
          radius={13}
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
  const dark = useIsDark();
  const p = paperTones[dark ? 'dark' : 'light'].mint;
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
          color={p.badgeInk}
          bg={p.start}
          borderColor={p.border}
          size={40}
          iconSize={19}
          radius={13}
        />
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
          <Text style={[styles.confirmTitle, { color: ink.warning }]}>
            Disable biometric lock?
          </Text>
          <Text style={[styles.rowHint, { color: ink.textSecondary }]}>
            Anyone who can unlock your phone can view open positions and approve
            trades. Your refresh token remains encrypted at rest.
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
              <Text style={[styles.confirmBtnLabel, { color: ink.textPrimary }]}>
                Keep enabled
              </Text>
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
                { backgroundColor: ink.roseSubtle, borderColor: ink.rose },
              ]}
            >
              <Text style={[styles.confirmBtnLabel, { color: ink.rose }]}>
                Disable
              </Text>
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
  const dark = useIsDark();
  const blueTone = paperTones[dark ? 'dark' : 'light'].blue;
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const [signingOut, setSigningOut] = useState(false);

  if (!user) return null;

  const initial = (user.email?.trim()[0] ?? 'A').toUpperCase();

  return (
    <MotionReveal delay={250}>
      <View style={styles.section}>
        <SectionLabel>Account</SectionLabel>
        <View
          style={[
            styles.group,
            { backgroundColor: ink.bgTile, borderColor: ink.hairline },
          ]}
        >
          <View style={styles.profileRow}>
            <View
              style={[
                styles.avatar,
                { backgroundColor: blueTone.start, borderColor: blueTone.border },
              ]}
            >
              <Text style={[styles.avatarInitial, { color: blueTone.badgeInk }]}>
                {initial}
              </Text>
            </View>
            <View style={styles.rowText}>
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={[styles.profileEmail, { color: ink.textPrimary }]}
              >
                {user.email}
              </Text>
              <Text style={[styles.rowHint, { color: ink.textTertiary }]}>
                Signed in session
              </Text>
            </View>
          </View>

          <GroupDivider inset={76} />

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
                  backgroundColor: ink.roseSubtle,
                  borderColor: ink.rose,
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
  heroWrap: {
    gap: 16,
  },
  heroCard: {
    overflow: 'hidden',
    position: 'relative',
    borderRadius: 24,
    borderWidth: 1,
    padding: 22,
    gap: 8,
  },
  heroWatermark: {
    position: 'absolute',
    right: -14,
    bottom: -20,
    opacity: 0.08,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 2,
  },
  heroBadge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroEyebrow: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  heroTitle: {
    fontFamily: 'Newsreader',
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.6,
  },
  heroSub: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
    maxWidth: '88%',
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
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardPad: {
    padding: 16,
    gap: 16,
  },
  row: {
    minHeight: 68,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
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
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  confirmBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  confirmTitle: {
    fontFamily: 'Figtree',
    fontSize: 14,
    fontWeight: '600',
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
  },
  confirmBtn: {
    minHeight: 44,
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
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarInitial: {
    fontFamily: 'Newsreader',
    fontSize: 21,
    fontWeight: '600',
  },
  profileEmail: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  signOutWrap: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  signOutBtn: {
    width: '100%',
    minHeight: 48,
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
  },
});
