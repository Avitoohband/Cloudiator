// 2.0.4 part 3 (spec Decision 10, "Runtime"): where the schedule cards' pictures come from. Codex's built card sheet holds one
// 216 × 106 picture per card key (`training`, each trip and dungeon id, `deep-15` … `deep-30`, the raids) and one 64 × 64 portrait
// per foe key, under the frozen contract `manifest.scheduleCards = { atlas, cards, foes }`. Without the sheet, or for a key it
// lacks, a picture shows the plain backdrop and the card still works.
import { loadAssetManifest } from '../../../game/assets';

export type SheetFrame = { x: number; y: number; w: number; h: number };
export type CardSheet = { url: string; width: number; height: number; cards: Readonly<Record<string, SheetFrame>>; foes: Readonly<Record<string, SheetFrame>> };

/** A card picture's size in the sheet, drawn at whole-number scales only. */
export const CARD_PICTURE = { width: 216, height: 106 } as const;
/** A foe portrait's size in the sheet, drawn at scale 1. */
export const FOE_PORTRAIT = 64;

let cached: CardSheet | null | undefined;

/** The card sheet from `manifest.scheduleCards` and its atlas, or null when the build has none; a key without a frame stays missing. */
export function cardSheet(): CardSheet | null {
  if (cached !== undefined) return cached;
  const manifest = loadAssetManifest();
  const lookups = manifest.scheduleCards;
  const atlas = lookups ? manifest.atlases[lookups.atlas] : undefined;
  if (!lookups || !atlas) return (cached = null);
  const frames = (names: Record<string, string>) => Object.fromEntries(Object.entries(names).flatMap(([key, name]) => {
    const frame = atlas.frames[name];
    return frame ? [[key, { x: frame.x, y: frame.y, w: frame.w, h: frame.h }]] : [];
  }));
  return (cached = { url: `/assets/${atlas.image}`, width: atlas.width, height: atlas.height, cards: frames(lookups.cards), foes: frames(lookups.foes) });
}
