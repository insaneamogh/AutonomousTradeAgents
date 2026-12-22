import { ActivityIndicator, Text, View } from 'react-native';
import type { ViewProps } from 'react-native';

import { cn } from '@app/ui';
import { PressScale } from '@app/ui/press';

/** RiskLevel / conviction (1–5) → caps label for pills. */
export function levelLabel(level: 1 | 2 | 3 | 4 | 5): string {
  return level <= 2 ? 'LOW' : level === 3 ? 'MED' : 'HIGH';
}

/** A bento tile. `inset` is the slightly-darker nested variant. */
export function Tile({
  inset = false,
  className,
  children,
  ...rest
}: ViewProps & { inset?: boolean }) {
  return (
    <View
      className={cn(
        'rounded-[22px] p-4',
        inset
          ? 'bg-bg-tile-inset dark:bg-bg-tile-inset-dark'
          : 'border border-hairline bg-bg-tile dark:border-hairline-dark dark:bg-bg-tile-dark',
        className,
      )}
      {...rest}
    >
      {children}
    </View>
  );
}

/** Daybook label inside tiles. */
export function TileLabel({ children }: { children: React.ReactNode }) {
  return (
    <Text className="font-sans text-[14px] font-semibold text-text-secondary dark:text-text-secondary-dark">
      {children}
    </Text>
  );
}

/** Tile stat numeral. */
export function TileValue({
  children,
  tone = 'default',
  size = 'md',
}: {
  children: React.ReactNode;
  tone?: 'default' | 'mint' | 'rose';
  size?: 'md' | 'lg';
}) {
  return (
    <Text
      className={cn(
        'font-mono',
        size === 'lg' ? 'text-[22px] leading-[26px]' : 'text-[19px] leading-[24px]',
        tone === 'default' && 'text-text-primary dark:text-text-primary-dark',
        tone === 'mint' && 'text-mint dark:text-mint-dark',
        tone === 'rose' && 'text-rose dark:text-rose-dark',
      )}
      style={{ fontVariant: ['tabular-nums'] }}
    >
      {children}
    </Text>
  );
}

/** The big editorial headline at the top of a bento screen. */
export function HeroHeadline({ children }: { children: React.ReactNode }) {
  return (
    <Text
      className="font-serif tracking-[-1.3px] text-[38px] leading-[46px] text-text-primary dark:text-text-primary-dark"
      style={{ fontVariant: ['tabular-nums'] }}
    >
      {children}
    </Text>
  );
}

/** Muted line under the headline. */
export function HeroSub({ children }: { children: React.ReactNode }) {
  return (
    <Text className="mt-0.5 font-sans text-[15px] leading-[22px] text-text-secondary dark:text-text-secondary-dark">
      {children}
    </Text>
  );
}

/**
 * The single platinum/ink CTA tile. One per screen.
 * 44pt min height per a11y rules.
 */
export function BentoCTA({
  busy = false,
  label,
  onPress,
  disabled = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <PressScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, busy }}
      className={cn(
        'min-h-[50px] flex-row gap-2 items-center justify-center rounded-full bg-cta px-4 py-3 dark:bg-cta-dark',
        disabled && 'opacity-40',
      )}
    >
      {busy && <ActivityIndicator accessibilityLabel={label} className="text-cta-label dark:text-cta-label-dark" />}
      <Text className="text-center font-sans text-[16px] font-semibold text-cta-label dark:text-cta-label-dark">
        {label}
      </Text>
    </PressScale>
  );
}

/** Secondary (quiet, hairline-outlined) action. */
export function BentoQuiet({
  label,
  onPress,
  disabled = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <PressScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      className={cn(
        'min-h-[50px] items-center justify-center rounded-full border border-hairline px-4 py-3 dark:border-hairline-dark',
        disabled && 'opacity-40',
      )}
    >
      <Text className="text-center font-sans text-[15px] font-medium text-text-secondary dark:text-text-secondary-dark">
        {label}
      </Text>
    </PressScale>
  );
}

/** Direction/percent pill — mint for long/gain, rose for trim/short. */
export function DirectionPill({ label, tone }: { label: string; tone: 'mint' | 'rose' | 'muted' }) {
  return (
    <View
      className={cn(
        'rounded-full px-2.5 py-1',
        tone === 'mint' && 'bg-mint-subtle dark:bg-mint-subtle-dark',
        tone === 'rose' && 'bg-rose-subtle dark:bg-rose-subtle-dark',
        tone === 'muted' && 'bg-bg-tile-inset dark:bg-bg-tile-inset-dark',
      )}
    >
      <Text
        className={cn(
          'font-sans text-[12px] font-semibold',
          tone === 'mint' && 'text-mint dark:text-mint-dark',
          tone === 'rose' && 'text-rose dark:text-rose-dark',
          tone === 'muted' && 'text-text-secondary dark:text-text-secondary-dark',
        )}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {label}
      </Text>
    </View>
  );
}
