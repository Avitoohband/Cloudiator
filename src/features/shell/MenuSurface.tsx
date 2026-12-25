'use client';

// One menu's panel (a bottom sheet in the chooser layout): a labelled, non-modal dialog that takes the focus when it opens (unless something in it took it),
// scrolls internally and closes with its × button or, on touch, a swipe down on its handle. It renders outside the camp
// view's element, so the camp's key handlers never see keystrokes typed here.
// Patch 1.9 Task 30: a slot at the panel's own bottom edge, outside the part that scrolls, for a paged list's bar (`PanelFooter`);
// a paged menu (`paged`) is marked tall.
// 2.0.6: on a phone "Menus open" (`phoneSheet`) decides the sheet's height (62dvh, or tall for Full screen) and the size only the text;
// the handle (`sheetExpanded`) and a panel's own view (`chrome`) make it tall for the visit.
// 2.0.4 part 3 (Decision 1): the panel of the framed menu window. Its header shows the menu's pixel icon, "Cloudiator · Camp", the menu's
// name, the owner's figures (`facts`) and ×, and in the chooser layout "☰ Menu" (`onMenu`); the Lists and Size choices sit in the
// footer beside the panel's own slot, and Size zooms the body and that slot only. A panel inside may take the chrome (`useMenuChrome`):
// its title, subtitle and extra in the header, its back button for ×, the window's rail hidden (`data-rail-hidden`), and its Escape.
// While a chrome is set, a phone's sheet is tall and expanded (Task 5 fix round 1: the picker's big card needs the room); it returns to its
// own size when the chrome is given back (the handle's own expansion is kept apart, in `sheetExpanded`).
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { PanelScopeContext } from '../paging/PanelFooter';
import type { MenuDef } from './menus';
import { MenuChromeContext, type MenuChrome } from './menu-chrome';
import { MenuIcon } from './MenuIcon';
import { nextMenuSize, useMenuPrefs } from './menu-prefs';
import styles from './shell.module.css';

/** A sheet closes when its top is dragged down at least this far. */
const SWIPE_PX = 50;
const NO_FACTS: readonly { label: string; value: string }[] = [];

export function MenuSurface({ menu, open, covered = false, paged = false, tall = false, facts = NO_FACTS, onMenu, onClose, children }: {
  menu: MenuDef; open: boolean;
  /** A menu of pages (Task 30): the phone sheet opens tall. */
  paged?: boolean;
  /** 2.0.9 (Activities, a long list): the phone sheet opens tall whatever "Menus open" says. */
  tall?: boolean;
  /** A profile card replaces the panel while it is open (no room beside it, Task 21): hidden and inert until the card closes. */
  covered?: boolean;
  /** The header's figures (`headerFacts`): gold and renown, or the Schedule's level and stamina. */
  facts?: readonly { label: string; value: string }[];
  /** The chooser layout's "☰ Menu" in the header: it opens the Menu chooser. */
  onMenu?(): void;
  onClose(): void; children: ReactNode;
}) {
  const [{ lists, size, width, phoneSheet }, setPrefs] = useMenuPrefs();
  const surface = useRef<HTMLElement | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const holdPanel = useCallback((element: HTMLElement | null) => { surface.current = element; setPanel(element); }, []);
  const scope = useMemo(() => ({ slot, panel }), [slot, panel]);
  const [swipe, setSwipe] = useState<{ pointer: number; y: number; handle: boolean } | null>(null);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [chrome, setChrome] = useState<MenuChrome | null>(null);
  useEffect(() => {
    if (!open) { setSheetExpanded(false); setSwipe(null); }
  }, [open]);
  // Patch 1.9.2: a focus something in the menu took as it opened (My gladiator's Plan a build heading, from the away summary) is kept.
  useEffect(() => {
    const element = surface.current;
    if (open && element && !element.contains(document.activeElement)) element.focus({ preventScroll: true });
  }, [open]);
  // A panel's own view (the chrome) steps back on Escape, anywhere in the menu, and keeps the shell from closing the menu. An Escape a
  // control already took, or one inside a native dialog (which closes itself), is left alone.
  const escape = chrome ? (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as { closest?(selector: string): unknown } | null;
    if (event.key !== 'Escape' || event.defaultPrevented || target?.closest?.('dialog')) return;
    event.preventDefault();
    event.stopPropagation();
    chrome.onEscape();
  } : undefined;
  return (
    <section ref={holdPanel} id={`menu-${menu.id}`} className={styles.surface} role="dialog" aria-label={menu.label} tabIndex={-1} hidden={!open}
      data-menu-surface={menu.id} data-menu-size={size} data-sheet-expanded={sheetExpanded || tall || chrome ? '' : undefined}
      data-sheet-full={phoneSheet === 'full' ? '' : undefined}
      data-menu-width={width} data-rail-hidden={chrome ? '' : undefined}
      data-sheet-tall={paged || chrome ? '' : undefined} data-paged={paged && lists === 'pages' ? '' : undefined}
      data-covered={covered ? '' : undefined} inert={covered || undefined} onKeyDown={escape}>
      <div className={styles.top}
        onPointerDown={event => {
          const target = event.target as Element;
          const handle = target.closest('[data-testid="sheet-handle"]') !== null;
          if ((target.closest('button') && !handle) || (event.pointerType === 'mouse' && !handle)) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setSwipe({ pointer: event.pointerId, y: event.clientY, handle });
        }}
        onPointerUp={event => {
          if (swipe && swipe.pointer === event.pointerId) {
            const distance = event.clientY - swipe.y;
            if (distance >= SWIPE_PX) onClose();
            else if (swipe.handle && (distance <= -SWIPE_PX || Math.abs(distance) < 10)) setSheetExpanded(true);
          }
          setSwipe(null);
        }}
        onPointerCancel={() => setSwipe(null)}>
        <div className={styles.grab} data-testid="sheet-handle" aria-hidden="true" onClick={() => setSheetExpanded(true)}><span /></div>
        <div className={styles.head}>
          <span className={styles.headIcon}><MenuIcon id={menu.id} size={43} /></span>
          <div className={styles.brand}>
            <small className={styles.brandLabel}>{chrome ? chrome.subtitle : 'Cloudiator · Camp'}</small>
            <p className={styles.title} data-testid="menu-title">{chrome ? chrome.title : menu.label}</p>
          </div>
          {chrome?.extra !== undefined && <div className={styles.headExtra}>{chrome.extra}</div>}
          {/* A panel view with its own header line (the picker's level and stamina) hides the menu's figures: never said twice. */}
          {facts.length > 0 && chrome?.extra === undefined && <div className={styles.facts} data-header-facts="">
            {facts.map(fact => <p key={fact.label} className={styles.fact}><small>{fact.label}</small> <b>{fact.value}</b></p>)}
          </div>}
          <div className={styles.headActions}>
            {onMenu && <button type="button" className={styles.menuButton} aria-label="Menu" aria-haspopup="dialog" data-sound-click="" data-sound="open"
              onClick={onMenu}><span aria-hidden="true">☰</span> Menu</button>}
            {chrome
              ? <button type="button" className={styles.close} aria-label={chrome.back.label} title={chrome.back.label} data-menu-back="" data-sound="cancel"
                onClick={chrome.back.onBack}>‹</button>
              : <button type="button" className={styles.close} aria-label="Close" data-menu-close="" data-sound="close" onClick={onClose}>×</button>}
          </div>
        </div>
      </div>
      <MenuChromeContext.Provider value={setChrome}>
        <PanelScopeContext.Provider value={scope}>
          <div className={styles.body} data-testid="menu-body">{children}</div>
        </PanelScopeContext.Provider>
      </MenuChromeContext.Provider>
      <div className={styles.foot} data-menu-footer="">
        <div ref={setSlot} className={styles.footSlot} data-panel-footer="" />
        <div className={styles.footChoices}>
          <button type="button" className={styles.menuChoice} aria-label={`Lists: ${lists === 'scroll' ? 'Scroll' : 'Pages'}`}
            title="Scroll or pages" onClick={() => setPrefs({ lists: lists === 'scroll' ? 'pages' : 'scroll' })}>{lists === 'scroll' ? '≡' : '▤'}</button>
          <button type="button" className={styles.menuChoice} aria-label={`Menu size: ${size === 'small' ? 'Small' : size === 'medium' ? 'Medium' : 'Large'}`}
            title="Menu size: small, medium or large" onClick={() => setPrefs({ size: nextMenuSize(size) })}>{size === 'small' ? 'S' : size === 'medium' ? 'M' : 'L'}</button>
        </div>
      </div>
    </section>
  );
}
