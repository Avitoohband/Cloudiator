'use client';

// 2.0.4 part 3 (Decision 2): the Menu chooser, the navigation of the chooser layout (no hover, or 700 px or less), where there is no rail.
// ☰ (and an open menu's "☰ Menu") opens it: a modal dialog of the destinations in two columns (Shop after Inventory and shops, Settings
// last), then the Camera row. A choice opens or swaps the menu and closes the chooser; Escape, × or a tap outside it closes it, and the
// shell gives the focus back to ☰. While it is open the page behind it is inert and the shell's Escape handler stands down (`modalOpen`).
import { useEffect, useRef } from 'react';
import type { MenuDef, MenuId } from './menus';
import { MenuIcon } from './MenuIcon';
import styles from './shell.module.css';

export function MenuChooser({ menus, open, onChoose, onShop, zoom, onClose }: {
  menus: readonly MenuDef[];
  /** The open menu, marked as the current page. */
  open: MenuId | null;
  onChoose(id: MenuId): void;
  /** A player's Shop: Inventory and shops on the Supporter shop's Featured page. */
  onShop?(): void;
  /** The camera buttons, while the camp view is not unavailable. */
  zoom: ((direction: 'in' | 'out' | 'reset') => void) | null;
  /** The chooser has closed (after a choice too); the shell unmounts it. */
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    // The open menu's entry (else the first destination) takes the focus, not the × before them.
    (element.querySelector<HTMLElement>('[data-menu-icon][aria-current="page"]') ?? element.querySelector<HTMLElement>('[data-menu-icon]'))?.focus();
  }, []);
  // The dialog leaves the top layer first, so the focus the shell gives back to ☰ is not refused by the inert page.
  const finish = () => {
    const element = dialog.current;
    if (element?.open) element.close();
    onClose();
  };
  // Named and linked to their menus as the edge rail's buttons are (the Shop opens Inventory and shops).
  const entry = (id: MenuId | 'shop', label: string, act: () => void) => (
    <button key={id} type="button" className={styles.chooserEntry} aria-label={label} aria-controls={`menu-${id === 'shop' ? 'inventory' : id}`}
      data-menu-icon={id} aria-current={id === open ? 'page' : undefined} data-sound-click="" data-sound="open" onClick={() => { finish(); act(); }}>
      <MenuIcon id={id} size={27} /><span>{label}</span>
    </button>
  );
  const settings = menus.find(menu => menu.id === 'settings');
  return (
    <dialog ref={dialog} className={styles.chooser} aria-label="Camp menus"
      onCancel={event => { event.preventDefault(); finish(); }}
      onClick={event => { if (event.target === event.currentTarget) finish(); }}>
      <div className={styles.chooserBox}>
        <div className={styles.chooserHead}>
          <p className={styles.chooserTitle}>Camp menus</p>
          <button type="button" className={styles.close} data-sound="close" aria-label="Close" onClick={finish}>×</button>
        </div>
        <nav className={styles.chooserMenus} aria-label="Game menus" data-testid="menu-rail" data-revealed="true">
          {menus.filter(menu => menu.id !== 'settings').flatMap(menu => menu.id === 'inventory' && onShop
            ? [entry(menu.id, menu.label, () => onChoose(menu.id)), entry('shop', 'Shop', onShop)] : [entry(menu.id, menu.label, () => onChoose(menu.id))])}
          {settings && entry(settings.id, settings.label, () => onChoose(settings.id))}
        </nav>
        {zoom && <div className={styles.chooserCamera} role="group" aria-label="Camera">
          <small className={styles.chooserLabel} aria-hidden="true">Camera</small>
          <button type="button" onClick={() => { finish(); zoom('in'); }}>Zoom in</button>
          <button type="button" onClick={() => { finish(); zoom('out'); }}>Zoom out</button>
          <button type="button" onClick={() => { finish(); zoom('reset'); }}>Reset zoom</button>
        </div>}
      </div>
    </dialog>
  );
}
