import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack } from 'expo-router';
import { Pressable } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

// `anchor` makes the list the base of this stack when a deep link or a
// notification tap lands straight on a medication. In-app navigation from
// another tab ignores it, so those callers pass `{ withAnchor: true }`.
export const unstable_settings = { anchor: 'index' };

export default function MedicationsStackLayout() {
  const theme = useTheme();

  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Medications', headerShown: false }} />
      <Stack.Screen
        name="[id]"
        options={({ navigation }) => ({
          title: 'Medication',
          headerBackTitle: 'Medications',
          // Safety net: if this screen ever ends up as the only one in the
          // stack (nothing to go back to), the native back arrow disappears
          // and the user is stuck. Draw our own that returns to the list.
          headerLeft: navigation.canGoBack()
            ? undefined
            : () => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back to medications"
                  hitSlop={12}
                  onPress={() => router.replace('/medications')}
                  style={{ paddingRight: 16 }}
                >
                  <Ionicons name="arrow-back" size={24} color={theme.text} />
                </Pressable>
              ),
        })}
      />
      <Stack.Screen name="new" options={{ title: 'New medication', headerBackTitle: 'Medications', presentation: 'modal' }} />
    </Stack>
  );
}
