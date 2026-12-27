// Height entry and display for the three input modes. Mirrored in
// rx-tracker-web (lib/height.ts) and rx-tracker-app (src/lib/height.ts) —
// keep the two copies identical.
//
// Storage: height_value + height_unit. "cm" stores centimetres; "in" and
// "ft" both store total inches ("ft" only records how it was entered).

export type HeightUnit = "ft" | "in" | "cm";

export const HEIGHT_UNIT_OPTIONS: readonly { value: HeightUnit; label: string }[] = [
  { value: "ft", label: "ft/in" },
  { value: "in", label: "in" },
  { value: "cm", label: "cm" },
];

const CM_PER_INCH = 2.54;
const MIN_INCHES = 20;
const MAX_INCHES = 108;
const MIN_CM = 50;
const MAX_CM = 274;
// One physical range for every mode, spanning both sets of limits, so a height
// that is valid in one unit is still valid after switching to another.
const LOWEST_INCHES = MIN_CM / CM_PER_INCH;
const HIGHEST_INCHES = MAX_INCHES;

export interface HeightDraft {
  unit: HeightUnit;
  feet: string;
  inches: string; // the inches box in "ft" mode
  value: string; // the single box in "in" and "cm" modes
  // Unrounded height, so switching units back and forth never drifts.
  exactInches: number | null;
  edited: boolean;
}

export interface StoredHeight {
  value: number | null | undefined;
  unit: string | null | undefined;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function toUnit(unit: string | null | undefined): HeightUnit {
  return unit === "cm" || unit === "in" ? unit : "ft";
}

function storedInches(stored: StoredHeight): number | null {
  if (stored.value == null) return null;
  return stored.unit === "cm" ? stored.value / CM_PER_INCH : stored.value;
}

function splitFeet(totalInches: number): { feet: number; inches: number } {
  const total = round1(totalInches);
  const feet = Math.floor(total / 12);
  return { feet, inches: round1(total - feet * 12) };
}

function textFor(unit: HeightUnit, totalInches: number | null) {
  const blank = { feet: "", inches: "", value: "" };
  if (totalInches === null) return blank;
  if (unit === "ft") {
    const { feet, inches } = splitFeet(totalInches);
    return { ...blank, feet: String(feet), inches: String(inches) };
  }
  return { ...blank, value: String(round1(unit === "cm" ? totalInches * CM_PER_INCH : totalInches)) };
}

// NaN for anything that isn't a number; null when the mode's boxes are blank.
function typedInches(draft: Pick<HeightDraft, "unit" | "feet" | "inches" | "value">): number | null {
  if (draft.unit === "ft") {
    if (!draft.feet.trim() && !draft.inches.trim()) return null;
    return Number(draft.feet.trim() || 0) * 12 + Number(draft.inches.trim() || 0);
  }
  if (!draft.value.trim()) return null;
  const n = Number(draft.value);
  return draft.unit === "cm" ? n / CM_PER_INCH : n;
}

export function heightDraft(stored: StoredHeight): HeightDraft {
  // A profile with no height yet starts in feet and inches.
  const unit = stored.value == null ? "ft" : toUnit(stored.unit ?? "in");
  const exactInches = storedInches(stored);
  return { unit, ...textFor(unit, exactInches), exactInches, edited: false };
}

export function editHeight(draft: HeightDraft, patch: Partial<Pick<HeightDraft, "feet" | "inches" | "value">>): HeightDraft {
  const next = { ...draft, ...patch, edited: true };
  const inches = typedInches(next);
  return { ...next, exactInches: inches !== null && Number.isFinite(inches) ? inches : null };
}

export function switchHeightUnit(draft: HeightDraft, unit: HeightUnit): HeightDraft {
  if (unit === draft.unit) return draft;
  // Text that can't be converted stays put, so it gets reported on save
  // instead of turning into a blank (which would delete the height).
  const typed = typedInches(draft);
  if (typed !== null && !Number.isFinite(typed)) return draft;
  return { ...draft, unit, ...textFor(unit, draft.exactInches) };
}

export type ParsedHeight =
  | { ok: true; value: number | null; unit: HeightUnit }
  | { ok: false; error: string };

export function parseHeight(draft: HeightDraft, stored: StoredHeight): ParsedHeight {
  const { unit } = draft;
  const typed = typedInches(draft);
  if (typed === null) return { ok: true, value: null, unit };
  if (!Number.isFinite(typed)) return { ok: false, error: "Enter height as a number." };

  // Saving without touching the height must not rewrite the stored number.
  if (!draft.edited && stored.value != null && unit === toUnit(stored.unit ?? "in")) {
    return { ok: true, value: stored.value, unit };
  }

  if (unit === "ft") {
    const feet = Number(draft.feet.trim() || 0);
    const inches = Number(draft.inches.trim() || 0);
    if (!Number.isInteger(feet) || feet < 0) return { ok: false, error: "Feet must be a whole number." };
    if (inches < 0 || inches >= 12) return { ok: false, error: "Inches must be from 0 to 11.9." };
  }

  // Range-check the unrounded height: the text shown after a unit switch is
  // rounded, and that rounding can step just past a limit.
  const exact = draft.exactInches ?? typed;
  if (exact < LOWEST_INCHES - 1e-9 || exact > HIGHEST_INCHES + 1e-9) {
    const [min, max] = unit === "cm" ? [MIN_CM, MAX_CM] : [MIN_INCHES, MAX_INCHES];
    const range = unit === "ft" ? "1 ft 8 in and 9 ft 0 in" : `${min} and ${max} ${unit}`;
    return { ok: false, error: `Height must be between ${range}.` };
  }
  const value = round1(unit === "cm" ? exact * CM_PER_INCH : exact);
  return { ok: true, value, unit };
}

// Whether the person entered a different height. Only switching units is not
// a new measurement, so it leaves "last updated" alone.
export function heightChanged(draft: HeightDraft, stored: StoredHeight): boolean {
  const before = storedInches(stored);
  if (!draft.edited) return false;
  if (before === null || draft.exactInches === null) return before !== draft.exactInches;
  return Math.abs(before - draft.exactInches) > 0.001;
}

export function formatHeight(value: number, unit: string | null | undefined): string {
  const { feet, inches } = splitFeet(storedInches({ value, unit })!);
  const feetInches = `${feet} ft ${inches} in`;
  if (unit === "ft") return feetInches;
  return `${value} ${unit ?? "in"} (${feetInches})`;
}
