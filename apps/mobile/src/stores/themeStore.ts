/**
 * Theme store.
 *
 * Owns the user's appearance preference: 'system' (follow the OS), 'light', or
 * 'dark'. The preference persists synchronously in MMKV so the first render
 * already reflects it (no flash of the wrong theme on launch).
 *
 * The actual switch is driven through NativeWind's ``colorScheme.set`` — with
 * ``darkMode: 'class'`` in tailwind.config.js this is what flips every
 * ``dark:`` variant across the app. ``applyTheme`` is called once on boot from
 * the root layout and again whenever the user changes the preference.
 */

import { colorScheme } from 'nativewind';
import { Appearance, Platform } from 'react-native';
import { palette, type ThemeMode } from '@app/ui/tokens';
import { create } from 'zustand';

import { kv } from '@/lib/kv';

export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'autotrader.prefs.theme';

function loadInitial(): ThemePreference {
  const raw = kv.getString(STORAGE_KEY);
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

function resolveMode(pref: ThemePreference): ThemeMode {
  if (pref === 'light' || pref === 'dark') return pref;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
}

/**
 * Push the preference into NativeWind and web chrome.
 * On web, always pass the resolved 'light' | 'dark' value (never 'system')
 * so NativeWind's observable and `document.documentElement.classList` cannot
 * diverge — react-native-css-interop's MutationObserver falls back to OS dark
 * mode when given 'system' even when `.dark` is absent from `<html>`.
 */
function applyToColorScheme(pref: ThemePreference): ThemeMode {
  const mode = resolveMode(pref);
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    colorScheme.set(pref);
    return mode;
  }
  colorScheme.set(mode);
  document.documentElement.classList.toggle('dark', mode === 'dark');
  document.documentElement.style.colorScheme = mode;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    meta.content = palette[mode].bgCanvas;
  });
  return mode;
}

interface ThemeState {
  preference: ThemePreference;
  resolved: ThemeMode;
  setPreference: (pref: ThemePreference) => void;
  /** Re-apply the stored preference to NativeWind. Called once on app boot. */
  applyTheme: () => void;
}

const initialPreference = loadInitial();

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: initialPreference,
  resolved: resolveMode(initialPreference),
  setPreference: (pref) => {
    kv.set(STORAGE_KEY, pref);
    const update = () => {
      const resolved = applyToColorScheme(pref);
      set({ preference: pref, resolved });
    };
    if (
      Platform.OS === 'web' &&
      typeof document !== 'undefined' &&
      typeof document.startViewTransition === 'function' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      document.startViewTransition(update);
    } else update();
  },
  applyTheme: () => {
    const resolved = applyToColorScheme(get().preference);
    if (get().resolved !== resolved) set({ resolved });
  },
}));
