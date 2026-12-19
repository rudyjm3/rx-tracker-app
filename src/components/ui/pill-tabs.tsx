import { Pressable, ScrollView, View } from 'react-native';

import { cn } from '@/lib/cn';

import { Text } from './text';

// Keep a single label child across selection changes. Inserting an absolute
// gradient beside it can leave the selected tab blank on Android.
export function PillTab({
  label,
  active,
  onPress,
  variant = 'page',
  disabled,
  className,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  variant?: 'page' | 'range';
  disabled?: boolean;
  className?: string;
}) {
  const range = variant === 'range';
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      hitSlop={range ? 6 : 0}
      onPress={onPress}
      className={cn(
        // No `overflow-hidden` (it only clipped the old gradient) and an
        // identical class shape in every state: page tabs always carry a
        // border and an `active:` pressed class, so selecting one never adds or
        // removes a border / pressed-state wrapper around the label. Android
        // was leaving the selected page tab's label unpainted.
        'min-h-9 items-center justify-center rounded-control',
        range ? 'px-3 py-1.5' : 'min-h-11 border px-4 py-2 active:opacity-80',
        active && 'bg-brand-deep-blue',
        active && !range && 'border-brand-deep-blue dark:border-brand-deep-blue',
        !active && !range && 'border-brand-border bg-white dark:border-night-border dark:bg-night-card',
        !active && range && 'bg-brand-bg dark:bg-night-selected',
        disabled && 'opacity-50',
        className,
      )}>
      <Text
        // Remount the label when selection flips so Android repaints it.
        key={active ? 'selected' : 'idle'}
        className={cn(
          'text-sm font-medium',
          active ? 'text-white dark:text-white' : range ? 'text-brand-text-muted dark:text-night-muted' : 'text-brand-text',
        )}>
        {label}
      </Text>
    </Pressable>
  );
}

export function PillTabs<T extends string>({
  tabs,
  value,
  onChange,
  variant = 'page',
  scroll,
  className,
}: {
  tabs: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  variant?: 'page' | 'range';
  /** Horizontal scroll instead of wrapping (long selectors). */
  scroll?: boolean;
  className?: string;
}) {
  const items = tabs.map((t) => (
    <PillTab key={t.value} label={t.label} variant={variant} active={t.value === value} onPress={() => onChange(t.value)} />
  ));
  if (scroll) {
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName={cn('gap-2', className)} accessibilityRole="tablist">
        {items}
      </ScrollView>
    );
  }
  return (
    <View accessibilityRole="tablist" className={cn('flex-row flex-wrap gap-2', className)}>
      {items}
    </View>
  );
}
