'use client';

// The edge rail (left, or on the right or bottom edge by the Settings choice): a 12 px reveal zone and a 5 px grip at rest; the pointer near the edge, over the grip or the
// rail (or keyboard focus) slides in the menu icons with the zoom buttons at the bottom; it slides away 300 ms after
// the pointer leaves unless a panel is open. Hovering or focusing an icon names it. The state lives in `railReducer`; this component
// turns pointer, focus and timer signals into its events.
// 2.0.4 part 3 (Decisions 1 and 2): the icons are the menus' pixel icons (`MenuIcon`). The shell renders this rail only while no menu is
// open (the open window has its own rail). In the chooser layout (`chooser`) it is only the ☰ button, which opens the Menu chooser.
import { useEffect, useId, useRef, useState, type FocusEvent, type PointerEvent } from 'react';
import type { MenuDef, MenuId } from './menus';
import type { MenuPlace } from './menu-prefs';
import { MenuIcon } from './MenuIcon';
import { CHOOSER_QUERY, RAIL_HIDE_MS, type RailEvent, type RailState } from './rail-reveal';
import styles from './shell.module.css';

export function MenuRail({ menus, state, send, onToggle, onShop, zoom, place = 'left', chooser }: {
  menus: readonly MenuDef[];
  state: RailState;
  send(event: RailEvent): void;
  onToggle(id: MenuId): void;
  /** Patch 2.0.2 (a player's rail): Shop, after Inventory and shops, opens that menu on the Supporter shop's Featured page. */
  onShop?(): void;
  /** The camera buttons, while the camp view is not unavailable. */
  zoom: ((direction: 'in' | 'out' | 'reset') => void) | null;
  /** The edge the rail sits on (the pointer layout). `state.revealed` already counts a pinned menu. */
  place?: MenuPlace;
  /** The chooser layout: only ☰, which opens the Menu chooser (`open` while it is shown). */
  chooser?: { open: boolean; onOpen(): void };
}) {
  const rail = useRef<HTMLDivElement>(null);
  const hovering = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const railId = useId();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (chooser) {
    return <button type="button" className={styles.burger} aria-label="Menus" aria-haspopup="dialog" aria-expanded={chooser.open} data-menu-burger=""
      data-sound-click="" onClick={() => chooser.onOpen()}><span aria-hidden="true">☰</span></button>;
  }

  // Touch pointers have no hover; the chooser layout has no rail.
  const hoverless = (event?: PointerEvent) => event?.pointerType === 'touch' || window.matchMedia(CHOOSER_QUERY).matches;
  const enter = (event: PointerEvent) => {
    if (hoverless(event)) return;
    hovering.current = true;
    window.clearTimeout(timer.current);
    send('edge-enter');
  };
  const leave = (event: PointerEvent) => {
    if (hoverless(event)) return;
    hovering.current = false;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (hovering.current || rail.current?.contains(document.activeElement)) return;
      send('leave-timeout');
    }, RAIL_HIDE_MS);
  };
  const focusOut = (event: FocusEvent) => {
    setTip(null);
    if (!rail.current?.contains(event.relatedTarget as Node | null) && !hovering.current && !hoverless()) send('focus-out');
  };
  const name = (label: string) => (event: { currentTarget: HTMLElement }) => {
    const button = event.currentTarget;
    setTip({ label, top: button.offsetTop + button.offsetHeight / 2, left: button.offsetLeft + button.offsetWidth / 2 });
  };

  const settings = menus.find(menu => menu.id === 'settings');
  const iconButton = (menu: MenuDef) => (
    <button key={menu.id} type="button" className={styles.railButton} aria-label={menu.label} aria-expanded={state.open === menu.id}
      aria-controls={`menu-${menu.id}`} data-menu-icon={menu.id} data-sound-click="" onClick={() => onToggle(menu.id)}
      onPointerEnter={name(menu.label)} onFocus={name(menu.label)} onPointerLeave={() => setTip(null)}>
      <MenuIcon id={menu.id} size={27} />
    </button>
  );

  // Shop opens a section of Inventory and shops, not a panel of its own: it controls that panel and has no expanded state.
  const shopButton = onShop && <button key="shop" type="button" className={styles.railButton} aria-label="Shop" aria-controls="menu-inventory"
    data-menu-icon="shop" data-sound-click="" data-sound="open" onClick={() => onShop()} onPointerEnter={name('Shop')} onFocus={name('Shop')} onPointerLeave={() => setTip(null)}>
    <MenuIcon id="shop" size={27} />
  </button>;

  return <>
    <div className={styles.edge} data-place={place} onPointerEnter={enter} onPointerLeave={leave} aria-hidden="true" />
    <div className={styles.grip} data-place={place} onPointerEnter={enter} onPointerLeave={leave} data-testid="menu-grip" aria-hidden="true" />
    <div ref={rail} id={railId} className={styles.rail} data-revealed={state.revealed} data-place={place} data-testid="menu-rail"
      onPointerEnter={enter} onPointerLeave={event => { setTip(null); leave(event); }} onFocus={() => send('focus-in')} onBlur={focusOut}>
      <nav className={styles.menus} aria-label="Game menus">
        {menus.filter(menu => menu.id !== 'settings').flatMap(menu => menu.id === 'inventory' && shopButton ? [iconButton(menu), shopButton] : [iconButton(menu)])}
      </nav>
      {zoom && <>
        <div className={styles.sep} aria-hidden="true" />
        <div className={styles.camera} role="group" aria-label="Camera controls">
          <button type="button" className={`${styles.railButton} ${styles.zoom}`} aria-label="Zoom in" onClick={() => zoom('in')}>+</button>
          <button type="button" className={`${styles.railButton} ${styles.zoom}`} aria-label="Zoom out" onClick={() => zoom('out')}>−</button>
          <button type="button" className={`${styles.railButton} ${styles.zoom} ${styles.zoomReset}`} aria-label="Reset zoom" onClick={() => zoom('reset')}>1:1</button>
        </div>
      </>}
      {/* The gear is the rail's last entry, after the camera buttons. */}
      {settings && <>
        <div className={styles.sep} aria-hidden="true" />
        {iconButton(settings)}
      </>}
      {tip && state.open === null && <span className={styles.tip} role="tooltip" style={place === 'bottom' ? { left: tip.left } : { top: tip.top }}>{tip.label}</span>}
    </div>
  </>;
}
