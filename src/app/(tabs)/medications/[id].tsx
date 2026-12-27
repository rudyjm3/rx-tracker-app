import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Alert, Pressable, ScrollView, View } from 'react-native';

import { MedicationWizard } from '@/components/medication-wizard';
import { useReactionForm } from '@/components/reaction-form';
import { ALLERGY_LIST_TITLE } from '@/lib/allergies';
import { savePendingReaction, type PendingReaction } from '@/lib/pending-reactions';
import type { AllergyType } from '@/lib/types/profile';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SwitchRow } from '@/components/ui/checkbox';
import { DateField } from '@/components/ui/date-field';
import { Field, Input } from '@/components/ui/field';
import { FormSheet } from '@/components/ui/form-sheet';
import { LevelGrid } from '@/components/ui/level-grid';
import { MedName } from '@/components/ui/med-name';
import { MedTypeBadge } from '@/components/ui/med-type-badge';
import { PillTabs } from '@/components/ui/pill-tabs';
import { Screen } from '@/components/ui/screen';
import { SectionTitle } from '@/components/ui/screen-title';
import { Sheet } from '@/components/ui/sheet';
import { TagPill } from '@/components/ui/tag-pill';
import { Text } from '@/components/ui/text';
import { TimeField } from '@/components/ui/time-field';
import { cn } from '@/lib/cn';
import { confirmDestructive } from '@/lib/confirm';
import { AffectedDosesReview, type AffectedChoices } from '@/components/affected-doses-review';
import {
  applyAffectedLogActions,
  getLogsAfterDate,
  getTodayLogs,
  recordDoseAtTime,
  type DoseFeedback,
} from '@/lib/dose-logs';
import { dayBeforeLocalDate, isFutureLocalDate, todayLocalDate } from '@/lib/effective-date';
import { isNonSplittableForm } from '@/lib/dose-forms';
import { adjustQuantity, deleteRefill, getRefillHistory, logRefill, setNextRefillDate, updateRefill } from '@/lib/inventory';
import {
  activateMedication,
  deactivateMedication,
  getDoseHistory,
  getGroupDoseOverridesByMedication,
  getGroupMembers,
  getGroups,
  getMedication,
  getReplacementLinks,
  updateDoseChangeDate,
  updatePrescribedDose,
  updateStatusEventDate,
} from '@/lib/medications';
import { MEDICATION_TYPE_LABELS } from '@/lib/medication-ui';
import { addNote, deleteNote, getNotes, updateNote } from '@/lib/notes';
import { resyncIfRemindersEnabled } from '@/lib/notifications';
import { medicationTracksMood, medicationTracksPain, type WellbeingMetric } from '@/lib/pain-mood';
import { generateDaySlots, type DaySlot } from '@/lib/schedule';
import {
  addSideEffects,
  deleteSideEffect,
  getSideEffects,
} from '@/lib/side-effects';
import {
  createSideEffectTag,
  deleteSideEffectTag,
  getSideEffectTags,
  renameSideEffectTag,
  setSideEffectTagAlwaysShow,
} from '@/lib/side-effect-tags';
import type {
  DoseHistoryEntry,
  DoseLog,
  Medication,
  MedicationGroup,
  MedicationNote,
  MedicationRefill,
  SideEffect,
  SideEffectSeverity,
  SideEffectTag,
} from '@/lib/types/medications';
import {
  daysUntilRunout,
  formatDate,
  formatMedicationNameDose,
  localDateFromTimestamp,
  suggestNextRefillDate,
  localDateString,
  scheduleSummary,
  to12h,
  type GroupDoseOverride,
} from '@/lib/utils';
import type { ReplacementLinks } from '@/lib/medications';

const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SEVERITY_OPTIONS: { value: SideEffectSeverity; label: string }[] = [
  { value: 'mild', label: 'Mild' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'severe', label: 'Severe' },
];

// Side-effect severity pills (DESIGN.md 6.4): mild success, moderate warning,
// severe danger — soft tint with the status color as text.
const SEVERITY_BG: Record<SideEffectSeverity, string> = {
  mild: 'bg-status-success/10',
  moderate: 'bg-status-warning/10',
  severe: 'bg-status-danger/10',
};
const SEVERITY_FG: Record<SideEffectSeverity, string> = {
  mild: 'text-status-success dark:text-status-success',
  moderate: 'text-status-warning dark:text-status-warning',
  severe: 'text-status-danger dark:text-status-danger',
};

const DISCONTINUE_REASONS = ["End of regimen", "Dose change", "Side effects", "Adverse reaction", "Allergic", "Doctor's orders", "Other"] as const;
// Reasons that offer to record the medication on the allergy/reaction list,
// and the entry type each one preselects.
const REACTION_TYPES: Partial<Record<string, AllergyType>> = {
  "Side effects": "side_effect",
  "Adverse reaction": "adverse_reaction",
  Allergic: "allergy",
};
const ADD_CHOICES = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "later", label: "Do it later" },
] as const;
type AddChoice = (typeof ADD_CHOICES)[number]["value"];
const RESUME_REASONS = ["Doctor's orders", "Symptoms returned", "Retrying", "Restarting regimen", "Other"] as const;

export default function MedicationDetailScreen() {
  const { id, action, date: actionDate, reason: actionReason } = useLocalSearchParams<{
    id: string;
    action?: string;
    date?: string;
    reason?: string;
  }>();
  const [medication, setMedication] = useState<Medication | null>(null);
  const [refillHistory, setRefillHistory] = useState<MedicationRefill[]>([]);
  const [doseHistory, setDoseHistory] = useState<DoseHistoryEntry[]>([]);
  const [groupDoseOverrides, setGroupDoseOverrides] = useState<GroupDoseOverride[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [refillSheetMode, setRefillSheetMode] = useState<'refill' | 'adjust' | null>(null);
  const [editingRefill, setEditingRefill] = useState<MedicationRefill | null>(null);
  const [logDoseOpen, setLogDoseOpen] = useState(false);
  const [sideEffectsOpen, setSideEffectsOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [statusSheetDirection, setStatusSheetDirection] = useState<'discontinue' | 'resume' | null>(null);
  const [updateDoseOpen, setUpdateDoseOpen] = useState(false);
  const [links, setLinks] = useState<ReplacementLinks | null>(null);
  // Starting values for the discontinue sheet (e.g. reason "Dose change" and
  // the day before a replacement started), from a deep link or a notice.
  const [statusInit, setStatusInit] = useState<{ reason?: string; day?: string } | null>(null);
  const [refillRedirectDismissed, setRefillRedirectDismissed] = useState(false);

  // Lets the medications list's quick-actions menu jump straight into a
  // specific sheet (?action=logDose etc.) instead of just landing on this
  // screen and making the user tap the right button themselves. Adjusted
  // during render (React's documented pattern for "adjusting state when a
  // prop changes", same as EditForm-adjacent screens' lastProfileId reset
  // elsewhere in this app) rather than in an effect, so it can't cause the
  // extra render pass a setState-in-effect would. consumedAction guards
  // against reopening the same sheet every time this screen regains focus
  // (e.g. after the opened sheet's own onClose navigates back here) — the
  // URL still carries ?action=..., but only a *new* value re-triggers.
  const [consumedAction, setConsumedAction] = useState<string | null>(null);
  if (action && action !== consumedAction) {
    setConsumedAction(action);
    switch (action) {
      case 'edit':
        setEditing(true);
        break;
      case 'logDose':
        setLogDoseOpen(true);
        break;
      case 'refill':
      case 'adjust':
        setRefillSheetMode(action);
        break;
      case 'refillHistory':
        // History is already a section on this screen — nothing to open.
        break;
      case 'sideEffects':
        setSideEffectsOpen(true);
        break;
      case 'notes':
        setNotesOpen(true);
        break;
      case 'updateDose':
        setUpdateDoseOpen(true);
        break;
      case 'discontinue':
      case 'resume':
        if (action === 'discontinue') {
          setStatusInit({
            reason: actionReason,
            day: actionDate && DATE_RE.test(actionDate) ? actionDate : undefined,
          });
        }
        setStatusSheetDirection(action);
        break;
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const med = await getMedication(id);
      setMedication(med);
      setRefillHistory(med.inventory_enabled ? await getRefillHistory(id) : []);
      setDoseHistory(await getDoseHistory(id));
      setGroupDoseOverrides((await getGroupDoseOverridesByMedication(med.profile_id)).get(id) ?? []);
      // Replacement links are a nicety: a failure here must not hide the screen.
      try {
        setLinks(await getReplacementLinks(med));
      } catch {
        setLinks(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load medication');
    } finally {
      setLoading(false);
    }
  }, [id]);

  function handleDeleteRefill(entry: MedicationRefill) {
    const unit = medication?.inventory_unit ?? '';
    confirmDestructive(
      'Delete refill?',
      `Delete the ${entry.refill_date} refill of ${entry.amount} ${unit}? Your current count will go down by ${entry.amount} ${unit}.`,
      'Delete',
      async () => {
        try {
          await deleteRefill(entry.id);
          await load();
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Failed to delete refill');
        }
      },
    );
  }

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  if (loading) {
    return (
      <Screen edges={['left', 'right', 'bottom']} scroll={false} contentClassName="items-center justify-center">
        <ActivityIndicator />
      </Screen>
    );
  }

  if (error || !medication) {
    return (
      <Screen edges={['left', 'right', 'bottom']} scroll={false} contentClassName="items-center justify-center">
        <Text className="text-sm text-status-danger dark:text-status-danger">{error ?? 'Medication not found'}</Text>
      </Screen>
    );
  }

  if (editing) {
    return (
      <MedicationWizard
        mode="edit"
        medication={medication}
        onCancel={() => setEditing(false)}
        onSaved={async () => {
          setEditing(false);
          await load();
        }}
      />
    );
  }

  // Tracking can be on with no starting quantity entered (the count is then
  // unknown); refill actions must still be reachable so a refill-date alert
  // has somewhere to go. Projections need a known count.
  const hasInventory = medication.inventory_enabled;
  const hasCount = medication.current_quantity != null;
  const daysLeft = hasInventory && hasCount ? daysUntilRunout(medication, groupDoseOverrides) : null;

  // Stack screen with its own header: bottom inset only.
  return (
    <Screen edges={['left', 'right', 'bottom']} contentClassName="gap-4 pt-4">
      <View className="gap-2">
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
          <MedName name={medication.name} dose={medication.dose} className="text-2xl font-bold" />
          <MedTypeBadge type={medication.medication_type} />
          {!medication.active ? (
            <View className="rounded-full bg-status-warning/10 px-2 py-0.5">
              <Text className="text-xs font-medium text-status-warning dark:text-status-warning">Discontinued</Text>
            </View>
          ) : null}
        </View>
      </View>

      {links?.replaces ? (
        <Card flat className="gap-1">
          <Text className="text-sm">
            Replaces {formatMedicationNameDose(links.replaces.medication)}
            {links.replaces.endedOn
              ? `, ended ${formatDate(links.replaces.endedOn)}${links.replaces.endReason ? ` (${links.replaces.endReason})` : ''}`
              : ', which is still active'}
          </Text>
          {links.replaces.medication.active ? (
            <Button
              label="End the old medication"
              variant="secondary"
              onPress={() =>
                router.push({
                  pathname: '/medications/[id]',
                  params: {
                    id: links.replaces!.medication.id,
                    action: 'discontinue',
                    reason: 'Dose change',
                    date: dayBeforeLocalDate(medication.start_date ?? localDateString()),
                  },
                })
              }
            />
          ) : null}
        </Card>
      ) : null}
      {links?.replacedBy ? (
        <Card flat className="gap-1">
          <Text className="text-sm">
            Replaced by {formatMedicationNameDose(links.replacedBy)}
            {links.replacedBy.start_date ? `, started ${formatDate(links.replacedBy.start_date)}` : ''}
            {medication.active ? ', but this one is still active' : ''}
          </Text>
          <Button
            label={`Open ${links.replacedBy.name}`}
            variant="secondary"
            onPress={() => router.push({ pathname: '/medications/[id]', params: { id: links.replacedBy!.id } })}
          />
          {medication.active ? (
            <Button
              label="Discontinue this one"
              variant="secondary"
              onPress={() => {
                setStatusInit({
                  reason: 'Dose change',
                  day: dayBeforeLocalDate(links.replacedBy!.start_date ?? localDateString()),
                });
                setStatusSheetDirection('discontinue');
              }}
            />
          ) : null}
        </Card>
      ) : null}

      <Card flat className="gap-3">
        <DetailRow label="Type" value={MEDICATION_TYPE_LABELS[medication.medication_type]} />
        <DetailRow label="Schedule" value={scheduleSummary(medication)} />
        {medication.instructions ? <DetailRow label="Instructions" value={medication.instructions} /> : null}
        <DetailRow
          label="Dose per intake"
          value={`${medication.quantity_per_dose} ${medication.inventory_unit || (medication.quantity_per_dose === 1 ? 'unit' : 'units')}`}
        />

        {hasInventory ? (
          <DetailRow
            label="Inventory"
            value={
              hasCount
                ? `${medication.current_quantity} ${medication.starting_quantity != null ? `of ${medication.starting_quantity} ` : ''}${medication.inventory_unit} left${
                    daysLeft != null ? ` · ~${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left` : ''
                  }${(medication.current_quantity ?? 0) <= medication.low_supply_threshold ? ' · Low supply' : ''}`
                : 'Stock count not set — log a refill or adjust the quantity'
            }
          />
        ) : null}

        {hasInventory && medication.next_refill_date ? (
          <DetailRow label="Next refill" value={formatDate(medication.next_refill_date)} />
        ) : null}
      </Card>

      <View className="gap-2">
        <Button label="Log Dose" onPress={() => setLogDoseOpen(true)} />

        {hasInventory ? (
          <View className="flex-row gap-2">
            <Button label="Log Refill" variant="secondary" className="flex-1" onPress={() => setRefillSheetMode('refill')} />
            <Button label="Adjust Quantity" variant="secondary" className="flex-1" onPress={() => setRefillSheetMode('adjust')} />
          </View>
        ) : null}

        <View className="flex-row gap-2">
          <Button label="Edit" variant="secondary" className="flex-1" onPress={() => setEditing(true)} />
          <Button
            label={medication.active ? 'Discontinue' : 'Resume'}
            variant="secondary"
            className="flex-1"
            labelClassName={medication.active ? 'text-status-danger dark:text-status-danger' : undefined}
            onPress={() => setStatusSheetDirection(medication.active ? 'discontinue' : 'resume')}
          />
        </View>

        <View className="flex-row gap-2">
          <Button label="Update Prescribed Dose" variant="secondary" className="flex-1" onPress={() => setUpdateDoseOpen(true)} />
          <Button label="Side Effects" variant="secondary" className="flex-1" onPress={() => setSideEffectsOpen(true)} />
        </View>

        <Button label="Notes" variant="secondary" onPress={() => setNotesOpen(true)} />
      </View>

      {hasInventory && refillHistory.length > 0 ? (
        <View className="gap-2">
          <SectionTitle>Refill History</SectionTitle>
          <Card flat className="p-3">
            {refillHistory.map((entry) => (
              <RefillHistoryRow
                key={entry.id}
                entry={entry}
                unit={medication.inventory_unit}
                onEdit={() => setEditingRefill(entry)}
                onDelete={() => handleDeleteRefill(entry)}
              />
            ))}
          </Card>
        </View>
      ) : null}

      {doseHistory.length > 0 ? (
        <View className="gap-2">
          <SectionTitle>Dose & Status History</SectionTitle>
          <Card flat className="p-3">
            {doseHistory.map((entry) => (
              <DoseHistoryRow key={`${entry.type}-${entry.data.id}`} entry={entry} onChanged={load} />
            ))}
          </Card>
        </View>
      ) : null}

      {hasInventory && editingRefill ? (
        <EditRefillSheet
          refill={editingRefill}
          medication={medication}
          onClose={() => setEditingRefill(null)}
          onSaved={async () => {
            setEditingRefill(null);
            await load();
          }}
        />
      ) : null}

      {hasInventory && refillSheetMode === 'refill' && links?.replacedBy && !refillRedirectDismissed ? (
        <FormSheet
          title="Log it on the new medication?"
          subtitle={`This medication was replaced by ${formatMedicationNameDose(links.replacedBy)}. A refill for the new strength belongs there.`}
          onClose={() => setRefillSheetMode(null)}
          footer={
            <>
              <Button label="Log it here anyway" variant="secondary" className="flex-1" onPress={() => setRefillRedirectDismissed(true)} />
              <Button
                label={`Log on ${links.replacedBy.name}`}
                className="flex-1"
                onPress={() => {
                  const target = links.replacedBy!.id;
                  setRefillSheetMode(null);
                  router.push({ pathname: '/medications/[id]', params: { id: target, action: 'refill' } });
                }}
              />
            </>
          }>
          <Text muted className="text-sm">
            Logging it on the old record would add pills to a medication you have stopped.
          </Text>
        </FormSheet>
      ) : hasInventory && refillSheetMode ? (
        <RefillSheet
          mode={refillSheetMode}
          medication={medication}
          groupDoseOverrides={groupDoseOverrides}
          onClose={() => {
            setRefillSheetMode(null);
            setRefillRedirectDismissed(false);
          }}
          onSaved={async () => {
            setRefillSheetMode(null);
            setRefillRedirectDismissed(false);
            await load();
          }}
        />
      ) : null}

      {logDoseOpen ? (
        <LogDoseSheet
          medication={medication}
          initialDate={actionDate && DATE_RE.test(actionDate) ? actionDate : undefined}
          onClose={() => setLogDoseOpen(false)}
          onSaved={async () => {
            setLogDoseOpen(false);
            await load();
          }}
        />
      ) : null}

      {sideEffectsOpen ? <SideEffectsSheet medication={medication} onClose={() => setSideEffectsOpen(false)} /> : null}

      {notesOpen ? <NotesSheet medication={medication} onClose={() => setNotesOpen(false)} /> : null}

      {statusSheetDirection ? (
        <StatusChangeSheet
          direction={statusSheetDirection}
          medication={medication}
          initialReason={statusInit?.reason}
          initialDay={statusInit?.day}
          onClose={() => {
            setStatusSheetDirection(null);
            setStatusInit(null);
          }}
          onSaved={async () => {
            setStatusSheetDirection(null);
            setStatusInit(null);
            resyncIfRemindersEnabled();
            await load();
          }}
        />
      ) : null}

      {updateDoseOpen ? (
        <UpdatePrescribedDoseSheet
          medication={medication}
          onClose={() => setUpdateDoseOpen(false)}
          onSaved={async () => {
            setUpdateDoseOpen(false);
            await load();
          }}
          onStartNew={(doseAmount, doseUnit, startsOn) => {
            setUpdateDoseOpen(false);
            router.push({
              pathname: '/medications/new',
              params: { replaces: medication.id, doseAmount, doseUnit, startDate: startsOn },
            });
          }}
        />
      ) : null}
    </Screen>
  );
}

function formatNoteDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * Port of rx-tracker-web's NotesModal: the medication's instructions (read
 * only) plus free-form notes the user can add, edit and delete.
 */
function NotesSheet({ medication, onClose }: { medication: Medication; onClose: () => void }) {
  const [notes, setNotes] = useState<MedicationNote[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [busy, setBusy] = useState(false);
  const instructions = medication.instructions?.trim();

  const load = useCallback(async () => {
    try {
      setNotes(await getNotes(medication.id));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Couldn't load notes");
    }
  }, [medication.id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function run(action: () => Promise<void>, fallback: string) {
    setFormError(null);
    setBusy(true);
    try {
      await action();
      await load();
      return true;
    } catch (e) {
      setFormError(e instanceof Error ? e.message : fallback);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd() {
    const text = draft.trim();
    if (!text) return;
    if (await run(() => addNote(medication.id, text), "Couldn't save this note")) {
      setDraft('');
      setShowAddForm(false);
    }
  }

  async function handleSaveEdit(id: string) {
    const text = editingText.trim();
    if (!text) return;
    if (await run(() => updateNote(id, text), "Couldn't save this note")) {
      setEditingId(null);
      setEditingText('');
    }
  }

  function confirmDelete(entry: MedicationNote) {
    confirmDestructive('Delete this note?', 'This note will be removed.', 'Delete', () => {
      run(() => deleteNote(entry.id), "Couldn't delete this note");
    });
  }

  return (
    <FormSheet
      title="Notes"
      subtitle={`${medication.name}${medication.dose ? ` — ${medication.dose}` : ''}`}
      onClose={onClose}
      dismissible={!busy}
      error={formError ?? loadError}
      footer={<Button label="Done" variant="ghost" className="flex-1" onPress={onClose} disabled={busy} />}>
      {instructions ? (
        <View className="gap-1">
          <Text muted className="text-sm">
            Instructions (from medication record)
          </Text>
          <Text className="text-base">{instructions}</Text>
        </View>
      ) : null}

      {notes === null && !loadError ? <ActivityIndicator /> : null}

      {notes?.length === 0 && !instructions ? (
        <Text muted className="text-sm">
          No notes yet. Add one below.
        </Text>
      ) : null}

      {notes?.map((entry) => (
        <View key={entry.id} className="gap-2 rounded-card border border-brand-border p-3 dark:border-night-border">
          {editingId === entry.id ? (
            <>
              <Input
                className="min-h-24"
                style={{ textAlignVertical: 'top' }}
                value={editingText}
                onChangeText={setEditingText}
                maxLength={5000}
                multiline
              />
              <View className="flex-row gap-2">
                <Button
                  label={busy ? 'Saving…' : 'Save'}
                  size="compact"
                  loading={busy}
                  disabled={!editingText.trim()}
                  onPress={() => handleSaveEdit(entry.id)}
                />
                <Button
                  label="Cancel"
                  size="compact"
                  variant="ghost"
                  disabled={busy}
                  onPress={() => {
                    setEditingId(null);
                    setEditingText('');
                  }}
                />
              </View>
            </>
          ) : (
            <>
              <Text className="text-base">{entry.note}</Text>
              <Text muted className="text-xs">
                Added {formatNoteDate(entry.created_at)}
                {entry.updated_at && entry.updated_at !== entry.created_at ? ` · Edited ${formatNoteDate(entry.updated_at)}` : ''}
              </Text>
              <View className="flex-row gap-4">
                <Pressable
                  className="min-h-11 justify-center"
                  hitSlop={8}
                  disabled={busy}
                  onPress={() => {
                    setEditingId(entry.id);
                    setEditingText(entry.note);
                  }}>
                  <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">Edit</Text>
                </Pressable>
                <Pressable className="min-h-11 justify-center" hitSlop={8} disabled={busy} onPress={() => confirmDelete(entry)}>
                  <Text className="text-sm font-semibold text-status-danger dark:text-status-danger">Delete</Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      ))}

      {showAddForm ? (
        <View className="gap-2">
          <Input
            className="min-h-24"
            style={{ textAlignVertical: 'top' }}
            value={draft}
            onChangeText={setDraft}
            placeholder="Enter note…"
            maxLength={5000}
            multiline
          />
          <View className="flex-row gap-2">
            <Button
              label={busy ? 'Saving…' : 'Save note'}
              size="compact"
              loading={busy}
              disabled={!draft.trim()}
              onPress={handleAdd}
            />
            <Button
              label="Cancel"
              size="compact"
              variant="ghost"
              disabled={busy}
              onPress={() => {
                setDraft('');
                setShowAddForm(false);
              }}
            />
          </View>
        </View>
      ) : (
        <Pressable className="min-h-11 justify-center self-start" hitSlop={8} onPress={() => setShowAddForm(true)}>
          <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">+ Add new note</Text>
        </Pressable>
      )}
    </FormSheet>
  );
}

function RefillHistoryRow({
  entry,
  unit,
  onEdit,
  onDelete,
}: {
  entry: MedicationRefill;
  unit: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const isAdjustment = entry.entry_type === 'adjustment';
  const sign = entry.amount >= 0 ? '+' : '';
  return (
    <View className="gap-0.5 border-b border-brand-border py-2 last:border-b-0 dark:border-night-border">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-semibold text-brand-navy dark:text-white">{entry.refill_date}</Text>
        {!isAdjustment ? (
          <View className="flex-row gap-4">
            <Pressable className="min-h-11 justify-center" hitSlop={8} onPress={onEdit}>
              <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">Edit</Text>
            </Pressable>
            <Pressable className="min-h-11 justify-center" hitSlop={8} onPress={onDelete}>
              <Text className="text-sm font-semibold text-status-danger">Delete</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      <Text muted className="text-xs">
        {isAdjustment ? 'Adjustment' : 'Refill'} · {sign}
        {entry.amount} {unit} · {entry.pills_on_hand} on hand after
      </Text>
      {entry.note ? (
        <Text muted className="text-xs italic">
          {entry.note}
        </Text>
      ) : null}
    </View>
  );
}

function DoseHistoryRow({ entry, onChanged }: { entry: DoseHistoryEntry; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(localDateFromTimestamp(entry.at));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      if (entry.type === 'dose_change') await updateDoseChangeDate(entry.data.id, date);
      else await updateStatusEventDate(entry.data.id, entry.data.event, date);
      setEditing(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update the date");
    } finally {
      setSaving(false);
    }
  }

  return (
    <View className="gap-0.5 border-b border-brand-border py-2 last:border-b-0 dark:border-night-border">
      <Text className="text-xs font-semibold text-brand-navy dark:text-white">{formatDate(localDateFromTimestamp(entry.at))}</Text>
      {entry.type === 'dose_change' ? (
        <Text muted className="text-xs">
          Dose changed
          {entry.data.old_dose_amount != null && ` from ${entry.data.old_dose_amount}${entry.data.old_dose_unit}`}
          {entry.data.new_dose_amount != null && ` to ${entry.data.new_dose_amount}${entry.data.new_dose_unit}`}
          {entry.data.comment && ` — ${entry.data.comment}`}
        </Text>
      ) : (
        <Text muted className="text-xs">
          {entry.data.event === 'discontinued' ? 'Discontinued' : 'Resumed'}
          {entry.data.reason && ` — ${entry.data.reason}`}
          {entry.data.comment && ` (${entry.data.comment})`}
        </Text>
      )}
      {editing ? (
        <View className="gap-2 pt-1">
          <DateField label="New date" value={date} onChange={setDate} maximumDate={new Date()} />
          {error ? <Text className="text-xs text-status-danger dark:text-status-danger">{error}</Text> : null}
          <View className="flex-row gap-2">
            <Button label="Cancel" variant="ghost" className="flex-1" onPress={() => setEditing(false)} disabled={saving} />
            <Button
              label={saving ? 'Saving…' : 'Save'}
              className="flex-1"
              loading={saving}
              disabled={!date || isFutureLocalDate(date)}
              onPress={save}
            />
          </View>
        </View>
      ) : (
        <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setEditing(true)}>
          <Text className="text-xs text-brand-blue underline dark:text-brand-blue">Edit date</Text>
        </Pressable>
      )}
    </View>
  );
}

function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return d.getFullYear() === Number(match[1]) && d.getMonth() === Number(match[2]) - 1 && d.getDate() === Number(match[3]);
}

function RefillSheet({
  mode,
  medication,
  groupDoseOverrides,
  onClose,
  onSaved,
}: {
  mode: 'refill' | 'adjust';
  medication: Medication;
  groupDoseOverrides: GroupDoseOverride[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [refillDate, setRefillDate] = useState(localDateString());
  const [amount, setAmount] = useState('');
  const [newQuantity, setNewQuantity] = useState(
    medication.current_quantity != null ? String(medication.current_quantity) : '0',
  );
  const [note, setNote] = useState('');
  const [nextRefill, setNextRefill] = useState(medication.next_refill_date ?? '');
  // Once the user edits the next refill date themselves, stop overwriting it
  // with a fresh suggestion as the amount / refill date change.
  const [nextRefillTouched, setNextRefillTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function suggest(amountText: string, dateText: string) {
    const amountValue = Number(amountText);
    if (nextRefillTouched || !amountText || !Number.isFinite(amountValue) || amountValue <= 0 || !isIsoDate(dateText)) return;
    setNextRefill(suggestNextRefillDate(medication, amountValue, dateText, groupDoseOverrides));
  }

  async function handleSubmit() {
    setFormError(null);
    if (mode === 'refill') {
      const amountValue = Number(amount);
      if (!amount || !Number.isFinite(amountValue) || amountValue < 0) {
        setFormError('Amount added must be zero or greater.');
        return;
      }
      const nextDate = nextRefill.trim();
      if (nextDate && !isIsoDate(nextDate)) {
        setFormError('Next refill date must be a valid date (YYYY-MM-DD).');
        return;
      }
      setSaving(true);
      try {
        await logRefill(medication.id, amountValue, null, note, refillDate);
        // The refill is committed at this point. If only the date update
        // fails, don't surface an error that invites retrying "Log Refill"
        // (which would add the refill a second time).
        if ((nextDate || null) !== (medication.next_refill_date ?? null)) {
          try {
            await setNextRefillDate(medication.id, nextDate || null);
          } catch {
            Alert.alert('Refill logged', "The next refill date couldn't be saved. Set it from Edit.");
          }
        }
        onSaved();
      } catch (e) {
        setFormError(e instanceof Error ? e.message : 'Failed to log refill');
      } finally {
        setSaving(false);
      }
    } else {
      const quantityValue = Number(newQuantity);
      if (!newQuantity || !Number.isFinite(quantityValue) || quantityValue < 0) {
        setFormError('Quantity must be zero or greater.');
        return;
      }
      setSaving(true);
      try {
        await adjustQuantity(medication.id, quantityValue, note);
        onSaved();
      } catch (e) {
        setFormError(e instanceof Error ? e.message : 'Failed to adjust quantity');
      } finally {
        setSaving(false);
      }
    }
  }

  return (
    <FormSheet
      title={mode === 'refill' ? 'Log Refill' : 'Adjust Quantity'}
      subtitle={`${medication.name}${medication.dose ? ` ${medication.dose}` : ''}`}
      onClose={onClose}
      error={formError}
      footer={
        <>
          <Button label="Cancel" variant="ghost" className="flex-1" onPress={onClose} disabled={saving} />
          <Button
            label={saving ? 'Saving…' : mode === 'refill' ? 'Log Refill' : 'Save'}
            className="flex-1"
            loading={saving}
            onPress={handleSubmit}
          />
        </>
      }>
      {mode === 'refill' ? (
        <>
          <DateField
            label="Refill date"
            value={refillDate}
            onChange={(v) => {
              setRefillDate(v);
              suggest(amount, v);
            }}
          />
          <Field
            label={`Amount added (${medication.inventory_unit})`}
            keyboardType="numeric"
            value={amount}
            onChangeText={(v) => {
              setAmount(v);
              suggest(v, refillDate);
            }}
            placeholder="e.g. 30"
          />
          <DateField
            label="Next refill date (optional)"
            value={nextRefill}
            clearable
            onChange={(v) => {
              setNextRefillTouched(true);
              setNextRefill(v);
            }}
          />
          <Text muted className="text-xs">
            Suggested from how long your supply lasts on the current schedule. Edit or clear it as needed.
          </Text>
          <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="e.g. 30-day supply" />
        </>
      ) : (
        <>
          <Text muted className="text-sm">
            Current count: {medication.current_quantity ?? 0} {medication.inventory_unit}
          </Text>
          <Field
            label={`Correct current quantity (${medication.inventory_unit})`}
            keyboardType="numeric"
            value={newQuantity}
            onChangeText={setNewQuantity}
          />
          <Field label="Reason (optional)" value={note} onChangeText={setNote} placeholder="e.g. recount, dropped a pill" />
        </>
      )}
    </FormSheet>
  );
}

function EditRefillSheet({
  refill,
  medication,
  onClose,
  onSaved,
}: {
  refill: MedicationRefill;
  medication: Medication;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [refillDate, setRefillDate] = useState(refill.refill_date);
  const [amount, setAmount] = useState(String(refill.amount));
  const [note, setNote] = useState(refill.note ?? '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit() {
    setFormError(null);
    const amountValue = Number(amount);
    if (!amount || !Number.isFinite(amountValue) || amountValue < 0) {
      setFormError('Amount added must be zero or greater.');
      return;
    }
    if (!DATE_RE.test(refillDate)) {
      setFormError('Refill date must be YYYY-MM-DD.');
      return;
    }
    setSaving(true);
    try {
      await updateRefill(refill.id, amountValue, refillDate, note);
      onSaved();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Failed to update refill');
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormSheet
      title="Edit Refill"
      subtitle={`${medication.name}${medication.dose ? ` ${medication.dose}` : ''}`}
      onClose={onClose}
      error={formError}
      footer={
        <>
          <Button label="Cancel" variant="ghost" className="flex-1" onPress={onClose} disabled={saving} />
          <Button label={saving ? 'Saving…' : 'Save'} className="flex-1" loading={saving} onPress={handleSubmit} />
        </>
      }>
      <DateField label="Refill date" value={refillDate} onChange={setRefillDate} />
      <Field
        label={`Amount added (${medication.inventory_unit})`}
        keyboardType="numeric"
        value={amount}
        onChangeText={setAmount}
      />
      <Field label="Note (optional)" value={note} onChangeText={setNote} />
      <Text muted className="text-xs">
        Changing the amount also adjusts your current count by the difference.
      </Text>
    </FormSheet>
  );
}

// Records a dose_amount/dose_unit change as its own history event, distinct
// from a full Edit — port of rx-tracker-web's UpdatePrescribedDoseModal.
function UpdatePrescribedDoseSheet({
  medication,
  onClose,
  onSaved,
  onStartNew,
}: {
  medication: Medication;
  onClose: () => void;
  onSaved: () => void;
  /** Open the add-medication screen pre-filled with the new strength. */
  onStartNew: (doseAmount: string, doseUnit: string, startsOn: string) => void;
}) {
  const [askingBottle, setAskingBottle] = useState(false);
  const [amount, setAmount] = useState(medication.dose_amount != null ? String(medication.dose_amount) : '');
  const [unit, setUnit] = useState(medication.dose_unit ?? '');
  const [reason, setReason] = useState('');
  const [startsOn, setStartsOn] = useState(todayLocalDate());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit() {
    setFormError(null);
    if (!startsOn || isFutureLocalDate(startsOn)) {
      setFormError("The start date can't be in the future.");
      return;
    }
    const amountValue = Number(amount);
    if (!amount.trim() || !Number.isFinite(amountValue) || amountValue <= 0) {
      setFormError('New dose amount must be greater than zero.');
      return;
    }
    // A different strength may be a new bottle: capsules and patches can't be
    // split, so they go straight to a new medication; other forms ask first.
    const strengthChanged =
      amountValue !== Number(medication.dose_amount ?? NaN) || unit.trim() !== (medication.dose_unit ?? '').trim();
    if (strengthChanged && isNonSplittableForm(medication.dose_form)) {
      onStartNew(String(amountValue), unit.trim(), startsOn);
      return;
    }
    if (strengthChanged && !askingBottle) {
      setAskingBottle(true);
      return;
    }
    await saveSameBottle(amountValue);
  }

  async function saveSameBottle(amountValue: number) {
    setSaving(true);
    try {
      await updatePrescribedDose(medication.id, amountValue, unit, reason.trim(), startsOn);
      onSaved();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't update prescribed dose");
      setSaving(false);
    }
  }

  if (askingBottle) {
    return (
      <FormSheet
        title="New bottle or same pills?"
        subtitle={`${medication.name} is changing to ${amount} ${unit}.`.trim()}
        onClose={onClose}
        error={formError}
        footer={
          <>
            <Button label="Back" variant="ghost" className="flex-1" onPress={() => setAskingBottle(false)} disabled={saving} />
            <Button
              label="Same pills"
              variant="secondary"
              className="flex-1"
              loading={saving}
              onPress={() => saveSameBottle(Number(amount))}
            />
            <Button
              label="New bottle or strength"
              className="flex-1"
              disabled={saving}
              onPress={() => onStartNew(String(Number(amount)), unit.trim(), startsOn)}
            />
          </>
        }>
        <Text muted className="text-sm">
          A new bottle or strength starts as a new medication, pre-filled from this one, so its refills and count stay separate.
          Same pills keeps this record and saves the dose change.
        </Text>
      </FormSheet>
    );
  }

  return (
    <FormSheet
      title="Update prescribed dose"
      subtitle={`Current dose: ${medication.dose_amount ?? ''} ${medication.dose_unit ?? ''}`.trim()}
      onClose={onClose}
      error={formError}
      footer={
        <>
          <Button label="Cancel" variant="ghost" className="flex-1" onPress={onClose} disabled={saving} />
          <Button label={saving ? 'Saving…' : 'Save dose change'} className="flex-1" loading={saving} onPress={handleSubmit} />
        </>
      }>
      <View className="flex-row gap-2">
        <View className="flex-[2]">
          <Field label="New dose amount" keyboardType="numeric" value={amount} onChangeText={setAmount} />
        </View>
        <View className="flex-1">
          <Field label="Unit" value={unit} onChangeText={setUnit} placeholder="mg" />
        </View>
      </View>
      <DateField label="Starts on" value={startsOn} onChange={setStartsOn} maximumDate={new Date()} />
      <Field
        label="Reason (optional)"
        className="min-h-20"
        style={{ textAlignVertical: 'top' }}
        value={reason}
        onChangeText={setReason}
        placeholder="e.g. Doctor increased dose at last visit"
        multiline
      />
    </FormSheet>
  );
}

function StatusChangeSheet({
  direction,
  medication,
  initialReason,
  initialDay,
  onClose,
  onSaved,
}: {
  direction: 'discontinue' | 'resume';
  medication: Medication;
  initialReason?: string;
  initialDay?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const reasons: readonly string[] = direction === 'discontinue' ? DISCONTINUE_REASONS : RESUME_REASONS;
  const [reason, setReason] = useState<string>(initialReason && reasons.includes(initialReason) ? initialReason : reasons[0]);
  const [comment, setComment] = useState('');
  const [effectiveDay, setEffectiveDay] = useState(
    initialDay && !isFutureLocalDate(initialDay) ? initialDay : todayLocalDate(),
  );
  // Results are tagged with the day they were fetched for, so a slow response
  // for a previous date is never applied to the current one.
  const [affected, setAffected] = useState<{ day: string; logs: DoseLog[] } | null>(null);
  const [choices, setChoices] = useState<AffectedChoices>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [addChoice, setAddChoice] = useState<AddChoice | null>(null);
  const { openReactionForm } = useReactionForm();
  const reactionType = direction === 'discontinue' ? REACTION_TYPES[reason] : undefined;

  const isPast = effectiveDay < todayLocalDate();

  // Backdated discontinue: list what was logged after the last day so the
  // user can keep, skip or delete it. Plain select; the RPC needs no tz logic.
  useEffect(() => {
    if (direction !== 'discontinue' || !isPast) return;
    let cancelled = false;
    getLogsAfterDate(medication.id, effectiveDay)
      .then((logs) => {
        if (!cancelled) setAffected({ day: effectiveDay, logs });
      })
      .catch(() => {
        if (!cancelled) setAffected({ day: effectiveDay, logs: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [direction, isPast, effectiveDay, medication.id]);

  // Only a backdated discontinue has anything to review.
  const reviewing = direction === 'discontinue' && isPast;
  const reviewReady = !reviewing || affected?.day === effectiveDay;
  const shownLogs = reviewing && affected?.day === effectiveDay ? affected.logs : [];

  function requestClose() {
    if (!saving) onClose();
  }

  async function handleSubmit() {
    setFormError(null);
    if (!effectiveDay || isFutureLocalDate(effectiveDay)) {
      setFormError("The date can't be in the future.");
      return;
    }
    if (!reviewReady) return;
    if (reactionType && !addChoice) {
      setFormError(`Choose whether to add this to your ${ALLERGY_LIST_TITLE} list.`);
      return;
    }
    setSaving(true);
    try {
      if (direction === 'discontinue') await deactivateMedication(medication.id, reason, comment, effectiveDay);
      else await activateMedication(medication.id, reason, comment, effectiveDay);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Something went wrong');
      setSaving(false);
      return;
    }
    // "Yes" is saved as a reminder too, so closing the form doesn't lose it;
    // saving the entry clears it.
    let reaction: PendingReaction | null = null;
    if (reactionType && (addChoice === 'yes' || addChoice === 'later')) {
      reaction = {
        medicationId: medication.id,
        medicationName: medication.name,
        profileId: medication.profile_id,
        allergyType: reactionType,
      };
      try {
        await savePendingReaction(reaction);
      } catch {
        if (addChoice === 'later') {
          Alert.alert("Couldn't save the reminder", `Add ${medication.name} from your profile instead.`);
        }
      }
    }
    // The status change is committed. If applying the review fails, keep it
    // and say so instead of pretending nothing happened.
    if (shownLogs.length > 0) {
      try {
        await applyAffectedLogActions(shownLogs.map((l) => ({ logId: l.id, action: choices[l.id] ?? 'keep' })));
      } catch (e) {
        Alert.alert(
          `${medication.name} was discontinued`,
          `But the dose changes failed: ${e instanceof Error ? e.message : "couldn't update those doses"}`,
        );
      }
    }
    setSaving(false);
    onSaved();
    if (reaction && addChoice === 'yes') openReactionForm(reaction);
  }

  return (
    <FormSheet
      title={`${direction === 'discontinue' ? 'Discontinue' : 'Resume'} — ${medication.name}`}
      onClose={requestClose}
      dismissible={!saving}
      error={formError}
      footer={
        <>
          <Button label="Cancel" variant="secondary" className="flex-1" onPress={requestClose} disabled={saving} />
          <Button
            label={saving ? (direction === 'discontinue' ? 'Discontinuing…' : 'Resuming…') : direction === 'discontinue' ? 'Discontinue Use' : 'Resume'}
            variant={direction === 'discontinue' ? 'danger' : 'primary'}
            className="flex-1"
            loading={saving}
            disabled={!reviewReady}
            onPress={handleSubmit}
          />
        </>
      }>
      <View className="gap-1">
        <Text className="text-sm">Reason</Text>
        <PillTabs
          variant="range"
          tabs={reasons.map((r) => ({ value: r, label: r }))}
          value={reason}
          onChange={setReason}
        />
      </View>
      {reactionType ? (
        <View className="gap-2 rounded-card border border-brand-border bg-brand-bg p-3 dark:border-night-border dark:bg-night-bg">
          <Text className="text-sm font-semibold">Add this to your “{ALLERGY_LIST_TITLE}” list?</Text>
          <View className="flex-row flex-wrap gap-1.5">
            {ADD_CHOICES.map((c) => (
              <TagPill key={c.value} label={c.label} selected={addChoice === c.value} onPress={() => setAddChoice(c.value)} />
            ))}
          </View>
        </View>
      ) : null}
      <DateField
        label={direction === 'discontinue' ? 'Last day taking it' : 'First day taking it again'}
        value={effectiveDay}
        onChange={(iso) => {
          setEffectiveDay(iso);
          setChoices({});
        }}
        maximumDate={new Date()}
        minimumDate={direction === 'discontinue' && medication.start_date ? new Date(`${medication.start_date}T00:00:00`) : undefined}
      />
      {shownLogs.length > 0 ? (
        <AffectedDosesReview
          logs={shownLogs}
          choices={choices}
          onChange={setChoices}
          inventoryUnit={medication.inventory_unit}
          inventoryEnabled={medication.inventory_enabled}
        />
      ) : null}
      <Field
        label="Comment (optional)"
        className="min-h-20"
        style={{ textAlignVertical: 'top' }}
        value={comment}
        onChangeText={setComment}
        multiline
      />
    </FormSheet>
  );
}

function nowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// Pads a single-digit hour ("9:05") to the two-digit form ("09:05") the
// ECMAScript date-time string format requires.
function normalizeTime(time: string): string {
  const [hours, minutes] = time.split(':');
  return `${hours.padStart(2, '0')}:${minutes}`;
}

function isTerminalSlot(status: DaySlot['status']): boolean {
  return status === 'taken' || status === 'skipped';
}

type GroupMemberRow = { group_id: string; medication_id: string; quantity_per_dose: number | null };

/**
 * Two-step "Log Dose" flow, ported from rx-tracker-web's LogPastDoseModal +
 * DoseEntryForm: step 1 picks a date and one of that date's non-terminal
 * (pending/missed) slots via generateDaySlots — the same slot list the
 * dashboard's Take flow uses — or "Log at a custom time instead" for a
 * free-form entry; step 2 records the actual time taken (and pain/mood/
 * note, when tracked) via recordDoseAtTime. An as_needed medication with
 * no group membership never gets a generateDaySlots slot at all, so it
 * skips straight to step 2.
 */
function LogDoseSheet({
  medication,
  initialDate,
  onClose,
  onSaved,
}: {
  medication: Medication;
  // Set when opened from a specific calendar day (?date=YYYY-MM-DD).
  initialDate?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const today = localDateString();
  const [date, setDate] = useState(initialDate && initialDate <= today ? initialDate : today);
  const [slot, setSlot] = useState<DaySlot | null>(null);
  const [entryStepChosen, setEntryStepChosen] = useState(false);

  const [groups, setGroups] = useState<MedicationGroup[]>([]);
  const [groupMembers, setGroupMembers] = useState<GroupMemberRow[]>([]);
  const [logs, setLogs] = useState<DoseLog[]>([]);
  const [loadingContext, setLoadingContext] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);

  const [time, setTime] = useState(nowHHMM);
  const [painLevel, setPainLevel] = useState(5);
  const [moodLevel, setMoodLevel] = useState(5);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [contextReloadToken, setContextReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingContext(true);
      setContextError(null);
      try {
        const [groupList, groupMemberList] = await Promise.all([
          getGroups(medication.profile_id),
          getGroupMembers(),
        ]);
        if (cancelled) return;
        setGroups(groupList);
        setGroupMembers(groupMemberList);
      } catch (e) {
        if (!cancelled) {
          setContextError(e instanceof Error ? e.message : 'Failed to load medication groups');
        }
      } finally {
        if (!cancelled) setLoadingContext(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [medication.profile_id, contextReloadToken]);

  const isGrouped = groupMembers.some((m) => m.medication_id === medication.id);
  // Gated on loadingContext so a PRN medication doesn't briefly skip to
  // step 2 before groupMembers has loaded and isGrouped is known.
  const resolvingPrnGrouping = medication.as_needed && loadingContext;
  const neverScheduled = medication.as_needed && !loadingContext && !contextError && !isGrouped;
  const entryStep = entryStepChosen || neverScheduled;

  const dateError = !DATE_RE.test(date)
    ? 'Enter a valid date (YYYY-MM-DD).'
    : date > today
      ? "Date can't be in the future."
      : null;
  const canLoadSlots = !dateError && !neverScheduled && !resolvingPrnGrouping && !contextError;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!canLoadSlots) {
        setLogs([]);
        return;
      }
      setLoadingLogs(true);
      try {
        const logData = await getTodayLogs(date);
        if (!cancelled) setLogs(logData);
      } catch (e) {
        if (!cancelled) {
          setContextError(e instanceof Error ? e.message : 'Failed to load doses for this date');
        }
      } finally {
        if (!cancelled) setLoadingLogs(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canLoadSlots, date]);

  const slots = useMemo<DaySlot[]>(() => {
    if (!canLoadSlots) return [];
    // This is the medication's own detail screen, not the Dashboard, so a
    // medication hidden from the dashboard (dashboard_enabled: false) must
    // still generate its normal slots here — same reasoning as History's
    // resolveHistoricalQuantityPerDose.
    return generateDaySlots(date, [medication], groups, groupMembers, logs, [], {
      ignoreDashboardVisibility: true,
    });
  }, [canLoadSlots, date, medication, groups, groupMembers, logs]);

  const pickableSlots = slots.filter((s) => !isTerminalSlot(s.status));
  const loadingSlots = resolvingPrnGrouping || loadingContext || loadingLogs;

  const trackPain = medicationTracksPain(medication);
  const trackMood = medicationTracksMood(medication);

  function pickSlot(s: DaySlot | null) {
    setSlot(s);
    setTime(s ? s.scheduledTime : nowHHMM());
    setEntryStepChosen(true);
  }

  async function handleSave() {
    setFormError(null);
    if (!TIME_RE.test(time)) {
      setFormError('Enter a valid time (hour 1–12, minute 00–59).');
      return;
    }
    const normalizedTime = normalizeTime(time);
    const takenAtIso = new Date(`${date}T${normalizedTime}:00`).toISOString();
    if (new Date(takenAtIso).getTime() > Date.now()) {
      setFormError("Time taken can't be in the future.");
      return;
    }
    setSaving(true);
    try {
      const scheduledTime = slot ? slot.scheduledTime : normalizedTime;
      const quantityPerDose = slot?.quantityPerDose ?? medication.quantity_per_dose;
      const trimmedNote = note.trim();
      const feedback: DoseFeedback | undefined =
        trackPain || trackMood || trimmedNote
          ? {
              ...(trackPain ? { painLevel } : {}),
              ...(trackMood ? { moodLevel } : {}),
              ...(trimmedNote ? { note: trimmedNote } : {}),
            }
          : undefined;
      await recordDoseAtTime(medication, date, scheduledTime, takenAtIso, quantityPerDose, feedback);
      onSaved();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't log dose");
      setSaving(false);
    }
  }

  const dateLabel = new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const contextLabel = slot
    ? `${dateLabel} · scheduled for ${to12h(slot.scheduledTime)}`
    : neverScheduled
      ? undefined
      : dateLabel;

  return (
    <FormSheet
      title="Log Dose"
      subtitle={`${medication.name}${medication.dose ? ` — ${medication.dose}` : ''}`}
      onClose={onClose}
      error={entryStep ? formError : null}
      footer={
        !entryStep ? (
          <>
            <Button label="Cancel" variant="ghost" className="flex-1" onPress={onClose} />
            <Button
              label="Log at a custom time instead"
              variant="secondary"
              className="flex-[2]"
              disabled={!!dateError}
              onPress={() => pickSlot(null)}
            />
          </>
        ) : (
          <>
            <Button label="Cancel" variant="ghost" className="flex-1" onPress={onClose} disabled={saving} />
            <Button label={saving ? 'Saving…' : 'Log Dose'} className="flex-1" loading={saving} onPress={handleSave} />
          </>
        )
      }>
      {!entryStep ? (
        <>
          <DateField
            label="Date"
            error={dateError ?? undefined}
            value={date}
            maximumDate={new Date()}
            onChange={(v) => {
              setDate(v);
              setSlot(null);
            }}
          />

          {contextError ? (
            <View className="gap-2">
              <Text className="text-sm text-status-danger dark:text-status-danger">
                Couldn&apos;t load medication groups. Try again before logging this dose.
              </Text>
              <Button label="Retry" variant="secondary" size="compact" className="self-start" onPress={() => setContextReloadToken((t) => t + 1)} />
            </View>
          ) : dateError ? null : loadingSlots ? (
            <ActivityIndicator />
          ) : pickableSlots.length > 0 ? (
            <View className="gap-2">
              {pickableSlots.map((s) => (
                <Pressable
                  key={s.scheduledTime}
                  accessibilityRole="button"
                  className="min-h-11 flex-row items-center justify-between rounded-control border border-brand-border px-3 py-2 active:bg-brand-bg dark:border-night-border dark:active:bg-night-selected"
                  onPress={() => pickSlot(s)}>
                  <Text className="text-sm font-semibold">{to12h(s.scheduledTime)}</Text>
                  {s.status === 'missed' ? <Badge variant="missed" /> : null}
                </Pressable>
              ))}
            </View>
          ) : (
            <Text muted className="text-sm">
              {slots.length === 0
                ? 'No scheduled doses for this date.'
                : 'Every scheduled dose for this date is already logged.'}
            </Text>
          )}
        </>
      ) : (
        <>
          {contextLabel ? (
            <Text muted className="text-sm">
              {contextLabel}
            </Text>
          ) : null}

          <TimeField label="Actual time taken" value={time} onChange={setTime} />

          {trackPain ? <LevelBlock label="Pain level" metric="pain" value={painLevel} onChange={setPainLevel} /> : null}
          {trackMood ? <LevelBlock label="Mood level" metric="mood" value={moodLevel} onChange={setMoodLevel} /> : null}

          <Field
            label="Notes (optional)"
            className="min-h-20"
            style={{ textAlignVertical: 'top' }}
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={255}
          />

          {!neverScheduled ? (
            <Pressable
              accessibilityRole="button"
              className="min-h-11 justify-center self-start"
              onPress={() => setEntryStepChosen(false)}
              disabled={saving}
              hitSlop={8}>
              <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">← Back</Text>
            </Pressable>
          ) : null}
        </>
      )}
    </FormSheet>
  );
}

/**
 * Mirrors web's SideEffectModal: one form (date + severity + a multi-select
 * tag picker + a note) submitting one `side_effects` row per selected tag,
 * plus a delete-able list of this medication's existing entries below it.
 */
function SideEffectsSheet({
  medication,
  onClose,
}: {
  medication: Medication;
  onClose: () => void;
}) {
  const [occurredDate, setOccurredDate] = useState(localDateString());
  const [severity, setSeverity] = useState<SideEffectSeverity>('mild');
  const [tags, setTags] = useState<SideEffectTag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [entries, setEntries] = useState<SideEffect[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [manageTagsOpen, setManageTagsOpen] = useState(false);
  const [showAddTag, setShowAddTag] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [addingTag, setAddingTag] = useState(false);

  // See RefillSheet/Dashboard's identical guard: bumped on every load() call
  // so a slower, stale response can't overwrite state a newer call already
  // set.
  const requestIdRef = useRef(0);

  const busy = saving || deletingId !== null || addingTag;

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [tagList, sideEffects] = await Promise.all([
        getSideEffectTags(),
        getSideEffects(medication.id),
      ]);
      if (requestIdRef.current !== requestId) return;
      setTags(tagList);
      setEntries(sideEffects);
      // A tag deleted (e.g. via Manage tags) while still checked in the
      // picker would otherwise linger in selectedTagIds — resolving to no
      // descriptions at submit time, so it'd silently "succeed" without
      // writing anything.
      const validTagIds = new Set(tagList.map((t) => t.id));
      setSelectedTagIds((prev) => {
        const next = new Set([...prev].filter((id) => validTagIds.has(id)));
        return next.size === prev.size ? prev : next;
      });
    } catch (e) {
      if (requestIdRef.current !== requestId) return;
      setLoadError(e instanceof Error ? e.message : 'Failed to load side effects');
    } finally {
      if (requestIdRef.current === requestId) setLoading(false);
    }
  }, [medication.id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  function toggleTag(id: string) {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleAddTag() {
    const name = newTagName.trim();
    if (!name) return;
    setFormError(null);
    setAddingTag(true);
    try {
      const tag = await createSideEffectTag(name);
      setTags((prev) => [...prev, tag]);
      setSelectedTagIds((prev) => new Set(prev).add(tag.id));
      setNewTagName('');
      setShowAddTag(false);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't add side effect");
    } finally {
      setAddingTag(false);
    }
  }

  function requestClose() {
    if (!busy) onClose();
  }

  // Mirrors web's SideEffectTagPicker visibleTags: always-show tags, plus
  // any selected tag whose always_show is off — so picking one doesn't
  // make it disappear from this same form before it's saved.
  const visibleTags = [
    ...tags.filter((t) => t.always_show),
    ...tags.filter((t) => !t.always_show && selectedTagIds.has(t.id)),
  ];

  async function handleSubmit() {
    setFormError(null);
    // Resolve against the current tag list rather than trusting
    // selectedTagIds.size alone — a stale id (e.g. from a tag deleted
    // elsewhere) would otherwise pass this guard and then submit as a
    // silent no-op.
    const descriptions = tags.filter((t) => selectedTagIds.has(t.id)).map((t) => t.name);
    if (descriptions.length === 0) {
      setFormError('Select at least one side effect.');
      return;
    }
    setSaving(true);
    try {
      await addSideEffects(medication.id, {
        occurred_date: occurredDate,
        descriptions,
        severity,
        note,
      });
      setSelectedTagIds(new Set());
      setNote('');
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Failed to log side effect');
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete(entry: SideEffect) {
    confirmDestructive(
      'Delete this entry?',
      `"${entry.description}" on ${entry.occurred_date} will be removed.`,
      'Delete',
      async () => {
        setFormError(null);
        setDeletingId(entry.id);
        try {
          await deleteSideEffect(entry.id);
          await load();
        } catch (e) {
          setFormError(e instanceof Error ? e.message : "Couldn't delete this entry");
        } finally {
          setDeletingId(null);
        }
      },
    );
  }

  return (
    <FormSheet
      title="Side Effects"
      subtitle={`${medication.name}${medication.dose ? ` — ${medication.dose}` : ''}`}
      onClose={requestClose}
      dismissible={!busy}
      error={formError}
      footer={<Button label="Done" variant="ghost" className="flex-1" onPress={requestClose} disabled={busy} />}>
      <DateField label="Date" value={occurredDate} onChange={setOccurredDate} maximumDate={new Date()} />

      <View className="gap-1">
        <Text className="text-sm">Severity</Text>
        <PillTabs variant="range" tabs={SEVERITY_OPTIONS} value={severity} onChange={setSeverity} />
      </View>

      <View className="gap-2">
        <View className="flex-row items-center justify-between">
          <Text className="text-sm">Side effects</Text>
          <View className="flex-row gap-4">
            <Pressable className="min-h-11 justify-center" onPress={() => setShowAddTag((v) => !v)} hitSlop={8}>
              <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">+ Add new tag</Text>
            </Pressable>
            <Pressable className="min-h-11 justify-center" onPress={() => setManageTagsOpen(true)} hitSlop={8}>
              <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">Manage tags</Text>
            </Pressable>
          </View>
        </View>
        {loading ? (
          <ActivityIndicator />
        ) : (
          <View className="flex-row flex-wrap gap-1.5">
            {visibleTags.length === 0 ? (
              <Text muted className="text-sm">
                No side effects yet.
              </Text>
            ) : null}
            {visibleTags.map((tag) => (
              <TagPill key={tag.id} label={tag.name} selected={selectedTagIds.has(tag.id)} onPress={() => toggleTag(tag.id)} />
            ))}
          </View>
        )}
      </View>

      {showAddTag ? (
        <View className="flex-row items-center gap-2">
          <Input
            className="flex-1"
            value={newTagName}
            onChangeText={setNewTagName}
            placeholder="Side effect name"
            maxLength={30}
            onSubmitEditing={handleAddTag}
          />
          <Button label="Add" size="compact" loading={addingTag} disabled={!newTagName.trim()} onPress={handleAddTag} />
        </View>
      ) : null}

      <Field
        label="Notes (optional)"
        className="min-h-20"
        style={{ textAlignVertical: 'top' }}
        value={note}
        onChangeText={setNote}
        multiline
      />

      <Button
        label={saving ? 'Saving…' : 'Add side effect'}
        size="compact"
        className="self-start"
        loading={saving}
        disabled={selectedTagIds.size === 0}
        onPress={handleSubmit}
      />

      <View className="gap-2">
        <Text className="text-sm font-bold text-brand-navy dark:text-white">Logged side effects</Text>

        {loadError ? <Text className="text-sm text-status-danger dark:text-status-danger">{loadError}</Text> : null}

        {!loading && entries.length === 0 ? (
          <Text muted className="text-sm">
            No side effects logged yet.
          </Text>
        ) : null}

        {entries.map((entry) => (
          <View
            key={entry.id}
            className="flex-row items-start justify-between gap-2 rounded-card border border-brand-border p-3 dark:border-night-border">
            <View className="flex-1 gap-0.5">
              <View className="flex-row flex-wrap items-center gap-2">
                <View className={cn('rounded-full px-2 py-0.5', SEVERITY_BG[entry.severity])}>
                  <Text className={cn('text-xs font-medium capitalize', SEVERITY_FG[entry.severity])}>{entry.severity}</Text>
                </View>
                <Text className="text-sm">{entry.description}</Text>
              </View>
              <Text muted className="text-xs">
                {entry.occurred_date}
              </Text>
              {entry.note ? (
                <Text muted className="text-xs italic">
                  {entry.note}
                </Text>
              ) : null}
            </View>
            <Pressable className="min-h-11 justify-center" onPress={() => confirmDelete(entry)} disabled={deletingId === entry.id} hitSlop={8}>
              <Text className="text-sm font-semibold text-status-danger dark:text-status-danger">
                {deletingId === entry.id ? '…' : 'Delete'}
              </Text>
            </Pressable>
          </View>
        ))}
      </View>

      {manageTagsOpen ? (
        <ManageSideEffectTagsSheet tags={tags} onClose={() => setManageTagsOpen(false)} onChanged={load} />
      ) : null}
    </FormSheet>
  );
}

/**
 * Reuses PR #16's mood-tag-management sheet (pain-mood.tsx's
 * ManageTagsSheet) as the template — same structure, different
 * table/functions (side_effect_tags instead of mood_tags).
 */
function ManageSideEffectTagsSheet({
  tags,
  onClose,
  onChanged,
}: {
  tags: SideEffectTag[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [localTags, setLocalTags] = useState(tags);
  const [newTagName, setNewTagName] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const busy = adding || busyId !== null;

  function requestClose() {
    if (!busy) onClose();
  }

  async function handleAdd() {
    const name = newTagName.trim();
    if (!name) return;
    setError(null);
    setAdding(true);
    try {
      const tag = await createSideEffectTag(name);
      setLocalTags((prev) => [...prev, tag]);
      setNewTagName('');
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add tag");
    } finally {
      setAdding(false);
    }
  }

  function startEditing(tag: SideEffectTag) {
    setEditingId(tag.id);
    setEditingName(tag.name);
  }

  async function handleRename(id: string) {
    const name = editingName.trim();
    if (!name) return;
    setError(null);
    setBusyId(id);
    try {
      await renameSideEffectTag(id, name);
      setLocalTags((prev) => prev.map((t) => (t.id === id ? { ...t, name } : t)));
      setEditingId(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't rename tag");
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleAlwaysShow(tag: SideEffectTag) {
    setError(null);
    setBusyId(tag.id);
    try {
      await setSideEffectTagAlwaysShow(tag.id, !tag.always_show);
      setLocalTags((prev) =>
        prev.map((t) => (t.id === tag.id ? { ...t, always_show: !t.always_show } : t)),
      );
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update tag");
    } finally {
      setBusyId(null);
    }
  }

  function confirmDelete(tag: SideEffectTag) {
    confirmDestructive(
      'Delete this tag?',
      `"${tag.name}" will be removed from the tag picker.`,
      'Delete',
      async () => {
        setError(null);
        setBusyId(tag.id);
        try {
          await deleteSideEffectTag(tag.id);
          setLocalTags((prev) => prev.filter((t) => t.id !== tag.id));
          onChanged();
        } catch (e) {
          setError(e instanceof Error ? e.message : "Couldn't delete tag");
        } finally {
          setBusyId(null);
        }
      },
    );
  }

  return (
    <Sheet onClose={requestClose} dismissible={!busy}>
      <Text className="mb-3 text-lg font-bold text-brand-navy dark:text-white">Manage tags</Text>

      {error ? <Text className="mb-2 text-sm text-status-danger dark:text-status-danger">{error}</Text> : null}

      <ScrollView className="max-h-[360px]">
        <View className="gap-2">
          {localTags.length === 0 ? (
            <Text muted className="text-sm">
              No tags yet.
            </Text>
          ) : null}
          {localTags.map((tag) => (
            <View key={tag.id} className="gap-1 rounded-control border border-brand-border p-2 dark:border-night-border">
              <View className="flex-row items-center justify-between gap-3">
                {editingId === tag.id ? (
                  <Input
                    className="flex-1 py-1"
                    value={editingName}
                    onChangeText={setEditingName}
                    autoFocus
                    onSubmitEditing={() => handleRename(tag.id)}
                  />
                ) : (
                  <Pressable className="min-h-11 flex-1 justify-center" onPress={() => startEditing(tag)}>
                    <Text className="text-sm font-semibold">{tag.name}</Text>
                  </Pressable>
                )}
                {editingId === tag.id ? (
                  <Pressable className="min-h-11 justify-center" onPress={() => handleRename(tag.id)} disabled={busyId === tag.id} hitSlop={8}>
                    <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">Save</Text>
                  </Pressable>
                ) : (
                  <Pressable className="min-h-11 justify-center" onPress={() => confirmDelete(tag)} disabled={busyId === tag.id} hitSlop={8}>
                    <Text className="text-sm font-semibold text-status-danger dark:text-status-danger">Delete</Text>
                  </Pressable>
                )}
              </View>
              <SwitchRow
                className="py-0"
                label="Always show"
                value={tag.always_show}
                onValueChange={() => handleToggleAlwaysShow(tag)}
                disabled={busyId === tag.id}
              />
            </View>
          ))}
        </View>
      </ScrollView>

      <View className="mt-3 flex-row items-center gap-2">
        <Input className="flex-1" value={newTagName} onChangeText={setNewTagName} placeholder="New tag name" onSubmitEditing={handleAdd} />
        <Button label="Add" loading={adding} disabled={!newTagName.trim()} onPress={handleAdd} className="min-w-[72px]" />
      </View>

      <Button label="Done" variant="ghost" className="mt-3" onPress={requestClose} disabled={busy} />
    </Sheet>
  );
}

// Level picker block: label plus the 1–10 grid (DESIGN.md 6.3 / 9.1).
function LevelBlock({
  label,
  metric,
  value,
  onChange,
}: {
  label: string;
  metric: WellbeingMetric;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <View className="gap-1.5">
      <Text className="text-sm">{label}</Text>
      <LevelGrid metric={metric} value={value} onChange={onChange} />
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="gap-0.5">
      <Text muted className="text-xs">
        {label}
      </Text>
      <Text className="text-sm font-medium">{value}</Text>
    </View>
  );
}
