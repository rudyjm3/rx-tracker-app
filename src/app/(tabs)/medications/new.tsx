import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Alert } from 'react-native';

import { MedicationWizard, type DraftFormData, type ReplacingMedication } from '@/components/medication-wizard';
import { Screen } from '@/components/ui/screen';
import { getDraft, type ParsedDraft } from '@/lib/drafts';
import { getMedication, linkReplacement } from '@/lib/medications';
import type { Medication } from '@/lib/types/medications';
import { dayBeforeLocalDate } from '@/lib/effective-date';
import { localDateString } from '@/lib/utils';

// Add-medication entry point. `?draftId=` resumes a saved draft.
// `?replaces=<id>&doseAmount=&doseUnit=` starts a new medication pre-filled
// from the one it replaces (a new bottle or strength).
export default function NewMedicationScreen() {
  const { fromOnboarding, draftId, replaces, doseAmount, doseUnit, startDate } = useLocalSearchParams<{
    fromOnboarding?: string;
    draftId?: string;
    replaces?: string;
    doseAmount?: string;
    doseUnit?: string;
    startDate?: string;
  }>();
  const [draft, setDraft] = useState<ParsedDraft<DraftFormData> | null>(null);
  const [replacing, setReplacing] = useState<ReplacingMedication | null>(null);
  // The medication being replaced, used to record the link and offer to end
  // it. For a resumed draft it comes from the id stored with the draft.
  const [replacedMedication, setReplacedMedication] = useState<Medication | null>(null);
  const [draftChecked, setDraftChecked] = useState(!draftId);
  const [replacedLoaded, setReplacedLoaded] = useState(false);
  const replacesId = replaces ?? draft?.formData.replacesMedicationId ?? null;
  const loaded = draftChecked && (!replacesId || replacedLoaded);

  useEffect(() => {
    if (!draftId) return;
    let cancelled = false;
    getDraft<DraftFormData>(draftId)
      .then((d) => {
        if (cancelled) return;
        if (!d) Alert.alert('Draft not found', 'That draft no longer exists — starting a new medication instead.');
        setDraft(d);
      })
      .catch((e) => {
        if (!cancelled) Alert.alert('Couldn’t load the draft', e instanceof Error ? e.message : 'Starting a new medication instead.');
      })
      .finally(() => {
        if (!cancelled) setDraftChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [draftId]);

  useEffect(() => {
    if (!replacesId) return;
    let cancelled = false;
    getMedication(replacesId)
      .then((medication) => {
        if (cancelled) return;
        setReplacedMedication(medication);
        // A fresh replacement is pre-filled; a resumed draft keeps its own values.
        if (!draftId) {
          setReplacing({
            medication,
            doseAmount: doseAmount ?? (medication.dose_amount != null ? String(medication.dose_amount) : ''),
            doseUnit: doseUnit ?? medication.dose_unit ?? '',
            startDate: startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : undefined,
          });
        }
      })
      .catch((e) => {
        if (!cancelled) Alert.alert('Couldn’t load the medication', e instanceof Error ? e.message : 'Starting a blank medication instead.');
      })
      .finally(() => {
        if (!cancelled) setReplacedLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [replacesId, draftId, doseAmount, doseUnit, startDate]);

  async function handleSaved(id: string) {
    if (fromOnboarding) {
      router.replace('/onboarding');
      return;
    }
    if (!replacedMedication) {
      router.replace(`/medications/${id}`);
      return;
    }
    // Record that this medication replaces the old one. The new record is
    // already saved, so a failure here is reported rather than blocking.
    try {
      await linkReplacement(id, replacedMedication.id);
    } catch (e) {
      Alert.alert(
        'Saved, but the link wasn’t recorded',
        `${e instanceof Error ? e.message : 'Unknown error'}\n\nThe new medication is saved; you can still discontinue the old one.`,
      );
    }
    // Then offer to end the old record: its last day defaults to the day
    // before the new one starts.
    let lastDay = dayBeforeLocalDate(localDateString());
    try {
      const created = await getMedication(id);
      if (created.start_date) lastDay = dayBeforeLocalDate(created.start_date);
    } catch {
      // Keep the default.
    }
    router.replace(`/medications/${id}`);
    if (replacedMedication.active) {
      router.push({
        pathname: '/medications/[id]',
        params: { id: replacedMedication.id, action: 'discontinue', date: lastDay, reason: 'Dose change' },
      });
    }
  }

  if (!loaded) {
    return (
      <Screen edges={['left', 'right', 'bottom']} scroll={false} contentClassName="items-center justify-center">
        <ActivityIndicator />
      </Screen>
    );
  }

  return (
    <MedicationWizard
      mode="create"
      draft={draft}
      replacing={replacing}
      replacesId={replacesId}
      onCancel={() => router.back()}
      onSaved={handleSaved}
    />
  );
}
