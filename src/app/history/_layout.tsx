import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, router, Stack } from 'expo-router';
import { Pressable } from 'react-native';

import { useAuth } from '@/lib/supabase/AuthProvider';

export default function HistoryStackLayout() {
  const { session } = useAuth();

  if (!session) return <Redirect href="/(auth)/login" />;

  return (
    <Stack>
      <Stack.Screen
        name="index"
        options={{
          title: 'History',
          // First screen of this root-level stack, so there's no automatic
          // back button. History is opened from the Calendar.
          headerLeft: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to Calendar"
              hitSlop={8}
              onPress={() => router.replace('/calendar')}>
              <Ionicons name="chevron-back" size={24} color="#0754A8" />
            </Pressable>
          ),
        }}
      />
    </Stack>
  );
}
