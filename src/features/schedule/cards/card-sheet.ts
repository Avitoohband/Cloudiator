// 2.0.4 part 3 (spec Decision 10, "Runtime"): where the schedule cards' pictures come from. Codex's built card sheet holds one
// 216 × 106 picture per card key (`training`, each trip and dungeon id, `deep-15` … `deep-30`, the raids) and one 64 × 64 portrait
// per foe key, under the frozen contract `manifest.scheduleCards = { atlas, cards, foes }`. Until Task 8 wires it, `cardSheet()` is
// null and every picture shows the plain backdrop; a key the sheet lacks does the same, and the card still works.
export type SheetFrame = { x: number; y: number; w: number; h: number };
export type CardSheet = { url: string; width: number; height: number; cards: Readonly<Record<string, SheetFrame>>; foes: Readonly<Record<string, SheetFrame>> };

/** A card picture's size in the sheet, drawn at whole-number scales only. */
export const CARD_PICTURE = { width: 216, height: 106 } as const;
/** A foe portrait's size in the sheet, drawn at scale 1. */
export const FOE_PORTRAIT = 64;

/** The card sheet, or null while it is not in the build (Task 8 reads `manifest.scheduleCards`). */
export function cardSheet(): CardSheet | null {
  return null;
}
