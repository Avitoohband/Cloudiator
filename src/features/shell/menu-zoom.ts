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
