// The dark color outside the diamond of each map away from camp (2.0.6), chosen by the maps' artist so that a view's corners belong to
// its map. The camp has its water (map-layer.ts WATER_BG). Look a dungeon or raid up by its map's id: the Wolf Den plays on the woodland map.
import type { WorldMapId } from './assets';

const BACKDROPS: Record<Exclude<WorldMapId, 'camp'>, number> = {
  woodland: 0x1c3f24, outpost: 0x343529, mountain: 0x202d44,
  'slatewater-ford': 0x153737, 'cinderstep-pass': 0x341f27, 'stormglass-ridge': 0x141c33, 'sunbreak-summit': 0x392a30,
  'siltgate-cistern': 0x0c2b2e, 'ashvault-foundry': 0x211a25, 'skychain-bastion': 0x111730, deep: 0x0c0b19,
  'ironwake-redoubt': 0x102d49, 'cinder-aerie': 0x211d34,
};
/** For a map without a color of its own: the green every map had before. */
const DEFAULT_BACKDROP = 0x1f3326;

export function mapBackdrop(mapId: string): number {
  return Object.hasOwn(BACKDROPS, mapId) ? BACKDROPS[mapId as keyof typeof BACKDROPS] : DEFAULT_BACKDROP;
}

/** The same color for a style sheet: the frame around a canvas wears it, so nothing else shows while the map loads. */
export const mapBackdropCss = (mapId: string): string => `#${mapBackdrop(mapId).toString(16).padStart(6, '0')}`;
