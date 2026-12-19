/** Effective CSS zoom, so viewport-pixel measurements can be written in a menu's local CSS pixels. */
export function menuZoom(element: Element | null): number {
  if (!element) return 1;
  const native = (element as Element & { currentCSSZoom?: number }).currentCSSZoom;
  if (typeof native === 'number' && Number.isFinite(native) && native > 0) return native;
  let zoom = 1;
  try {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const raw = getComputedStyle(node).zoom;
      const value = typeof raw === 'string' && raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number(raw);
      if (Number.isFinite(value) && value > 0) zoom *= value;
    }
  } catch { return 1; }
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

/**
 * A menu panel's layout box in the shell's pixels (layout, so not moved by an opening animation). 2.0.4 part 3: in the pointer layout the
 * panel sits in the framed menu window (`data-menu-window`, its offset parent), so the window's own offset and frame are added; elsewhere
 * (the chooser layout's sheets) the panel's offset parent is the shell, as before.
 */
export function panelBox(surface: HTMLElement): { left: number; top: number; width: number; framed: boolean } {
  const zoom = menuZoom(surface);
  const parent = surface.offsetParent as HTMLElement | null | undefined;
  const framed = !!parent && typeof parent.hasAttribute === 'function' && parent.hasAttribute('data-menu-window');
  const left = surface.offsetLeft * zoom + (framed ? parent.offsetLeft + parent.clientLeft : 0);
  const top = surface.offsetTop * zoom + (framed ? parent.offsetTop + parent.clientTop : 0);
  return { left, top, width: surface.offsetWidth * zoom, framed };
}
