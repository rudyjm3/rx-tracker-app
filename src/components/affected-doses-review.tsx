import { View } from 'react-native';

import { PillTab } from '@/components/ui/pill-tabs';
import { Text } from '@/components/ui/text';
import type { AffectedLogAction } from '@/lib/dose-logs';
import type { DoseLog } from '@/lib/types/medications';
import { formatDate, to12h } from '@/lib/utils';

export type AffectedChoices = Record<string, AffectedLogAction>;

const STATUS_LABEL: Record<DoseLog['status'], string> = {
  taken: 'Taken',
  missed: 'Missed',
  skipped: 'Skipped',
};

// Total stock a set of choices would put back: skipping or deleting a taken
// dose restores what it deducted.
export function stockRestored(logs: DoseLog[], choices: AffectedChoices): number {
  return logs.reduce((sum, log) => {
    const action = choices[log.id] ?? 'keep';
    if (log.status === 'taken' && action !== 'keep') return sum + Number(log.deducted_quantity ?? 0);
    return sum;
  }, 0);
}

// Lists logs recorded after a backdated discontinue so each can be kept,
// marked skipped (taken doses only) or deleted. Default is Keep.
export function AffectedDosesReview({
  logs,
  choices,
  onChange,
  inventoryUnit,
  inventoryEnabled,
}: {
  logs: DoseLog[];
  choices: AffectedChoices;
  onChange: (choices: AffectedChoices) => void;
  inventoryUnit?: string | null;
  inventoryEnabled: boolean;
}) {
  const restored = stockRestored(logs, choices);
  const set = (id: string, action: AffectedLogAction) => onChange({ ...choices, [id]: action });

  return (
    <View className="gap-2 rounded-card border border-brand-border p-3 dark:border-night-border">
      <Text className="text-sm font-semibold">
        {logs.length} {logs.length === 1 ? 'dose is' : 'doses are'} logged after this date
      </Text>
      <Text muted className="text-xs">
        Keep what you really took. Change the rest if you stopped sooner.
      </Text>
      {logs.map((log) => (
        <View key={log.id} className="gap-1 border-t border-brand-border pt-2 dark:border-night-border">
          <Text className="text-xs">
            {formatDate(log.scheduled_for_date)} · {to12h(log.scheduled_time.slice(0, 5))} — {STATUS_LABEL[log.status]}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            <PillTab
              variant="range"
              label={log.status === 'taken' ? 'Keep as taken' : 'Keep'}
              active={(choices[log.id] ?? 'keep') === 'keep'}
              onPress={() => set(log.id, 'keep')}
            />
            {log.status === 'taken' ? (
              <PillTab
                variant="range"
                label="Mark skipped"
                active={choices[log.id] === 'skip'}
                onPress={() => set(log.id, 'skip')}
              />
            ) : null}
            <PillTab variant="range" label="Delete" active={choices[log.id] === 'delete'} onPress={() => set(log.id, 'delete')} />
          </View>
        </View>
      ))}
      {restored > 0 && inventoryEnabled ? (
        <Text className="text-xs text-status-warning dark:text-status-warning">
          This puts {restored} {inventoryUnit || 'units'} back in your count. Only use it if you did not actually take the dose.
        </Text>
      ) : null}
    </View>
  );
}
