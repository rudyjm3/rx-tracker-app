import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { useTheme } from '@/hooks/use-theme';
import { ALLERGY_LIST_TITLE } from '@/lib/allergies';
import type { PendingReaction } from '@/lib/pending-reactions';
import { SUPPLY_SEVERITY_COLORS, SUPPLY_SEVERITY_LABELS, type SupplyAlert } from '@/lib/medication-ui';

// Supply-alerts sheet opened from the header bell (DESIGN.md 7.3).
export function AlertsSheet({
  alerts,
  onDismiss,
  onClose,
  reactions,
  onAddReaction,
  onDismissReaction,
  listOwner,
}: {
  alerts: SupplyAlert[];
  onDismiss: (medicationId: string) => void;
  onClose: () => void;
  reactions: PendingReaction[];
  onAddReaction: (item: PendingReaction) => void;
  onDismissReaction: (medicationId: string) => void;
  listOwner: (profileId: string | null) => string;
}) {
  const theme = useTheme();
  return (
    <Sheet onClose={onClose}>
      <ScrollView>
        <Text className="mb-0.5 text-lg font-bold text-brand-navy dark:text-white">Notifications</Text>

        {reactions.map((item) => (
          <View
            key={item.medicationId}
            className="flex-row items-center justify-between gap-2 border-b border-brand-border py-2 dark:border-night-border"
          >
            <Text className="flex-1 text-sm font-bold">
              Add {item.medicationName} to {listOwner(item.profileId)} {ALLERGY_LIST_TITLE} list
            </Text>
            <Button
              label="Add"
              size="compact"
              accessibilityLabel={`Add ${item.medicationName} to the list`}
              onPress={() => onAddReaction(item)}
            />
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={`Dismiss reminder for ${item.medicationName}`}
              onPress={() => onDismissReaction(item.medicationId)}
            >
              <Ionicons name="close" size={20} color={theme.textSecondary} />
            </Pressable>
          </View>
        ))}

        {alerts.length === 0 && reactions.length === 0 ? (
          <Text muted className="mb-2 text-sm">
            You&apos;re all caught up.
          </Text>
        ) : (
          alerts.map(({ medication, severity }) => (
            <View
              key={medication.id}
              className="flex-row items-center justify-between gap-2 border-b border-brand-border py-2 dark:border-night-border"
            >
              <View className="flex-1 gap-0.5">
                <Text className="text-sm font-bold">
                  {medication.name}
                  {medication.dose ? ` — ${medication.dose}` : ''}
                </Text>
                <Text className="text-sm font-bold" style={{ color: SUPPLY_SEVERITY_COLORS[severity] }}>
                  {SUPPLY_SEVERITY_LABELS[severity]}
                  {medication.current_quantity != null ? ` — ${medication.current_quantity} ${medication.inventory_unit} remaining` : ''}
                </Text>
              </View>
              <Button
                label="Refill"
                size="compact"
                accessibilityLabel={`Refill ${medication.name}`}
                onPress={() => {
                  onClose();
                  router.push(`/medications/${medication.id}?action=refill`, { withAnchor: true });
                }}
              />
              <Pressable
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`Dismiss alert for ${medication.name}`}
                onPress={() => onDismiss(medication.id)}
              >
                <Ionicons name="close" size={20} color={theme.textSecondary} />
              </Pressable>
            </View>
          ))
        )}
      </ScrollView>
    </Sheet>
  );
}
