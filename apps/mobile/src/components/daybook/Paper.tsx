import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { paperTones, type PaperTone } from '@app/ui/tokens';
import { useIsDark } from './style';

export type { PaperTone };

interface PaperProps {
  tone: PaperTone;
  /** Wave layout seed so neighboring gradient cards feel hand-composed. */
  variant?: 'waveA' | 'waveB' | 'waveC' | 'banner';
  /** Subtle tint intensity for smaller cards/rows. */
  intensity?: 'full' | 'soft';
}

const WAVE_PATHS: Record<NonNullable<PaperProps['variant']>, { p1: string; p2: string; line: string }> = {
  waveA: {
    p1: 'M0 165 C90 158 140 96 226 112 C286 123 308 42 400 18 L400 180 L0 180 Z',
    p2: 'M120 180 C190 132 232 150 286 98 C326 60 356 46 400 58 L400 180 Z',
    line: 'M128 180 C196 128 242 146 292 94 C332 52 362 40 400 52',
  },
  waveB: {
    p1: 'M0 148 C78 106 168 152 252 100 C316 60 358 32 400 44 L400 180 L0 180 Z',
    p2: 'M85 180 C172 138 228 108 312 128 C356 138 380 96 400 72 L400 180 Z',
    line: 'M96 180 C178 134 232 104 316 124 C360 134 384 90 400 66',
  },
  waveC: {
    p1: 'M0 176 C100 142 162 170 250 118 C322 76 350 20 400 8 L400 180 L0 180 Z',
    p2: 'M165 180 C216 146 268 156 322 106 C352 78 378 72 400 84 L400 180 Z',
    line: 'M172 180 C222 142 272 152 326 102 C356 74 382 68 400 80',
  },
  banner: {
    p1: 'M150 180 C216 126 268 140 326 78 C360 42 380 18 400 10 L400 180 Z',
    p2: 'M210 180 C264 148 310 120 358 88 C378 75 390 58 400 46 L400 180 Z',
    line: 'M158 180 C222 122 272 136 330 74 C364 38 384 14 400 6',
  },
};

export function Paper({ tone, variant = 'waveA', intensity = 'full' }: PaperProps) {
  const dark = useIsDark();
  const rawId = useId().replace(/[^a-z0-9]/gi, '');
  const gradId = `paperGrad${rawId}`;
  const glowId = `paperGlow${rawId}`;
  const p = paperTones[dark ? 'dark' : 'light'][tone];
  const wave = WAVE_PATHS[variant];
  const waveOpacity = intensity === 'soft' ? 0.65 : 1;

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: p.start },
      ]}
    >
      <Svg
        aria-hidden={true}
        width="100%"
        height="100%"
        viewBox="0 0 400 180"
        preserveAspectRatio="none"
      >
        <Defs>
          <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={p.start} stopOpacity={1} />
            <Stop offset="52%" stopColor={p.mid} stopOpacity={intensity === 'soft' ? 0.65 : 0.95} />
            <Stop offset="100%" stopColor={p.end} stopOpacity={intensity === 'soft' ? 0.42 : 0.9} />
          </LinearGradient>
          <RadialGradient id={glowId} cx="88%" cy="18%" r="58%">
            <Stop offset="0%" stopColor={p.waveA} stopOpacity={intensity === 'soft' ? 0.55 : 0.85} />
            <Stop offset="100%" stopColor={p.start} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="400" height="180" fill={`url(#${gradId})`} />
        <Rect width="400" height="180" fill={`url(#${glowId})`} />
        <Path d={wave.p1} fill={p.waveA} opacity={waveOpacity} />
        <Path d={wave.p2} fill={p.waveB} opacity={waveOpacity} />
        <Path
          d={wave.line}
          fill="none"
          stroke={p.waveLine}
          strokeWidth={1.6}
          opacity={intensity === 'soft' ? 0.45 : 0.78}
        />
      </Svg>
    </View>
  );
}
