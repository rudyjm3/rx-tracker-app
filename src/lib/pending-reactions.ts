// "Add this to Allergies and Adverse Reactions" reminders, left behind when a
// medication is discontinued because of a reaction. Stored one row per
// medication in app_settings, so they follow the account across devices.
// Keep the key and value shape in sync with rx-tracker-web.
import { setSetting } from "@/lib/app-settings";
import { getCurrentUserId } from "@/lib/medications";
import { supabase } from "@/lib/supabase/client";
import type { AllergyType } from "@/lib/types/profile";

const PREFIX = "pending_reaction:";

export interface PendingReaction {
  medicationId: string;
  medicationName: string;
  /** null = the account owner. */
  profileId: string | null;
  allergyType: AllergyType;
}

// Lets the header bell and the list panel refresh after a change made elsewhere.
const listeners = new Set<() => void>();

export function onReactionsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify() {
  listeners.forEach((listener) => listener());
}

export async function getPendingReactions(): Promise<PendingReaction[]> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("app_settings")
    .select("setting_value")
    .eq("user_id", userId)
    .like("setting_key", "pending\\_reaction:%")
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).flatMap((row) => {
    try {
      const item = JSON.parse(row.setting_value as string) as PendingReaction;
      return item.medicationId && item.medicationName ? [item] : [];
    } catch {
      return [];
    }
  });
}

export async function savePendingReaction(item: PendingReaction): Promise<void> {
  await setSetting(`${PREFIX}${item.medicationId}`, JSON.stringify(item));
  notify();
}

export async function removePendingReaction(medicationId: string): Promise<void> {
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from("app_settings")
    .delete()
    .eq("user_id", userId)
    .eq("setting_key", `${PREFIX}${medicationId}`);
  if (error) throw error;
  notify();
}
