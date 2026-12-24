'use client';

// 2.0.4 part 3 (Decision 1, "Rail inside the window"): the open menu window's rail, the pointer layout's only navigation while a menu is open
// (the edge rail is not rendered then). Each entry is the menu's pixel icon at 27 px with its label; the open one is marked as the current
// page (gold inset, chevron). Shop follows Inventory and shops; Settings is last. A click opens that menu or swaps to it, never closes it.
// From 701 to 1010 px the CSS collapses it to icons, still named by `aria-label` and `title`. It follows the Place choice.
import type { MenuDef, MenuId } from './menus';
import type { MenuPlace } from './menu-prefs';
import { MenuIcon } from './MenuIcon';
import styles from './shell.module.css';

export function WindowRail({ menus, open, place, onOpen, onShop }: {
  menus: readonly MenuDef[];
  open: MenuId;
  place: MenuPlace;
  onOpen(id: MenuId): void;
  /** A player's Shop: Inventory and shops on the Supporter shop's Featured page. */
  onShop?(): void;
}) {
  const entry = (id: MenuId | 'shop', label: string, act: () => void) => (
    <button key={id} type="button" className={styles.route} aria-label={label} title={label} data-menu-icon={id}
      aria-current={id === open ? 'page' : undefined} data-sound-click="" data-sound="open" onClick={act}>
      <MenuIcon id={id} size={27} /><span className={styles.routeLabel}>{label}</span>
    </button>
  );
  const settings = menus.find(menu => menu.id === 'settings');
  return (
    <div className={styles.windowRail} data-testid="menu-rail" data-revealed="true" data-place={place}>
      <nav className={styles.routes} aria-label="Game menus">
        {menus.filter(menu => menu.id !== 'settings').flatMap(menu => menu.id === 'inventory' && onShop
          ? [entry(menu.id, menu.label, () => onOpen(menu.id)), entry('shop', 'Shop', onShop)] : [entry(menu.id, menu.label, () => onOpen(menu.id))])}
        {settings && entry(settings.id, settings.label, () => onOpen(settings.id))}
      </nav>
    </div>
  );
}
