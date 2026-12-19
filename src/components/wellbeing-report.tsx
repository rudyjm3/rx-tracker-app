import { useState } from 'react';
import { Platform, View } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Directory, File } from 'expo-file-system';
import { Button } from '@/components/ui/button';
import { CheckboxRow } from '@/components/ui/checkbox';
import { PillTabs } from '@/components/ui/pill-tabs';
import { FormSheet } from '@/components/ui/form-sheet';
import { Text } from '@/components/ui/text';
import { dateLabel, titleFor, options } from '@/lib/wellbeing';
import { reportHtml } from '@/lib/wellbeing-print';
import type { useTrend } from '@/lib/use-wellbeing';

export function WellbeingReport({ model, onClose }: { model: ReturnType<typeof useTrend>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const { report, choices, toggleOption, oneDay, setOneDay, selection, full } = model;
  const { trend, scope } = report;
  async function output(action: 'print' | 'save' | 'share') {
    setError('');
    setSaved('');
    setBusy(true);
    try {
      const html = reportHtml(report);
      if (action === 'print') {
        await Print.printAsync({ html });
        return;
      }
      const dir = action === 'save' ? await Directory.pickDirectoryAsync() : null;
      const { uri } = await Print.printToFileAsync({ html, width: 612, height: 792 });
      if (dir) {
        const file = dir.createFile('RxTracker-' + trend.mode + '-' + Date.now() + '.pdf', 'application/pdf');
        file.write(await new File(uri).bytes());
        setSaved('Saved ' + file.name);
      } else {
        if (!(await Sharing.isAvailableAsync())) throw Error('Sharing unavailable');
        await Sharing.shareAsync(uri, {
          mimeType: 'application/pdf',
          UTI: 'com.adobe.pdf',
          dialogTitle: 'Share report',
        });
      }
    } catch (e) {
      if (!(e instanceof Error && /cancel/i.test(e.message)))
        setError('Could not complete this action. Try printing or sharing the report.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <FormSheet
      title={titleFor(trend.mode) + ' report'}
      subtitle={trend.patient + ' · ' + scope}
      dismissible={!busy}
      onClose={onClose}
      error={error}
    >
      {selection && !full.single && (
        <PillTabs
          variant="range"
          tabs={[
            { label: 'Entire period', value: 'period' },
            { label: 'Selected day', value: 'day' },
          ]}
          value={oneDay ? 'day' : 'period'}
          onChange={(v) => setOneDay(v === 'day')}
        />
      )}
      <Text>
        {dateLabel(trend.start)} – {dateLabel(trend.end)} · {trend.rows.length} entries
      </Text>
      {choices.map((k) => (
        <CheckboxRow
          key={k}
          disabled={busy}
          label={options[k]}
          checked={report.options[k]}
          onChange={() => toggleOption(k)}
        />
      ))}
      <Text muted className="text-xs">
        The report includes all matching entries when history is selected. Check personal details before sharing.
      </Text>
      {saved && <Text>{saved}</Text>}
      <View className="gap-2">
        <Button label="Share PDF" disabled={!model.printable || busy} onPress={() => output('share')} />
        {Platform.OS === 'android' && (
          <Button
            variant="secondary"
            label="Save PDF"
            disabled={!model.printable || busy}
            onPress={() => output('save')}
          />
        )}
        <Button
          label="Print"
          variant="secondary"
          disabled={!model.printable || busy}
          onPress={() => output('print')}
        />
        <Button label="Done" disabled={busy} variant="ghost" onPress={onClose} />
      </View>
    </FormSheet>
  );
}
