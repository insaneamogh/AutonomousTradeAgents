import { create } from 'zustand';
import { kv } from '@/lib/kv';

interface BiometricState {
  // Viewing and trading are separate. Only a successful OS prompt enables trading.
  unlocked: boolean;
  requireOnLaunch: boolean;
  unlock: () => void;
  lock: () => void;
  loadPreference: (user: string) => void;
  setRequireOnLaunch: (value: boolean) => void;
}

let preferenceKey = '';
export const useBiometricStore = create<BiometricState>((set) => ({
  unlocked: false,
  requireOnLaunch: true,
  unlock: () => set({ unlocked: true }),
  lock: () => set({ unlocked: false }),
  loadPreference: (user) => {
    preferenceKey = 'morrow.lock.' + user;
    set({ requireOnLaunch: kv.getString(preferenceKey) !== 'off', unlocked: false });
  },
  setRequireOnLaunch: (value) => {
    if (preferenceKey) kv.set(preferenceKey, value ? 'on' : 'off');
    set({ requireOnLaunch: value });
  },
}));
