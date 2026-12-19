// 2.0.4 part 3 (Decision 1, "Icons"): a menu's pixel icon from the UI icon atlas (`manifest.menus`, the art in commit 4bc619cb), drawn
// through `AtlasIcon`; the menu's emoji stays as the fallback when its frame is missing (the art handoff's rule). Decorative: every button
// that shows one is named by its menu's label.
import manifest from '../../../public/assets/manifest.json';
import type { AssetManifest } from '../../game/assets';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import { MENUS, type MenuId } from './menus';

const menuArt = (manifest as unknown as Partial<Pick<AssetManifest, 'menus'>>).menus;

/** The emoji each menu showed before its pixel icon (Home's from `menusFor`, Shop's from the rail). */
const EMOJI: Record<MenuId | 'shop', string> = {
  ...Object.fromEntries(MENUS.map(menu => [menu.id, menu.icon])) as Record<MenuId, string>, home: '⌂', shop: '🛒',
};

/** The atlas frame of a menu's icon, or null when the manifest or the atlas lacks it. */
export function menuIconFrame(id: MenuId | 'shop'): string | null {
  const frame = menuArt?.icons[id];
  return frame && hasAtlasFrame(frame) ? frame : null;
}

export function MenuIcon({ id, size }: { id: MenuId | 'shop'; size: number }) {
  const frame = menuIconFrame(id);
  if (frame && hasAtlasFrame(frame)) return <AtlasIcon frame={frame} size={size} data={{ 'data-menu-art': id }} />;
  return <span aria-hidden="true" data-menu-emoji={id} style={{ display: 'inline-grid', placeItems: 'center', width: size, height: size,
    fontSize: Math.round(size * 0.72), lineHeight: 1 }}>{EMOJI[id]}</span>;
}
