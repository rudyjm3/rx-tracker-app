// Ported from rx-tracker-web's lib/allergies.ts, using this app's
// `supabase` client import style (see lib/medications.ts) rather than
// web's createClient(). Plain single-table Supabase calls against
// allergy_catalog/profile_allergies (RLS-scoped) — no RPC needed.
import { supabase } from "@/lib/supabase/client";
import { getCurrentUserId } from "@/lib/medications";
import type {
  AllergyCatalogEntry,
  AllergyCategory,
  AllergySeverity,
  AllergyType,
  ProfileAllergyWithName,
} from "@/lib/types/profile";

export const ALLERGY_LIST_TITLE = "Allergies and Adverse Reactions";

export const ALLERGY_TYPES: AllergyType[] = [
  "allergy",
  "intolerance",
  "side_effect",
  "adverse_reaction",
];
export const ALLERGY_SEVERITIES: AllergySeverity[] = ["low", "moderate", "high", "very_high"];
export const ALLERGY_CATEGORIES: AllergyCategory[] = [
  "drug",
  "food",
  "environment_animal",
  "other",
];

export const ALLERGY_SEVERITY_LABELS: Record<AllergySeverity, string> = {
  low: "Low",
  moderate: "Moderate",
  high: "High",
  very_high: "Very High",
};

export const ALLERGY_CATEGORY_LABELS: Record<AllergyCategory, string> = {
  drug: "Drug",
  food: "Food",
  environment_animal: "Environment / Animal",
  other: "Other",
};

/**
 * Every catalog entry visible to this user: global entries (owner_user_id
 * null) plus any this user has added themselves.
 */
export async function getAllergyCatalog(): Promise<AllergyCatalogEntry[]> {
  const { data, error } = await supabase
    .from("allergy_catalog")
    .select("*")
    .order("name", { ascending: true });
  if (error) throw error;
  return data as AllergyCatalogEntry[];
}

export async function getProfileAllergies(
  profileId: string | null,
): Promise<ProfileAllergyWithName[]> {
  let query = supabase
    .from("profile_allergies")
    .select("*, allergy_catalog(name)")
    .order("name", { ascending: true, referencedTable: "allergy_catalog" });
  query = profileId === null ? query.is("profile_id", null) : query.eq("profile_id", profileId);
  const { data, error } = await query;
  if (error) throw error;
  return (data as (ProfileAllergyWithName & { allergy_catalog: { name: string } })[]).map(
    ({ allergy_catalog, ...row }) => ({ ...row, name: allergy_catalog.name }),
  );
}

async function resolveCatalogId(
  catalogId: string | null,
  newName: string | null,
): Promise<string> {
  if (catalogId) return catalogId;
  const trimmed = newName?.trim();
  if (!trimmed) throw new Error("Choose a substance or enter a new one.");

  const userId = await getCurrentUserId();
  const { data: existing, error: findError } = await supabase
    .from("allergy_catalog")
    .select("id")
    .or(`owner_user_id.is.null,owner_user_id.eq.${userId}`)
    .ilike("name", trimmed)
    .maybeSingle();
  if (findError) throw findError;
  if (existing) return existing.id as string;

  const { data: created, error: insertError } = await supabase
    .from("allergy_catalog")
    .insert({ owner_user_id: userId, name: trimmed.slice(0, 150) })
    .select("id")
    .single();
  if (insertError) throw insertError;
  return created.id as string;
}

export interface AllergyInput {
  catalogId?: string | null;
  newAllergyName?: string | null;
  allergyType: AllergyType;
  lifeThreatening: boolean;
  severity?: AllergySeverity | null;
  category?: AllergyCategory | null;
  notes?: string | null;
}

// profile_allergies has a unique (owner_user_id, profile_id,
// allergy_catalog_id) constraint — Postgres error 23505 on that is the
// "already on the list" case; every other error passes through unchanged.
function rethrowFriendly(error: { code?: string; message: string }): never {
  if (error.code === "23505") {
    throw new Error("That item is already on the list.");
  }
  throw error;
}

export async function addAllergy(
  profileId: string | null,
  input: AllergyInput,
): Promise<void> {
  const userId = await getCurrentUserId();
  const catalogId = await resolveCatalogId(input.catalogId ?? null, input.newAllergyName ?? null);
  const { error } = await supabase.from("profile_allergies").insert({
    owner_user_id: userId,
    profile_id: profileId,
    allergy_catalog_id: catalogId,
    allergy_type: input.allergyType,
    life_threatening: input.lifeThreatening,
    severity: input.severity ?? null,
    category: input.category ?? null,
    notes: input.notes?.trim() || null,
  });
  if (error) rethrowFriendly(error);
}

export async function updateAllergy(
  id: string,
  input: AllergyInput & { isActive: boolean },
): Promise<void> {
  const catalogId = await resolveCatalogId(input.catalogId ?? null, input.newAllergyName ?? null);
  const { error } = await supabase
    .from("profile_allergies")
    .update({
      allergy_catalog_id: catalogId,
      allergy_type: input.allergyType,
      life_threatening: input.lifeThreatening,
      severity: input.severity ?? null,
      category: input.category ?? null,
      notes: input.notes?.trim() || null,
      is_active: input.isActive,
    })
    .eq("id", id);
  if (error) rethrowFriendly(error);
}

export async function deleteAllergy(id: string): Promise<void> {
  const { error } = await supabase.from("profile_allergies").delete().eq("id", id);
  if (error) throw error;
}

// Green, yellow, orange, red: shared by the on-screen bar and the report.
export const SEVERITY_SEGMENT_COLORS = ["#3DB35F", "#F2B705", "#F0701A", "#E5484D"];

// Severity as a 0-4 level for the 4-segment bar: Low 1 … Very High 4.
// Life-threatening always fills the whole bar; 0 means no severity recorded.
export function allergySeverityLevel(a: {
  life_threatening: boolean;
  severity: AllergySeverity | null;
}): 0 | 1 | 2 | 3 | 4 {
  if (a.life_threatening) return 4;
  switch (a.severity) {
    case "low":
      return 1;
    case "moderate":
      return 2;
    case "high":
      return 3;
    case "very_high":
      return 4;
    default:
      return 0;
  }
}

export function allergySeverityText(a: {
  life_threatening: boolean;
  severity: AllergySeverity | null;
}): string | null {
  if (a.life_threatening) return "Life-threatening";
  return a.severity ? ALLERGY_SEVERITY_LABELS[a.severity] : null;
}

export const ALLERGY_TYPE_LABELS: Record<AllergyType, string> = {
  allergy: "Allergy",
  intolerance: "Intolerance",
  side_effect: "Side Effect",
  adverse_reaction: "Adverse Reaction",
};

export const ALLERGY_TYPE_DESCRIPTIONS: Record<AllergyType, string> = {
  allergy:
    "The immune system reacts, with symptoms such as hives, swelling, trouble breathing or anaphylaxis. Even a small amount can trigger it. If a reaction has ever been sudden, severe or life-threatening, choose Allergy so it's flagged.",
  intolerance:
    "The body has trouble processing a substance, without the immune system being involved. Symptoms are usually milder, such as bloating, gas or headache, and often depend on how much was taken.",
  side_effect:
    "A known, unwanted effect that can happen at a normal dose, such as nausea, drowsiness or dry mouth. Choose it when the effect was bothersome enough that your doctor should know.",
  adverse_reaction:
    "A harmful or unexpected response to a medication that is more serious than a typical side effect, for example one that needed medical attention or made you stop taking it.",
};
