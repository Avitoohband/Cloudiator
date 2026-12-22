import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePhoneCard } from '@/features/inventory/phone-card';
import { readFileSync } from 'node:fs';

const hooks = vi.hoisted(() => ({ layout: null as (() => (() => void) | undefined) | null }));
vi.mock('react', () => ({
  useState: () => [true, () => {}], useRef: () => ({ current: null }), useCallback: (callback: unknown) => callback,
  useEffect: () => {}, useLayoutEffect: (effect: typeof hooks.layout) => { hooks.layout = effect; },
}));
vi.mock('@/features/paging/useCompactLayout', () => ({ useCompactLayout: () => true, isCompactLayout: () => true }));

describe('the open phone card follows layout', () => {
  afterEach(() => vi.unstubAllGlobals());
  function setup(geometry: { top?: number; bottom?: number; viewportTop?: number; viewportHeight?: number; scrollingBody?: boolean; zoom?: number; content?: number } = {}) {
    let top = geometry.top ?? 180, bottom = geometry.bottom ?? 680;
    const pending = new Map<number, FrameRequestCallback>();
    let id = 0;
    const request = vi.fn((callback: FrameRequestCallback) => { pending.set(++id, callback); return id; });
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', (key: number) => pending.delete(key));
    const viewport = Object.assign(new EventTarget(), { offsetTop: geometry.viewportTop ?? 0, height: geometry.viewportHeight ?? 780 });
    const window = Object.assign(new EventTarget(), { innerHeight: 780, visualViewport: viewport });
    vi.stubGlobal('window', window);
    const computedStyle = vi.fn(() => ({ overflowY: 'auto' }));
    vi.stubGlobal('getComputedStyle', computedStyle);
    let resize: ResizeObserverCallback;
    const observer = { observe: vi.fn(), disconnect: vi.fn() };
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { resize = callback; }
      observe = observer.observe;
      disconnect = observer.disconnect;
    });
    const watched = new Map<object, { options: MutationObserverInit; callback: MutationCallback }>();
    const mutations = { observe: vi.fn(), disconnect: vi.fn(() => watched.clear()) };
    vi.stubGlobal('MutationObserver', class {
      constructor(private callback: MutationCallback) {}
      observe = (target: object, options: MutationObserverInit) => { mutations.observe(target, options); watched.set(target, { options, callback: this.callback }); };
      disconnect = mutations.disconnect;
    });
    const body = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ top: 100, bottom }), parentElement: null, querySelectorAll: () => [] });
    const card = usePhoneCard();
    const host = { parentElement: geometry.scrollingBody === false ? null : body, getBoundingClientRect: () => ({ top }) };
    const wrapper = { parentElement: host };
    const anchor = { parentElement: wrapper, getBoundingClientRect: () => ({ top }) };
    // The card is as tall as its content (`content`, CSS px) up to the cap the hook sets (`--card-max`): the browser's own sizing, modelled.
    let cap = Infinity;
    const zoom = geometry.zoom ?? 1;
    const sheet = { currentCSSZoom: zoom, parentElement: host, getBoundingClientRect: () => ({ height: Math.min(geometry.content ?? 300, cap) * zoom }),
      style: { setProperty: vi.fn((name: string, value: string) => { if (name === '--card-max') cap = parseFloat(value); }) }, focus: vi.fn(), removeAttribute: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const countdown = { parentElement: sheet };
    const sibling = { parentElement: body };
    card.hostRef.current = host as never;
    card.anchorRef.current = anchor as never;
    card.sheetRef.current = sheet as never;
    const cleanup = hooks.layout!();
    const placement = Object.fromEntries(sheet.style.setProperty.mock.calls);
    sheet.style.setProperty.mockClear();
    // Deliver only mutations the hook actually subscribed to, including subtree/filter semantics.
    const emitMutation = (target: object, type: MutationRecordType = 'attributes', attributeName: string | null = 'style') => {
      for (const [observed, { options, callback }] of watched) {
        let node: object | null | undefined = target;
        while (node && node !== observed && options.subtree) node = (node as { parentElement?: object | null }).parentElement;
        if (node !== observed || !options[type]) continue;
        if (type === 'attributes' && options.attributeFilter && !options.attributeFilter.includes(attributeName!)) continue;
        callback([{ target, type, attributeName, addedNodes: [], removedNodes: [] }] as never, {} as MutationObserver);
        return;
      }
    };
    return {
      sheet, host, anchor, wrapper, body, viewport, window, observer, mutations, computedStyle, request, cleanup, pending, placement,
      move: (target: object = anchor) => {
        top += 70;
        emitMutation(target);
      },
      shrink: () => { bottom -= 90; resize?.([], {} as ResizeObserver); },
      placementWritten: () => emitMutation(sheet),
      tick: (type: MutationRecordType) => emitMutation(type === 'characterData' ? { parentElement: countdown } : countdown, type),
      siblingTick: () => emitMutation(sibling),
      frame: () => { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(callback => callback(0)); },
    };
  }

  it('requests no animation frames while the open card has no layout change', () => {
    const card = setup();
    card.frame(); card.frame();
    expect(card.request).not.toHaveBeenCalled();
    expect(card.sheet.style.setProperty).not.toHaveBeenCalled();
  });

  it('writes phone-card top and the cap in CSS px at 0.8 (menus review I1)', () => {
    const card = setup({ zoom: 0.8, viewportTop: 220 });
    expect(card.placement['--card-top']).toBe('50px');
    expect(card.placement['--card-max']).toBe('575px');
  });

  // 2.0.6 Task 17: as tall as its content; from the grid's top when it fits under it, else rising just enough, never above the visible body.
  it('starts at the grid\'s top when the card fits under it', () => {
    const card = setup({ content: 300 });
    expect(card.placement['--card-top']).toBe('0px');
    expect(card.placement['--card-max']).toBe('580px');
  });

  it('rises only as far as its content needs, never above the visible body', () => {
    // The grid's top is at 500, the room under it 180: 300 of content rises by 120.
    expect(setup({ top: 500, content: 300 }).placement['--card-top']).toBe('-120px');
    // More content than the whole visible body (100 to 680): the card is capped there and scrolls inside, from the body's top.
    const tall = setup({ content: 900 });
    expect(tall.placement['--card-max']).toBe('580px');
    expect(tall.placement['--card-top']).toBe('-80px');
  });

  it('rises the same in CSS px at 0.8, measuring the content\'s own height', () => {
    // 300 CSS px of content at 0.8 is 240 on screen: room under the grid's top at 500 is 180, so it rises 60 screen px = 75 CSS px.
    expect(setup({ zoom: 0.8, top: 500, content: 300 }).placement['--card-top']).toBe('-75px');
  });

  it('observes the host, scrolling body and card and resolves the scroller once', () => {
    const card = setup();
    for (const box of [card.host, card.body, card.sheet]) expect(card.observer.observe).toHaveBeenCalledWith(box);
    card.shrink(); card.frame(); card.shrink(); card.frame();
    expect(card.computedStyle).toHaveBeenCalledTimes(1);
  });

  it('coalesces pending layout changes into one frame, then idles', () => {
    const card = setup();
    card.shrink(); card.shrink();
    expect(card.pending.size).toBe(1);
    card.frame();
    expect(card.sheet.style.setProperty).toHaveBeenCalledWith('--card-max', '400px');
    expect(card.pending.size).toBe(0);
    expect(card.request).toHaveBeenCalledTimes(1);
  });

  it('does not schedule another frame for its own placement styles', () => {
    const card = setup();
    card.placementWritten();
    expect(card.request).not.toHaveBeenCalled();
  });

  it.each(['characterData', 'childList', 'attributes'] as const)('ignores a countdown %s update inside the card', type => {
    const card = setup();
    card.tick(type); card.frame(); card.tick(type); card.frame();
    expect(card.request).not.toHaveBeenCalled();
  });

  it('ignores a sibling countdown style update inside the panel', () => {
    const card = setup();
    card.siblingTick(); card.frame();
    expect(card.request).not.toHaveBeenCalled();
  });

  it('observes only layout ancestors and their attributes, with size observers for reflow', () => {
    const card = setup();
    const ancestors = [card.host, card.anchor, card.wrapper, card.body];
    expect(card.mutations.observe.mock.calls.filter(([, options]) => options.attributes)).toHaveLength(ancestors.length);
    // Plus one for controls that arrive or leave (elements only), which the cover rule measures.
    expect(card.mutations.observe).toHaveBeenCalledWith(card.body, { childList: true, subtree: true });
    for (const box of ancestors) {
      expect(card.mutations.observe).toHaveBeenCalledWith(box, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
      expect(card.observer.observe).toHaveBeenCalledWith(box);
    }
  });

  it('tracks a position-only change on an intermediate anchor ancestor', () => {
    const card = setup({ content: 500 }); card.move(card.wrapper); card.frame();
    expect(card.sheet.style.setProperty).toHaveBeenCalledWith('--card-top', '-70px');
  });

  it.each(['body scroll', 'viewport resize', 'viewport scroll', 'window resize'])('re-places after %s and then idles', cause => {
    const card = setup();
    card.viewport.offsetTop = 220;
    const [target, event] = cause.split(' ');
    const source = target === 'body' ? card.body : target === 'viewport' ? card.viewport : card.window;
    source.dispatchEvent(new Event(event));
    card.frame();
    expect(card.sheet.style.setProperty).toHaveBeenCalledWith('--card-top', '40px');
    expect(card.pending.size).toBe(0);
  });

  it('follows window scroll when there is no scrolling body and removes that listener on close', () => {
    const card = setup({ scrollingBody: false });
    card.viewport.offsetTop = 220;
    card.window.dispatchEvent(new Event('scroll'));
    card.frame();
    expect(card.sheet.style.setProperty).toHaveBeenCalledWith('--card-top', '40px');
    expect(card.pending.size).toBe(0);
    card.sheet.style.setProperty.mockClear();
    card.cleanup?.();
    card.window.dispatchEvent(new Event('scroll'));
    card.frame();
    expect(card.sheet.style.setProperty).not.toHaveBeenCalled();
    expect(card.request).toHaveBeenCalledTimes(1);
  });

  it('uses the scrolling body for scroll notifications when one is present', () => {
    const card = setup();
    card.window.dispatchEvent(new Event('scroll'));
    expect(card.request).not.toHaveBeenCalled();
  });

  it('tracks a position-only change with fixed ancestor sizes', () => {
    const card = setup({ content: 500 }); card.move(); card.frame();
    expect(card.sheet.style.setProperty).toHaveBeenCalledWith('--card-top', '-70px');
    expect(card.sheet.focus).toHaveBeenCalledTimes(1);
  });

  it('tracks body height changes without a window resize', () => {
    const card = setup(); card.shrink(); card.frame();
    expect(card.sheet.style.setProperty).toHaveBeenCalledWith('--card-max', '490px');
  });

  it.each([
    { name: '140 px body', geometry: { top: 230, bottom: 240 }, max: 140 },
    { name: '120 px body', geometry: { top: 210, bottom: 220 }, max: 120 },
    { name: '80 px body', geometry: { top: 170, bottom: 180 }, max: 80 },
    { name: '80 px visual viewport', geometry: { viewportTop: 200, viewportHeight: 80 }, max: 80 },
    { name: 'zero-height visual viewport', geometry: { viewportTop: 200, viewportHeight: 0 }, max: 0 },
  ])('caps the card at the visible area, with no floor ($name)', ({ geometry, max }) => {
    expect(setup(geometry).placement['--card-max']).toBe(`${max}px`);
  });

  it('cancels layout tracking when the card closes', () => {
    const card = setup(); card.shrink(); card.cleanup?.(); card.frame();
    card.body.dispatchEvent(new Event('scroll'));
    card.viewport.dispatchEvent(new Event('resize'));
    card.viewport.dispatchEvent(new Event('scroll'));
    card.window.dispatchEvent(new Event('resize'));
    expect(card.pending.size).toBe(0);
    expect(card.sheet.style.setProperty).not.toHaveBeenCalled();
    expect(card.observer.disconnect).toHaveBeenCalledOnce();
    expect(card.mutations.disconnect).toHaveBeenCalledTimes(2);
  });
});

// 2.0.4 part 3 (design Decision 3, the menus mockup's page head): the strip's small ‹ › show at every width (a phone's too, where the
// width-only rule used to hide them), and the touch-or-phone query keeps them and the tabs 44 px targets, as it keeps the pagers.
it('shows the section strip’s ‹ › at every width and keeps them and the tabs 44 px under the touch sizing for pagers', () => {
  const css = readFileSync('src/features/paging/paging.module.css', 'utf8');
  expect(css).not.toMatch(/\.stripMove\s*\{[^}]*display:\s*none/);
  const touch = css.indexOf('@media (hover: none), (max-width: 480px)');
  expect(touch).toBeGreaterThan(-1);
  // Only that media block: from its query to its closing brace at the start of a line.
  const block = css.slice(touch, css.indexOf('\n}\n', touch));
  expect(block).toMatch(/\.stripMove\s*\{\s*width:\s*44px;\s*min-height:\s*44px;/);
  expect(block).toMatch(/\.tab\s*\{\s*min-height:\s*44px;/);
});

describe('section strip browser coverage', () => {
  const source = readFileSync('tests/browser/sections.spec.ts', 'utf8');
  const tabletStart = source.indexOf("test('a wide touch tablet");

  it('measures the first word at 320 px instead of an invented character count', () => {
    const phone = source.slice(source.indexOf('for (const width of [320'), tabletStart);
    expect(phone).toContain('text.trim().split(/\\s+/)[0]');
    expect(phone).not.toContain('width === 320 ? 4 : 8');
  });

  it('checks horizontal overflow and strip height at the 481 px touch boundary', () => {
    const tablet = source.slice(tabletStart, source.indexOf("for (const section of ['Inventory', 'Shops']) test(`the open"));
    const boundary = tablet.slice(tablet.indexOf('width: 481'));
    expect(boundary).toContain('expect(await noHorizontalScroll(page)).toBe(true)');
    expect(boundary).toMatch(/expect\(\(await strip\.boundingBox\(\)\)!\.height\)\.toBeLessThanOrEqual/);
  });
});
