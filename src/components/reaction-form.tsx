import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator } from 'react-native';

import { AllergyFormSheet } from '@/components/AllergyPanel';
import { FormSheet } from '@/components/ui/form-sheet';
import { useActiveProfile } from '@/lib/active-profile';
import { ALLERGY_LIST_TITLE, getAllergyCatalog, getProfileAllergies } from '@/lib/allergies';
import { removePendingReaction, type PendingReaction } from '@/lib/pending-reactions';
import type { AllergyCatalogEntry, ProfileAllergyWithName } from '@/lib/types/profile';

// Opens the "Allergies and Adverse Reactions" form over whatever screen the
// user is on, filled in for a medication they just stopped.
const ReactionFormContext = createContext<{
  openReactionForm: (item: PendingReaction) => void;
} | null>(null);

export function ReactionFormProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<PendingReaction | null>(null);

  return (
    <ReactionFormContext.Provider value={{ openReactionForm: setItem }}>
      {children}
      {item ? <ReactionSheet key={item.medicationId} item={item} onClose={() => setItem(null)} /> : null}
    </ReactionFormContext.Provider>
  );
}

function ReactionSheet({ item, onClose }: { item: PendingReaction; onClose: () => void }) {
  const { familyProfiles } = useActiveProfile();
  const member = familyProfiles.find((p) => p.id === item.profileId);
  const [data, setData] = useState<{ catalog: AllergyCatalogEntry[]; list: ProfileAllergyWithName[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getAllergyCatalog(), getProfileAllergies(item.profileId)])
      .then(([catalog, list]) => {
        if (!cancelled) setData({ catalog, list });
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't load the list. Try again from notifications.");
      });
    return () => {
      cancelled = true;
    };
  }, [item.profileId]);

  if (!data) {
    return (
      <FormSheet title={ALLERGY_LIST_TITLE} onClose={onClose} error={error}>
        {error ? null : <ActivityIndicator />}
      </FormSheet>
    );
  }

  // Already listed: edit that entry, since a second one would be rejected.
  const existing = data.list.find((a) => a.name.toLowerCase() === item.medicationName.trim().toLowerCase()) ?? null;
  const notes = [
    member ? `For ${member.display_name}` : null,
    existing ? `${existing.name} is already on this list. Update it below.` : null,
  ].filter(Boolean);

  return (
    <AllergyFormSheet
      profileId={item.profileId}
      existing={existing}
      catalog={data.catalog}
      prefill={{ medicationName: item.medicationName, allergyType: item.allergyType }}
      subtitle={notes.join('. ') || undefined}
      onClose={onClose}
      onSaved={() => {
        onClose();
        // Also tells the list panel and the bell to reload. A failure here
        // only leaves a reminder that can be dismissed by hand.
        removePendingReaction(item.medicationId).catch(() => {});
      }}
    />
  );
}

export function useReactionForm() {
  const context = useContext(ReactionFormContext);
  if (!context) throw new Error('useReactionForm must be used within a ReactionFormProvider');
  return context;
}
