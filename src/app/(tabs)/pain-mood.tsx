import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useWindowDimensions, ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';

import { TrendChart } from '@/components/TrendChart';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Card } from '@/components/ui/card';
import { SwitchRow } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/field';
import { LimitedNoteField } from '@/components/ui/limited-note-field';
import { LevelGrid } from '@/components/ui/level-grid';
import { PillTab, PillTabs } from '@/components/ui/pill-tabs';
import { Screen } from '@/components/ui/screen';
import { ScreenTitle, SectionTitle } from '@/components/ui/screen-title';
import { Sheet } from '@/components/ui/sheet';
import { ScoreBadge } from '@/components/ui/score-badge';
import { TagPill } from '@/components/ui/tag-pill';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';
import { useActiveProfile } from '@/lib/active-profile';
import { getMoodChartScheme, type MoodChartScheme } from '@/lib/app-settings';
import { confirmDestructive } from '@/lib/confirm';
import { getActiveMedications, getInactiveMedications } from '@/lib/medications';
import {
  createMoodTag,
  createStandaloneLog,
  deleteMoodTag,
  deleteStandaloneLog,
  getMoodTags,
  medicationTracksMood,
  medicationTracksPain,
  renameMoodTag,
  setMoodTagAlwaysShow,
  updateStandaloneLog,
  type StandaloneHistoryEntry,
  type WellbeingMetric,
} from '@/lib/pain-mood';
import type { Medication, MoodTag } from '@/lib/types/medications';
import { formatMedicationNameDose } from '@/lib/utils';
import { WellbeingReport } from '@/components/wellbeing-report';
import { DateField } from '@/components/ui/date-field';
import { usePeriod, useTrend, type Controls } from '@/lib/use-wellbeing';
import { loadReadings } from '@/lib/wellbeing-data';
import {
  dateLabel,
  keyOf,
  matches,
  titleFor,
  modes,
  ranges,
  type Data,
  type Reading,
  type Mode,
} from '@/lib/wellbeing';

const DEFAULT_LEVEL = 5;
export default function PainMoodScreen() {
  const { activeProfileId, loading } = useActiveProfile();
  if (loading) return <ActivityIndicator />;
  return <ProfileScreen key={activeProfileId ?? 'owner'} />;
}
function ProfileScreen() {
  const { activeProfileId, activeProfile } = useActiveProfile();
  const { metric } = useLocalSearchParams<{ metric?: string }>();
  const controls = usePeriod(metric === 'mood' ? 'mood' : 'pain');
  const [seen, setSeen] = useState(metric);
  if (seen !== metric) {
    setSeen(metric);
    if (metric === 'mood' || metric === 'pain') controls.setMode(metric);
  }
  const page = useRef<ScrollView>(null);
  const scrollTo = useCallback((y: number) => page.current?.scrollTo({ y, animated: true }), []);
  const [trackPain, setTrackPain] = useState(false);
  const [trackMood, setTrackMood] = useState(false);
  const [painLevel, setPainLevel] = useState(DEFAULT_LEVEL);
  const [moodLevel, setMoodLevel] = useState(DEFAULT_LEVEL);
  const [note, setNote] = useState('');
  const [moodTags, setMoodTags] = useState<MoodTag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [manageTagsOpen, setManageTagsOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<StandaloneHistoryEntry | null>(null);

  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [scheme, setScheme] = useState<MoodChartScheme>('classic');
  const [medications, setMedications] = useState<Medication[]>([]);
  const {
    period: { start, end },
    valid,
  } = controls;
  const name = activeProfile?.display_name;
  const requestIdRef = useRef(0);
  const load = useCallback(
    async (isRefresh = false) => {
      const requestId = ++requestIdRef.current;
      setRefreshing(isRefresh);
      setLoading(!isRefresh);
      setLoadError(null);
      try {
        const [active, inactive, tags, scheme] = await Promise.all([
          getActiveMedications(activeProfileId),
          getInactiveMedications(activeProfileId),
          getMoodTags(),
          getMoodChartScheme(),
        ]);
        if (requestId !== requestIdRef.current) return;
        const meds = [...active, ...inactive];
        setMedications(meds);
        setMoodTags(tags);
        setScheme(scheme);
        const readings = valid ? await loadReadings(activeProfileId, name, meds, { start, end }) : null;
        if (requestId === requestIdRef.current) setData(readings);
      } catch {
        if (requestId === requestIdRef.current) {
          setData(null);
          setLoadError('Could not load readings. Pull down to retry.');
        }
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [activeProfileId, name, valid, start, end],
  );
  useFocusEffect(
    useCallback(() => {
      load();
      return () => {
        requestIdRef.current++;
      };
    }, [load]),
  );
  const selectedMedication = medications.find((m) => m.id === controls.filter);
  const choices = medications.filter(
    (m) =>
      medicationTracksPain(m) ||
      medicationTracksMood(m) ||
      data?.rows.some((r) => r.medicationId === m.id) ||
      controls.filter === m.id,
  );
  function toggleTag(id: string) {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function resetForm() {
    setTrackPain(false);
    setTrackMood(false);
    setPainLevel(DEFAULT_LEVEL);
    setMoodLevel(DEFAULT_LEVEL);
    setNote('');
    setSelectedTagIds(new Set());
  }

  async function handleSave() {
    setFormError(null);

    if (!trackPain && !trackMood) {
      setFormError('Log at least a pain level or a mood level.');
      return;
    }

    const tagNames = moodTags
      .filter((t) => selectedTagIds.has(t.id))
      .map((t) => t.name)
      .join(',');

    const profileIdAtSave = activeProfileId;
    setSaving(true);
    try {
      await createStandaloneLog({
        logType: trackPain && trackMood ? 'both' : trackPain ? 'pain' : 'mood',
        painLevel: trackPain ? painLevel : null,
        moodLevel: trackMood ? moodLevel : null,
        note: note.trim(),
        tags: trackMood ? tagNames : '',
        profileId: profileIdAtSave,
      });
      resetForm();
      await load(true);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Failed to save entry');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen
      scrollRef={page}
      keyboardShouldPersistTaps="handled"
      contentClassName="gap-6"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            load(true);
          }}
        />
      }
    >
      <ScreenTitle>Pain & Mood</ScreenTitle>

      <Card className="gap-3">
        <SectionTitle>Log how you feel</SectionTitle>
        {formError ? <Callout kind="danger">{formError}</Callout> : null}

        <SwitchRow label="Log pain" value={trackPain} onValueChange={setTrackPain} />
        {trackPain ? (
          <LevelBlock
            label="Pain level"
            hint="(1 = minimal — 10 = severe)"
            metric="pain"
            value={painLevel}
            onChange={setPainLevel}
          />
        ) : null}

        <SwitchRow label="Log mood" value={trackMood} onValueChange={setTrackMood} />
        {trackMood ? (
          <>
            <LevelBlock
              label="Mood level"
              hint="(1 = very low — 10 = excellent)"
              metric="mood"
              value={moodLevel}
              onChange={setMoodLevel}
            />
            <View className="gap-2">
              <View className="flex-row items-center justify-between">
                <FieldLabel>Tags</FieldLabel>
                <Pressable className="min-h-11 justify-center" hitSlop={8} onPress={() => setManageTagsOpen(true)}>
                  <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">
                    Manage tags
                  </Text>
                </Pressable>
              </View>
              <View className="flex-row flex-wrap gap-1.5">
                {moodTags.map((tag) => (
                  <TagPill
                    key={tag.id}
                    label={tag.name}
                    selected={selectedTagIds.has(tag.id)}
                    onPress={() => toggleTag(tag.id)}
                  />
                ))}
              </View>
            </View>
          </>
        ) : null}

        <LimitedNoteField
          label={<FieldLabel>Note (optional)</FieldLabel>}
          value={note}
          onChangeText={setNote}
          placeholder="How are you feeling?"
        />

        <Button
          label={saving ? 'Saving…' : 'Save entry'}
          loading={saving}
          disabled={!trackPain && !trackMood}
          onPress={handleSave}
          className="w-full"
        />
      </Card>

      <View className="gap-3">
        <SectionTitle>Pain &amp; Mood Trends</SectionTitle>
        <PillTabs
          tabs={(Object.keys(modes) as Mode[]).map((value) => ({ value, label: modes[value] }))}
          value={controls.mode}
          onChange={controls.setMode}
        />
        <View className="flex-row flex-wrap gap-2">
          {[
            { id: 'all', label: 'All' },
            { id: 'independent', label: 'Independent' },
            ...choices.map((m) => ({ id: m.id, label: formatMedicationNameDose(m) })),
          ].map(({ id, label }) => (
            <PillTab
              key={id}
              label={label}
              active={controls.filter === id}
              onPress={() => controls.setFilter(id)}
            />
          ))}
        </View>
        <PillTabs
          variant="range"
          tabs={ranges.map((value) => ({ value, label: value }))}
          value={controls.range}
          onChange={controls.setRange}
        />
        {controls.range === 'Custom' && (
          <View className="gap-2">
            {(['start', 'end'] as const).map((k) => (
              <DateField
                key={k}
                label={k === 'start' ? 'From' : 'To'}
                value={controls.custom[k]}
                maximumDate={new Date()}
                onChange={(d) => controls.setCustom({ ...controls.custom, [k]: d })}
              />
            ))}
          </View>
        )}
      </View>
      {!valid ? (
        <Text>Choose a valid date range ending today or earlier.</Text>
      ) : loadError ? (
        <Callout kind="danger">{loadError}</Callout>
      ) : loading || !data ? (
        <ActivityIndicator />
      ) : (
        <TrendResults
          key={controls.resetKey}
          controls={controls}
          data={data}
          scheme={scheme}
          scope={
            selectedMedication
              ? formatMedicationNameDose(selectedMedication)
              : controls.filter === 'all'
                ? 'All medications and independent readings'
                : 'Independent'
          }
          onEdit={setEditingEntry}
          scrollTo={scrollTo}
        />
      )}
      {manageTagsOpen ? (
        <ManageTagsSheet tags={moodTags} onClose={() => setManageTagsOpen(false)} onChanged={() => load()} />
      ) : null}

      {editingEntry ? (
        <EditEntrySheet
          entry={editingEntry}
          moodTags={moodTags}
          onClose={() => setEditingEntry(null)}
          onSaved={async () => {
            setEditingEntry(null);
            await load(true);
          }}
          onDeleted={async () => {
            setEditingEntry(null);
            await load(true);
          }}
        />
      ) : null}
    </Screen>
  );
}

function ManageTagsSheet({
  tags,
  onClose,
  onChanged,
}: {
  tags: MoodTag[];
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
  async function handleAdd() {
    const name = newTagName.trim();
    if (!name) return;
    setError(null);
    setAdding(true);
    try {
      const tag = await createMoodTag(name);
      setLocalTags((prev) => [...prev, tag]);
      setNewTagName('');
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add tag");
    } finally {
      setAdding(false);
    }
  }

  function startEditing(tag: MoodTag) {
    setEditingId(tag.id);
    setEditingName(tag.name);
  }

  async function handleRename(id: string) {
    const name = editingName.trim();
    if (!name) return;
    setError(null);
    setBusyId(id);
    try {
      await renameMoodTag(id, name);
      setLocalTags((prev) => prev.map((t) => (t.id === id ? { ...t, name } : t)));
      setEditingId(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't rename tag");
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleAlwaysShow(tag: MoodTag) {
    setError(null);
    setBusyId(tag.id);
    try {
      await setMoodTagAlwaysShow(tag.id, !tag.always_show);
      setLocalTags((prev) => prev.map((t) => (t.id === tag.id ? { ...t, always_show: !t.always_show } : t)));
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update tag");
    } finally {
      setBusyId(null);
    }
  }

  function confirmDelete(tag: MoodTag) {
    confirmDestructive(
      'Delete this tag?',
      `"${tag.name}" will be removed from the tag picker.`,
      'Delete',
      async () => {
        setError(null);
        setBusyId(tag.id);
        try {
          await deleteMoodTag(tag.id);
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

  // Rows: radius 10, border, p-8 (DESIGN.md 9.20).
  return (
    <Sheet onClose={onClose}>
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
            <View
              key={tag.id}
              className="gap-1 rounded-control border border-brand-border p-2 dark:border-night-border"
            >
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
                  <Pressable
                    className="min-h-11 justify-center"
                    onPress={() => handleRename(tag.id)}
                    disabled={busyId === tag.id}
                    hitSlop={8}
                  >
                    <Text className="text-sm font-semibold text-brand-deep-blue dark:text-brand-cyan">Save</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    className="min-h-11 justify-center"
                    onPress={() => confirmDelete(tag)}
                    disabled={busyId === tag.id}
                    hitSlop={8}
                  >
                    <Text className="text-sm font-semibold text-status-danger dark:text-status-danger">
                      Delete
                    </Text>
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
        <Input
          className="flex-1"
          value={newTagName}
          onChangeText={setNewTagName}
          placeholder="New tag name"
          onSubmitEditing={handleAdd}
        />
        <Button
          label="Add"
          loading={adding}
          disabled={!newTagName.trim()}
          onPress={handleAdd}
          className="min-w-[72px]"
        />
      </View>

      <Button label="Done" variant="ghost" className="mt-3" onPress={onClose} />
    </Sheet>
  );
}

function EditEntrySheet({
  entry,
  moodTags,
  onClose,
  onSaved,
  onDeleted,
}: {
  entry: StandaloneHistoryEntry;
  moodTags: MoodTag[];
  onClose: () => void;
  onSaved: () => void;
  onDeleted: () => void;
}) {
  const [trackPain, setTrackPain] = useState(entry.painLevel != null);
  const [trackMood, setTrackMood] = useState(entry.moodLevel != null);
  const [painLevel, setPainLevel] = useState(entry.painLevel ?? DEFAULT_LEVEL);
  const [moodLevel, setMoodLevel] = useState(entry.moodLevel ?? DEFAULT_LEVEL);
  const [note, setNote] = useState(entry.note);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(
    () => new Set(moodTags.filter((t) => entry.tags.includes(t.name)).map((t) => t.id)),
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function toggleTag(id: string) {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSave() {
    setFormError(null);
    if (!trackPain && !trackMood) {
      setFormError('Log at least a pain level or a mood level.');
      return;
    }
    const tagNames = moodTags
      .filter((t) => selectedTagIds.has(t.id))
      .map((t) => t.name)
      .join(',');
    setSaving(true);
    try {
      await updateStandaloneLog(entry.id, {
        logType: trackPain && trackMood ? 'both' : trackPain ? 'pain' : 'mood',
        painLevel: trackPain ? painLevel : null,
        moodLevel: trackMood ? moodLevel : null,
        note: note.trim(),
        tags: trackMood ? tagNames : '',
      });
      onSaved();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Failed to save changes');
      setSaving(false);
    }
  }

  function handleDelete() {
    confirmDestructive('Delete this entry?', undefined, 'Delete', async () => {
      setFormError(null);
      setDeleting(true);
      try {
        await deleteStandaloneLog(entry.id);
        onDeleted();
      } catch (e) {
        setFormError(e instanceof Error ? e.message : "Couldn't delete entry");
        setDeleting(false);
      }
    });
  }

  return (
    <Sheet onClose={onClose} dismissible={!saving && !deleting}>
      <ScrollView keyboardShouldPersistTaps="handled" className="max-h-[560px]">
        <Text className="mb-3 text-lg font-bold text-brand-navy dark:text-white">Edit entry</Text>

        {formError ? (
          <Callout kind="danger" className="mb-3">
            {formError}
          </Callout>
        ) : null}

        <View className="gap-3">
          <SwitchRow label="Log pain" value={trackPain} onValueChange={setTrackPain} />
          {trackPain ? (
            <LevelBlock
              label="Pain level"
              hint="(1 = minimal — 10 = severe)"
              metric="pain"
              value={painLevel}
              onChange={setPainLevel}
            />
          ) : null}

          <SwitchRow label="Log mood" value={trackMood} onValueChange={setTrackMood} />
          {trackMood ? (
            <>
              <LevelBlock
                label="Mood level"
                hint="(1 = very low — 10 = excellent)"
                metric="mood"
                value={moodLevel}
                onChange={setMoodLevel}
              />
              <View className="gap-2">
                <FieldLabel>Tags</FieldLabel>
                <View className="flex-row flex-wrap gap-1.5">
                  {moodTags.map((tag) => (
                    <TagPill
                      key={tag.id}
                      label={tag.name}
                      selected={selectedTagIds.has(tag.id)}
                      onPress={() => toggleTag(tag.id)}
                    />
                  ))}
                </View>
              </View>
            </>
          ) : null}

          <LimitedNoteField
            label={<FieldLabel>Note (optional)</FieldLabel>}
            value={note}
            onChangeText={setNote}
            placeholder="How are you feeling?"
          />
        </View>

        <View className="mt-4 flex-row gap-2">
          <Button
            label="Cancel"
            variant="ghost"
            className="flex-1"
            onPress={onClose}
            disabled={saving || deleting}
          />
          <Button
            label={saving ? 'Saving…' : 'Save'}
            className="flex-1"
            loading={saving}
            disabled={deleting || (!trackPain && !trackMood)}
            onPress={handleSave}
          />
        </View>

        <Pressable
          onPress={handleDelete}
          disabled={saving || deleting}
          className="mt-2 min-h-11 items-center justify-center"
        >
          <Text className="text-sm font-semibold text-status-danger dark:text-status-danger">
            {deleting ? 'Deleting…' : 'Delete entry'}
          </Text>
        </Pressable>
      </ScrollView>
    </Sheet>
  );
}

// Level picker block: label, hint and the 1–10 grid (DESIGN.md 6.3 / 9.1).
function LevelBlock({
  label,
  hint,
  metric,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  metric: WellbeingMetric;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <View className="gap-1.5">
      <Text className="text-sm font-medium">
        {label}{' '}
        <Text muted className="text-xs font-normal">
          {hint}
        </Text>
      </Text>
      <LevelGrid metric={metric} value={value} onChange={onChange} />
    </View>
  );
}

function TrendResults({
  controls,
  data,
  scope,
  scheme,
  onEdit,
  scrollTo,
}: {
  controls: Controls;
  data: Data;
  scope: string;
  scheme: MoodChartScheme;
  onEdit: (e: StandaloneHistoryEntry) => void;
  scrollTo: (y: number) => void;
}) {
  const model = useTrend(data, controls, scope);
  const { chart, full, visible, selection, index, expanded } = model;
  const [showNotes, setShowNotes] = useState(false);
  const notes = data.rows.filter(
    (r) =>
      r.pain == null &&
      r.mood == null &&
      r.note &&
      (controls.filter === 'all' || controls.filter === r.medicationId),
  );
  const [reportOpen, setReportOpen] = useState(false);
  const list = useRef<ScrollView>(null);
  const offsets = useRef(new Map<number, number>());
  const [chartTop, setChartTop] = useState(0);
  const [historyTop, setHistoryTop] = useState(0);
  const { height } = useWindowDimensions();
  useEffect(() => {
    if (selection && index >= 0) {
      const y = offsets.current.get(index);
      if (y !== undefined) list.current?.scrollTo({ y, animated: true });
      scrollTo(historyTop);
    } else if (!expanded) list.current?.scrollTo({ y: 0 });
  }, [selection, index, expanded, historyTop, scrollTo]);
  return (
    <>
      <View onLayout={(e) => setChartTop(e.nativeEvent.layout.y)}>
        <Card className="gap-3 p-3">
          <Text className="text-sm font-bold">
            {dateLabel(chart.start)}
            {!chart.single && ' – ' + dateLabel(chart.end)}
          </Text>
          {selection && !full.single && (
            <Button size="compact" variant="secondary" label="← Back to trend" onPress={model.reset} />
          )}
          {full.rows.length ? (
            <>
              <TrendChart
                key={chart.start + chart.end}
                chart={chart}
                jump={model.jump}
                selection={selection}
                scheme={scheme}
              />
              {chart.series.map((s) => (
                <Text className="text-sm font-semibold" key={s.metric}>
                  {s.stat}
                </Text>
              ))}
              {chart.insights ? (
                <Text muted className="text-sm">
                  {chart.insights}
                </Text>
              ) : null}
            </>
          ) : (
            <Text muted>No readings for this selection.</Text>
          )}
          <Button
            variant="secondary"
            label={'View ' + titleFor(full.mode).toLowerCase() + ' report'}
            onPress={() => setReportOpen(true)}
          />
        </Card>
      </View>
      <View onLayout={(e) => setHistoryTop(e.nativeEvent.layout.y)} className="gap-2">
        <View className="flex-row flex-wrap items-center justify-between">
          <SectionTitle>{titleFor(full.mode) + ' log history'}</SectionTitle>
          {full.rows.length > 10 && (
            <Button
              size="compact"
              variant="ghost"
              label={expanded ? 'View less' : 'View more'}
              onPress={model.toggle}
            />
          )}
        </View>
        <View className="flex-row items-center justify-between">
          <Text muted className="text-xs">
            Showing {visible.length} of {full.rows.length} entries
          </Text>
          <Button size="compact" variant="ghost" label="↑ Back to chart" onPress={() => scrollTo(chartTop)} />
        </View>
        <ScrollView
          nestedScrollEnabled
          ref={list}
          style={{ maxHeight: height * 0.4 }}
          contentContainerClassName="gap-2"
          persistentScrollbar
        >
          {visible.map((r, i) => {
            const selected = matches(r, selection);
            const entry: StandaloneHistoryEntry = {
              id: r.id,
              source: r.source,
              loggedAt: r.loggedAt,
              logType: r.pain != null && r.mood != null ? 'both' : r.pain != null ? 'pain' : 'mood',
              painLevel: r.pain,
              moodLevel: r.mood,
              tags: r.tags,
              note: r.note,
            };
            return (
              <View
                key={keyOf(r)}
                onLayout={(e) => {
                  const y = e.nativeEvent.layout.y;
                  offsets.current.set(i, y);
                  if (i === index) list.current?.scrollTo({ y, animated: true });
                }}
              >
                <HistoryCard entry={entry} row={r} selected={selected} onEdit={() => onEdit(entry)} />
              </View>
            );
          })}
        </ScrollView>
      </View>
      {notes.length > 0 && (
        <View className="gap-2">
          <Button
            size="compact"
            variant="secondary"
            label={(showNotes ? 'Hide' : 'Show') + ' dose notes without scores (' + notes.length + ')'}
            onPress={() => setShowNotes(!showNotes)}
          />
          {showNotes && (
            <ScrollView nestedScrollEnabled style={{ maxHeight: height * 0.4 }}>
              {notes.map((r) => (
                <Card key={keyOf(r)}>
                  <Text>
                    {r.label} · {formatLoggedAt(r.loggedAt)}
                  </Text>
                  <Text>{r.note}</Text>
                </Card>
              ))}
            </ScrollView>
          )}
        </View>
      )}
      {reportOpen && <WellbeingReport model={model} onClose={() => setReportOpen(false)} />}
    </>
  );
}

function HistoryCard({
  entry,
  row,
  selected,
  onEdit,
}: {
  entry: StandaloneHistoryEntry;
  row: Reading;
  selected: boolean;
  onEdit: () => void;
}) {
  return (
    <Card
      className={cn(
        'gap-1.5 p-3',
        selected && 'border-2 border-brand-blue bg-brand-bg dark:border-brand-cyan dark:bg-night-selected',
      )}
    >
      <Text className="text-sm font-semibold">
        {selected ? 'Selected · ' : ''}
        {row.label}
      </Text>
      <View className="flex-row items-center justify-between gap-2">
        <Text muted className="text-xs font-semibold">
          {formatLoggedAt(entry.loggedAt)}
        </Text>
        <View className="flex-row gap-1">
          {entry.painLevel != null ? <ScoreBadge type="pain" level={entry.painLevel} /> : null}
          {entry.moodLevel != null ? <ScoreBadge type="mood" level={entry.moodLevel} /> : null}
        </View>
      </View>
      {entry.note ? <Text className="text-sm italic">{entry.note}</Text> : null}
      {entry.tags.length > 0 ? (
        <View className="flex-row flex-wrap gap-1">
          {entry.tags.map((tag) => (
            <View key={tag} className="rounded-full bg-brand-bg px-2 py-0.5 dark:bg-night-selected">
              <Text muted className="text-xs">
                {tag}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {entry.source === 'standalone' ? (
        <Button label="Edit" variant="secondary" size="compact" className="self-start" onPress={onEdit} />
      ) : (
        <Text muted className="text-xs">
          Logged with a dose — edit from the medication&apos;s history
        </Text>
      )}
    </Card>
  );
}

function FieldLabel({ children }: { children: string }) {
  return <Text className={cn('text-sm font-medium')}>{children}</Text>;
}

function formatLoggedAt(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
