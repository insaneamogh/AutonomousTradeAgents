/**
 * The frame around every signed-in route.
 *
 *   below the wide breakpoint   nothing: the routes' own tab bar and stack
 *   at or above it              a slim left rail and a centred workspace of at
 *                               most `layout.workspaceMaxWidth`
 *
 * The same routes render in both, so deep links, back/forward and reload are
 * Expo Router's own. Auth routes and signed-out sessions get no rail.
 */
import { useState, type ReactNode } from 'react';
import logo from '../../assets/daybook/morrow.png';
import { Image, StyleSheet, Pressable, ScrollView, Text, View } from 'react-native';
import { Link, usePathname } from 'expo-router';
import type { Href } from 'expo-router';
import {
  BookOpen,
  Briefcase,
  ClipboardCheck,
  Ghost,
  History,
  LogOut,
  MessageCircle,
  Moon,
  Orbit,
  Settings as SettingsIcon,
  Sun,
} from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';

import { layout } from '@app/ui/tokens';

import { ModeBadges } from '@/components/ModeBadges';
import { useInk, useIsDark } from '@/components/daybook/style';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useIsWide } from '@/lib/layout';
import { useAuthStore } from '@/stores/authStore';
import { useThemeStore } from '@/stores/themeStore';

interface RailItem {
  label: string;
  href: Href;
  icon: LucideIcon;
  /** Pathname prefixes this item stays highlighted for (detail screens). */
  owns: string[];
}

export const RAIL_ITEMS: RailItem[] = [
  { label: 'Journal', href: '/', icon: BookOpen, owns: ['/'] },
  {
    label: 'Ledger',
    href: '/approvals',
    icon: History,
    owns: ['/approvals', '/decision', '/pick', '/council'],
  },
  { label: 'Ask Morrow', href: '/chat', icon: MessageCircle, owns: ['/chat'] },
  { label: 'Agents', href: '/strategies', icon: Orbit, owns: ['/strategies'] },
  { label: 'Review', href: '/review', icon: ClipboardCheck, owns: ['/review', '/calibration'] },
  { label: 'Portfolio', href: '/positions', icon: Briefcase, owns: ['/positions'] },
  { label: 'Ghost P&L', href: '/vetoes', icon: Ghost, owns: ['/vetoes'] },
  {
    label: 'Settings',
    href: '/settings',
    icon: SettingsIcon,
    owns: ['/settings', '/watchlist', '/admin'],
  },
];

export function railItemFor(pathname: string): RailItem | undefined {
  if (pathname === '/') return RAIL_ITEMS[0];
  return RAIL_ITEMS.find((item) =>
    item.owns.some(
      (prefix) => prefix !== '/' && (pathname === prefix || pathname.startsWith(`${prefix}/`)),
    ),
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const wide = useIsWide();
  const authed = useAuthStore((s) => s.status === 'authenticated');
  const pathname = usePathname();
  const ink = useInk();
  // Keep the route subtree mounted when auth resolves or the viewport resizes.
  const showRail = wide && authed && !pathname.startsWith('/auth');

  return (
    <View style={[styles.workspace, { backgroundColor: ink.bgCanvas }]}>
      {showRail && <Rail pathname={pathname} />}
      <View style={styles.center}>
        <View style={[styles.content, showRail && { maxWidth: layout.workspaceMaxWidth }]}>
          {children}
        </View>
      </View>
    </View>
  );
}

function Rail({ pathname }: { pathname: string }) {
  const ink = useInk();
  const dark = useIsDark();
  const active = railItemFor(pathname);
  const [hovered, setHovered] = useState<string | null>(null);
  const email = useAuthStore((s) => s.user?.email ?? '');
  const signOut = useAuthStore((s) => s.signOut);
  const setTheme = useThemeStore((s) => s.setPreference);
  const pending = usePendingApprovals().data?.length ?? 0;

  return (
    <View
      role="navigation"
      aria-label="Primary"
      style={[
        styles.rail,
        { width: layout.railWidth, borderRightColor: ink.hairline, backgroundColor: ink.bgCanvas },
      ]}
    >
      <ScrollView contentContainerStyle={styles.railContent}>
        <View style={brandStyles.brand}>
          <Image source={logo} style={brandStyles.mark} />
          <Text accessibilityRole="header" style={[styles.wordmark, { color: ink.textPrimary }]}>
            Morrow
          </Text>
        </View>
        {RAIL_ITEMS.map((item) => {
          const Icon = item.icon;
          const current = active === item;
          const badge = item.href === '/approvals' && pending > 0 ? pending : 0;
          return (
            <Link key={item.label} href={item.href} asChild>
              <Pressable
                accessibilityRole="link"
                accessibilityState={{ selected: current }}
                accessibilityLabel={badge ? `${item.label}, ${badge} pending` : item.label}
                onHoverIn={() => setHovered(item.label)}
                onHoverOut={() => setHovered(null)}
                style={StyleSheet.flatten([
                  styles.link,
                  {
                    minHeight: layout.minTarget,
                    backgroundColor: current
                      ? ink.bgTileInset
                      : hovered === item.label
                        ? ink.bgSurfaceMuted
                        : 'transparent',
                  },
                ])}
              >
                <Icon size={20} color={current ? ink.accentText : ink.textSecondary} />
                <Text
                  style={[styles.label, { color: current ? ink.accentText : ink.textSecondary }]}
                >
                  {item.label}
                </Text>
                {badge ? (
                  <Text
                    style={[
                      styles.badge,
                      { color: ink.onAccent, backgroundColor: ink.accentPrimary },
                    ]}
                  >
                    {badge}
                  </Text>
                ) : null}
              </Pressable>
            </Link>
          );
        })}
        <View style={styles.spacer} />
        <ModeBadges />
        <RailButton
          label={dark ? 'Use light theme' : 'Use dark theme'}
          icon={dark ? Sun : Moon}
          onPress={() => setTheme(dark ? 'light' : 'dark')}
        />
        <RailButton destructive label="Sign out" icon={LogOut} onPress={() => void signOut()} />
        <Text
          numberOfLines={1}
          accessibilityLabel={`Signed in as ${email}`}
          style={[styles.email, { color: ink.textTertiary }]}
        >
          {email}
        </Text>
      </ScrollView>
    </View>
  );
}

function RailButton({
  destructive = false,
  label,
  icon: Icon,
  onPress,
}: {
  destructive?:boolean;
  label: string;
  icon: LucideIcon;
  onPress: () => void;
}) {
  const ink = useInk();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[
        styles.railButton,
        { minHeight: layout.minTarget },
        hovered && { backgroundColor: ink.bgSurfaceMuted },
      ]}
    >
      <Icon size={20} color={destructive ? ink.rose : ink.textSecondary} />
      <Text style={[styles.action, { color: destructive ? ink.rose : ink.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  workspace: { flex: 1, flexDirection: 'row' },
  center: { flex: 1, alignItems: 'center' },
  content: { flex: 1, width: '100%' },
  rail: { borderRightWidth: 1 },
  railContent: { padding: 16, gap: 4, flexGrow: 1 },
  wordmark: { fontFamily: 'Newsreader', fontSize: 28, paddingTop: 4 },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  label: { flex: 1, fontFamily: 'Figtree', fontSize: 15 },
  badge: {
    fontFamily: 'Figtree',
    fontSize: 12,
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  spacer: { flex: 1, minHeight: 20 },
  email: { fontFamily: 'Figtree', fontSize: 12, paddingHorizontal: 12 },
  action: { fontFamily: 'Figtree', fontSize: 15 },
  railButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
});

const brandStyles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 12 },
  mark: { width: 34, height: 34, borderRadius: 11 },
});
