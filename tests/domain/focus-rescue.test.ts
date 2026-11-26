import { afterEach, expect, it, vi } from 'vitest';
import { useFocusRescue } from '@/features/shell/useFocusRescue';

vi.mock('react', () => ({ useEffect: (effect: () => void) => effect() }));

class FocusElement {
  isConnected = true;
  focus = vi.fn();

  constructor(readonly parentElement: FocusElement | null, private readonly attributes: Record<string, string> = {}) {}

  checkVisibility() { return true; }
  matches() { return false; }
  closest() { return null; }
  querySelector() { return null; }
  getAttribute(name: string) { return this.attributes[name] ?? null; }
  hasAttribute(name: string) { return Object.hasOwn(this.attributes, name); }
  contains(element: FocusElement) {
    for (let node: FocusElement | null = element; node; node = node.parentElement) {
      if (node === this) return true;
    }
    return false;
  }
}

function focusFixture({ targetInPanel = true } = {}) {
  const body = new FocusElement(null);
  const shell = new FocusElement(body);
  const panel = new FocusElement(shell, { tabindex: '-1' });
  const skin = new FocusElement(panel, { 'data-focus-fallback': 'normal-look' });
  const normal = new FocusElement(targetInPanel ? panel : body);
  const other = new FocusElement(panel);
  const listeners = new Map<string, (event: { target: FocusElement }) => void>();
  const doc = {
    body, activeElement: skin,
    getElementById: (id: string) => id === 'normal-look' ? normal : null,
    querySelector: () => null,
    addEventListener: (kind: string, listener: (event: { target: FocusElement }) => void) => listeners.set(kind, listener),
    removeEventListener: (kind: string) => listeners.delete(kind),
  };
  let mutation: () => void;
  vi.stubGlobal('Element', FocusElement);
  vi.stubGlobal('HTMLElement', FocusElement);
  vi.stubGlobal('HTMLDialogElement', class extends FocusElement {});
  vi.stubGlobal('document', doc);
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { mutation = callback; }
    observe() {}
    disconnect() {}
  });
  useFocusRescue({ current: shell as unknown as HTMLElement }, vi.fn());
  listeners.get('focusin')!({ target: skin });
  return { normal, panel, other, removeFocusedSkin(next: FocusElement = body) {
    skin.isConnected = false;
    doc.activeElement = next;
    mutation();
  } };
}

afterEach(() => vi.unstubAllGlobals());

it('moves focus from the removed skin to Normal look before the generic panel fallback', () => {
  const fixture = focusFixture();
  fixture.removeFocusedSkin();
  expect(fixture.normal.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(fixture.panel.focus).not.toHaveBeenCalled();
});

it('leaves focus alone if it already moved away from the removed control', () => {
  const fixture = focusFixture();
  fixture.removeFocusedSkin(fixture.other);
  expect(fixture.normal.focus).not.toHaveBeenCalled();
  expect(fixture.panel.focus).not.toHaveBeenCalled();
});

it('uses the generic panel fallback when the requested control is outside its focus scope', () => {
  const fixture = focusFixture({ targetInPanel: false });
  fixture.removeFocusedSkin();
  expect(fixture.normal.focus).not.toHaveBeenCalled();
  expect(fixture.panel.focus).toHaveBeenCalledWith({ preventScroll: true });
});
