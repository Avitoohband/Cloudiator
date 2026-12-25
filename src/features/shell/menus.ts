// The camp's menu registry: the rail icons in order, their exact accessible names, and which a visitor sees: the eight
// menus of the full-screen camp spec. Task 18 added the 💰 Marketplace between Inventory and shops, and Arena (Task 18 plan
// Decision 11); a visitor browses its listings only.
import type { Viewer } from '../character/useGameState';
import type { SceneFrom } from './scene-url';

export type MenuId = 'gladiator' | 'schedule' | 'activities' | 'inventory' | 'market' | 'arena' | 'tournaments' | 'results' | 'gladiators' | 'settings' | 'home';
export type MenuDef = { id: MenuId; icon: string; label: string; visitor: boolean };

export const MENUS: readonly MenuDef[] = [
  { id: 'gladiator', icon: '🛡', label: 'My gladiator', visitor: true },
  { id: 'schedule', icon: '🗓', label: 'Schedule', visitor: false },
  // 2.0.9: every place a gladiator can go. Players only, like Schedule: every Go needs your own schedule.
  { id: 'activities', icon: '🧭', label: 'Activities', visitor: false },
  { id: 'inventory', icon: '🎒', label: 'Inventory and shops', visitor: false },
  { id: 'market', icon: '💰', label: 'Marketplace', visitor: true },
  { id: 'arena', icon: '⚔', label: 'Arena', visitor: true },
  { id: 'tournaments', icon: '🏆', label: 'Tournaments', visitor: true },
  { id: 'results', icon: '📜', label: 'Results', visitor: true },
  { id: 'gladiators', icon: '👥', label: 'Gladiators', visitor: true },
  { id: 'settings', icon: '⚙', label: 'Settings', visitor: true },
];

/**
 * The menus of pages (Patch 1.9 Task 30, menus with Back and Next): their phone sheet opens tall (Avi's choice 2). Schedule and
 * Settings are forms and keep today's sheet.
 */
export const PAGED_MENUS: ReadonlySet<MenuId> = new Set<MenuId>(['gladiators', 'arena', 'tournaments', 'results', 'market', 'inventory', 'gladiator']);

/** Add Home to the player's menus when available and the Supporter shop to the public menus during a sale. */
export function menusFor(viewer: Viewer, { seasonalShop = false, homes = false } = {}): MenuDef[] {
  const shown = MENUS.flatMap(menu => viewer === 'player' || menu.visitor ? [menu]
    : seasonalShop && menu.id === 'inventory' ? [{ ...menu, label: 'Supporter shop', visitor: true }] : []);
  if (viewer === 'player' && homes) shown.splice(shown.length - 1, 0, { id: 'home', icon: '⌂', label: 'Home', visitor: false });
  return shown;
}

/**
 * The menu a scene's origin goes back to, which the shell opens when the scene closes and it is not open (Arena replays Task 3): the
 * bouts and Everyone's rows are in Results, the Arena card in Arena. A notification's origin is the Notifications panel, which is
 * the corner chip's and not a menu (Task 7 opens it), so none.
 */
export function originMenu(from: SceneFrom): MenuId | null {
  switch (from) {
    case 'bouts': case 'bouts-won': case 'bouts-lost': case 'results': case 'rewards': return 'results';
    case 'arena': return 'arena';
    case 'tournaments': return 'tournaments';
    case 'gladiators': return 'gladiators';
    case 'schedule': return 'schedule';
    case 'notifications': return null;
    // Patch 1.9 Task 27 fix round 1: a History row's scene goes back to the gladiator's card, not a menu.
    case 'history': return null;
  }
}
