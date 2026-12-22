/**
 * Button — the workhorse primitive.
 *
 * Variants:
 *   primary       Main CTA. One per screen. Uses `cta`.
 *   secondary     Less critical. Outlined surface.
 *   tertiary      Inline / ghost.
 *   destructive   Sell-everything, disconnect broker, etc. Uses `danger`.
 *
 * Sizes: sm (44pt), md (48pt — default), lg (52pt — hero only).
 *
 * IMPORTANT: For the Approve-trade button on the ApprovalCard, use
 * variant="primary" (cta). **Never** import this with a green
 * background — green is reserved for fills + P&L per DESIGN.md.
 */

import { ActivityIndicator, Text } from 'react-native';

import { PressScale } from './press';
import { cn } from './utils';

type Variant = 'primary' | 'secondary' | 'tertiary' | 'destructive';
type Size = 'sm' | 'md' | 'lg';

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<Variant, string> = {
  primary: 'bg-cta dark:bg-cta-dark',
  secondary:
    'bg-bg-surface-elevated border border-border-strong dark:bg-bg-surface-elevated-dark dark:border-border-strong-dark',
  tertiary: 'bg-transparent',
  destructive: 'bg-[#FA114F]',
};

const VARIANT_LABEL_CLASSES: Record<Variant, string> = {
  primary: 'text-cta-label dark:text-cta-label-dark',
  secondary: 'text-text-primary dark:text-text-primary-dark',
  tertiary: 'text-accent-primary dark:text-accent-primary-dark',
  destructive: 'text-black',
};

const SIZE_CLASSES: Record<Size, string> = {
  sm: 'min-h-[44px] px-3 py-2',
  md: 'min-h-[48px] px-4 py-2',
  lg: 'min-h-[52px] px-6 py-2',
};

const SIZE_LABEL_CLASSES: Record<Size, string> = {
  sm: 'text-[13px] font-medium',
  md: 'text-[15px] font-semibold',
  lg: 'text-[17px] font-semibold',
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  accessibilityLabel,
  testID,
  fullWidth = false,
}: ButtonProps) {
  const isDisabled = disabled || loading;
  return (
    <PressScale
      onPress={onPress}
      containerStyle={fullWidth ? { alignSelf: 'stretch' } : undefined}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      testID={testID}
      className={cn(
        'items-center justify-center rounded-full',
        SIZE_CLASSES[size],
        VARIANT_CLASSES[variant],
        fullWidth && 'self-stretch',
        isDisabled && 'opacity-50',
      )}
    >
      {loading ? (
        <ActivityIndicator
          color={variant === 'destructive' ? '#000' : variant === 'primary' ? '#fff' : undefined}
          size="small"
        />
      ) : (
        <Text
          className={cn(
            'text-center font-sans',
            SIZE_LABEL_CLASSES[size],
            VARIANT_LABEL_CLASSES[variant],
          )}
        >
          {label}
        </Text>
      )}
    </PressScale>
  );
}
