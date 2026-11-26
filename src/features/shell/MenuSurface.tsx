'use client';

// One menu's floating panel (a bottom sheet on touch): a labelled, non-modal dialog that takes the focus when it opens (unless something in it took it),
// scrolls internally and closes with its × button or, on touch, a swipe down on its handle. It renders outside the camp
// view's element, so the camp's key handlers never see keystrokes typed here.
// Patch 1.9 Task 30: a slot at the panel's own bottom edge, outside the part that scrolls, for a paged list's bar (`PanelFooter`);
// a paged menu (`paged`) opens as a tall sheet on a phone.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PanelScopeContext } from '../paging/PanelFooter';
import type { MenuDef } from './menus';
import { nextMenuSize, useMenuPrefs } from './menu-prefs';
import styles from './shell.module.css';

/** A sheet closes when its top is dragged down at least this far. */
const SWIPE_PX = 50;

export function MenuSurface({ menu, open, covered = false, paged = false, wide = false, onClose, children }: {
  menu: MenuDef; open: boolean;
  /** A menu of pages (Task 30): the phone sheet opens tall. */
  paged?: boolean;
  wide?: boolean;
  /** A profile card replaces the panel while it is open (no room beside it, Task 21): hidden and inert until the card closes. */
  covered?: boolean;
  onClose(): void; children: ReactNode;
}) {
  const [{ lists, size, width }, setPrefs] = useMenuPrefs();
  const supportsWide = wide || menu.id === 'inventory' || menu.id === 'gladiator' || menu.id === 'market';
  const surface = useRef<HTMLElement | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const holdPanel = useCallback((element: HTMLElement | null) => { surface.current = element; setPanel(element); }, []);
  const scope = useMemo(() => ({ slot, panel }), [slot, panel]);
  const [swipe, setSwipe] = useState<{ pointer: number; y: number; handle: boolean } | null>(null);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  useEffect(() => {
    if (!open) { setSheetExpanded(false); setSwipe(null); }
  }, [open]);
  // Patch 1.9.2: a focus something in the menu took as it opened (My gladiator's Plan a build heading, from the away summary) is kept.
  useEffect(() => {
    const element = surface.current;
    if (open && element && !element.contains(document.activeElement)) element.focus({ preventScroll: true });
  }, [open]);
  return (
    <section ref={holdPanel} id={`menu-${menu.id}`} className={styles.surface} role="dialog" aria-label={menu.label} tabIndex={-1} hidden={!open}
      data-menu-surface={menu.id} data-menu-size={size} data-sheet-expanded={sheetExpanded ? '' : undefined}
      data-menu-width={supportsWide ? width : undefined}
      data-sheet-tall={paged ? '' : undefined} data-paged={paged && lists === 'pages' ? '' : undefined}
      data-covered={covered ? '' : undefined} inert={covered || undefined}>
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
          <p className={styles.title} data-testid="menu-title"><span aria-hidden="true">{menu.icon}</span>{menu.label}</p>
          <div className={styles.headActions}>
            <button type="button" className={styles.menuChoice} aria-label={`Lists: ${lists === 'scroll' ? 'Scroll' : 'Pages'}`}
              title="Scroll or pages" onClick={() => setPrefs({ lists: lists === 'scroll' ? 'pages' : 'scroll' })}>{lists === 'scroll' ? '≡' : '▤'}</button>
            <button type="button" className={styles.menuChoice} aria-label={`Menu size: ${size === 'small' ? 'Small' : size === 'medium' ? 'Medium' : 'Large'}`}
              title="Menu size: small, medium or large" onClick={() => setPrefs({ size: nextMenuSize(size) })}>{size === 'small' ? 'S' : size === 'medium' ? 'M' : 'L'}</button>
            <button type="button" className={styles.close} aria-label="Close" data-menu-close="" onClick={onClose}>×</button>
          </div>
        </div>
      </div>
      <PanelScopeContext.Provider value={scope}>
        <div className={styles.body} data-testid="menu-body">{children}</div>
      </PanelScopeContext.Provider>
      <div ref={setSlot} className={styles.foot} data-panel-footer="" />
    </section>
  );
}
