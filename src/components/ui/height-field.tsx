import { View } from 'react-native';

import { HEIGHT_UNIT_OPTIONS, editHeight, switchHeightUnit, type HeightDraft } from '@/lib/height';

import { Input } from './field';
import { PillTabs } from './pill-tabs';
import { Text } from './text';

// Height input with a ft/in, in and cm toggle. The boxes sit on their own row
// so two of them plus three tabs don't get squeezed on a narrow phone.
export function HeightField({ draft, onChange }: { draft: HeightDraft; onChange: (draft: HeightDraft) => void }) {
  const box = (key: 'feet' | 'inches' | 'value', label: string, placeholder: string) => (
    <Input
      className="w-0 flex-1"
      accessibilityLabel={label}
      value={draft[key]}
      onChangeText={(text) => onChange(editHeight(draft, { [key]: text }))}
      keyboardType="numeric"
      placeholder={placeholder}
    />
  );

  return (
    <View className="gap-1">
      <Text className="text-sm">Height</Text>
      <PillTabs variant="range" tabs={HEIGHT_UNIT_OPTIONS} value={draft.unit} onChange={(unit) => onChange(switchHeightUnit(draft, unit))} />
      <View className="flex-row items-center gap-2">
        {draft.unit === 'ft' ? (
          <>
            {box('feet', 'Height, feet', 'e.g. 5')}
            <Text className="text-sm">ft</Text>
            {box('inches', 'Height, inches', 'e.g. 5')}
            <Text className="text-sm">in</Text>
          </>
        ) : (
          <>
            {box('value', draft.unit === 'cm' ? 'Height in centimetres' : 'Height in inches', draft.unit === 'cm' ? 'e.g. 165' : 'e.g. 65')}
            <Text className="text-sm">{draft.unit}</Text>
          </>
        )}
      </View>
    </View>
  );
}
