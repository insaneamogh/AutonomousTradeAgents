import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useIsDark } from './style';

// Keep these inks local to the illustrated deck. The raised wave stays
// translucent so long trade reasons are legible even on the right edge.
function sheet(start: string, end: string, ink: string, muted: string, wave: string) {
  return { start, end, ink, muted, wave, badgeInk: ink, badgeBg: ink + '12', border: ink + '26' };
}

export const paperTones = {
  dark: {
    cyan: sheet('#183541', '#244754', '#F3FAFC', '#D4E8EE', '#79D7EA'),
    blue: sheet('#192B4D', '#304C79', '#F5F8FF', '#DAE5FF', '#93B9FF'),
    peach: sheet('#42221E', '#65352B', '#FFF6EF', '#FFE1D5', '#FF9869'),
    lavender: sheet('#2C2144', '#463464', '#FAF6FF', '#E8DEFA', '#B69CFF'),
  },
  light: {
    cyan: sheet('#E4F5FA', '#BAE3ED', '#113342', '#254D5D', '#1287A4'),
    blue: sheet('#EDF4FF', '#BED7FF', '#132B56', '#254372', '#477CDC'),
    peach: sheet('#FFEEE4', '#FFC8B2', '#481F17', '#6A3424', '#D65939'),
    lavender: sheet('#F1EDFF', '#DED0FA', '#271840', '#49376A', '#8158D7'),
  },
};
export type PaperTone = keyof typeof paperTones.dark;

export function DecisionPaper({ tone, back = false }: { tone: PaperTone; back?: boolean }) {
  const id = 'deck' + useId().replace(/[^a-z0-9]/gi, '');
  const p = paperTones[useIsDark() ? 'dark' : 'light'][tone];
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: p.start }]}>
      <Svg width="100%" height="100%" viewBox="0 0 400 220" preserveAspectRatio="none" aria-hidden>
        <Defs>
          <LinearGradient id={id} x1="12%" y1="10%" x2="100%" y2="88%">
            <Stop offset="0" stopColor={p.start} />
            <Stop offset="1" stopColor={p.end} />
          </LinearGradient>
        </Defs>
        <Rect width="400" height="220" fill={`url(#${id})`} />
        {!back && (
          <>
            <Path
              d="M0 202 Q82 140 180 164 T328 107 Q364 54 400 48 V220 H0Z"
              fill={p.wave}
              opacity={0.09}
            />
            <Path
              d="M0 226 Q60 165 170 182 T342 135 Q372 99 400 94 V220 H0Z"
              fill={p.wave}
              opacity={0.1}
            />
            {Array.from({ length: 9 }, (_, i) => (
              <Path
                key={i}
                d="M0 215 Q60 159 170 176 T342 128 Q372 92 400 87"
                transform={`translate(0,${i * 4})`}
                fill="none"
                stroke={p.wave}
                strokeWidth={0.7}
                opacity={0.27}
              />
            ))}
          </>
        )}
      </Svg>
    </View>
  );
}
