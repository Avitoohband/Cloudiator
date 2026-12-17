/** Dyes (2.0.4): 11 colors in manifest order, sold singly or in 4 packs of 3. Names match `public/assets/manifest.json` (actors.gladiator.dyes). */
export const DYE_IDS = ['bronze', 'silver', 'white', 'black', 'blue', 'platinum', 'gold', 'crimson', 'jade', 'violet', 'emerald'] as const;
export type DyeId = typeof DYE_IDS[number];
export const DYE_NAMES: Record<DyeId, string> = {
  bronze: 'Bronze', silver: 'Silver', white: 'White', black: 'Black', blue: 'Blue', platinum: 'Platinum',
  gold: 'Gold', crimson: 'Crimson', jade: 'Jade', violet: 'Violet', emerald: 'Emerald',
};
export const DYE_PACK_IDS = ['metals', 'royal', 'nature', 'night-and-day'] as const;
export type DyePackId = typeof DYE_PACK_IDS[number];
export const DYE_PACKS: Record<DyePackId, { name: string; dyes: readonly [DyeId, DyeId, DyeId] }> = {
  metals: { name: 'Metals', dyes: ['bronze', 'silver', 'gold'] },
  royal: { name: 'Royal', dyes: ['platinum', 'crimson', 'violet'] },
  nature: { name: 'Nature', dyes: ['jade', 'emerald', 'blue'] },
  'night-and-day': { name: 'Night and day', dyes: ['black', 'white', 'silver'] },
};
export type DyeSku = `dye:${DyeId}`;
export type DyePackSku = `dye-pack:${DyePackId}`;
/** One dye lasts 30 days from use; using one spends 200 renown. */
export const DYE_MS = 2_592_000_000;
export const DYE_RENOWN = 200;

export const isDyeId = (value: unknown): value is DyeId => typeof value === 'string' && (DYE_IDS as readonly string[]).includes(value);
export const isDyePackId = (value: unknown): value is DyePackId => typeof value === 'string' && (DYE_PACK_IDS as readonly string[]).includes(value);
export const isDyeSku = (value: unknown): value is DyeSku => typeof value === 'string' && value.startsWith('dye:') && isDyeId(value.slice(4));
export const isDyePackSku = (value: unknown): value is DyePackSku => typeof value === 'string' && value.startsWith('dye-pack:') && isDyePackId(value.slice(9));
export const dyesOfSku = (sku: DyeSku | DyePackSku): readonly DyeId[] =>
  sku.startsWith('dye:') ? [sku.slice(4) as DyeId] : DYE_PACKS[sku.slice(9) as DyePackId].dyes;
