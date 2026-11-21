import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { PageDots } from '@/features/paging/PageDots';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api }));
vi.mock('@/features/shell/menu-prefs', () => ({ useMenuPrefs: () => [{ lists: 'pages' }, () => {}] }));
vi.mock('@/features/paging/useCompactLayout', () => ({ useCompactLayout: () => true }));
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout, matchMedia: () => ({ matches: false }) }));
});
afterEach(() => { hooks.reset(); vi.useRealTimers(); vi.unstubAllGlobals(); });
type Props = { children?: ReactNode; ref?: { current: unknown }; role?: string; 'data-dot'?: number; 'aria-hidden'?: string;
  style?: { left?: string }; onPointerEnter?(event: { pointerType: string }): void;
  onPointerDown?(event: ReactPointerEvent<HTMLDivElement>): void; onPointerMove?(event: ReactPointerEvent<HTMLDivElement>): void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function dotsHost({ width = 1000, clipped = false, vertical = false } = {}) {
  let current = 1;
  const root = { clientWidth: width, clientHeight: 1000 };
  vi.stubGlobal('document', { documentElement: root });
  const port = { currentCSSZoom: 0.8, parentElement: null, clientLeft: 4, clientTop: vertical ? 10 : 0,
    clientWidth: 200, clientHeight: vertical ? 100 : 1000, getBoundingClientRect: () => ({ left: 100, top: vertical ? 400 : 0 }) };
  vi.stubGlobal('getComputedStyle', () => ({ overflowX: 'auto', overflowY: 'auto' }));
  const style = { left: '' };
  const bubble = { currentCSSZoom: 0.8, style, dataset: { side: '' }, getBoundingClientRect: () => {
    const centre = 100 + Number.parseFloat(style.left || '0') * 0.8;
    return { left: centre - 40, right: centre + 40, top: bubble.dataset.side === 'above' ? 430 : 478, bottom: bubble.dataset.side === 'above' ? 450 : 498 };
  } };
  const dots = [0, 50, 190].map((left, i) => ({ dataset: { dot: String(i + 1) }, offsetLeft: left, offsetWidth: 20,
    getBoundingClientRect: () => ({ left: 100 + left * 0.8, right: 100 + (left + 20) * 0.8, width: 16 }) }));
  const row = { currentCSSZoom: 0.8, parentElement: clipped ? port : null, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 100 }), querySelectorAll: () => dots,
    querySelector: (selector: string) => dots.find(dot => selector.includes(`"${dot.dataset.dot}"`)) };
  const draw = () => {
    hooks.start();
    const tree = PageDots({ count: 3, current, place: vertical ? 'below' : 'above', onGo: page => { current = page; } });
    const nodes = elements(tree);
    nodes[0].props.ref!.current = row;
    const tooltip = nodes.find(node => node.props.role === 'tooltip');
    if (tooltip) tooltip.props.ref!.current = bubble;
    hooks.flush();
    return { tree: nodes[0], nodes };
  };
  const hover = (at: number) => { draw().nodes.find(node => node.props['data-dot'] === at)!.props.onPointerEnter!({ pointerType: 'mouse' }); draw(); };
  const pointer = (x: number) => ({ button: 0, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: 500,
    currentTarget: row, target: { closest: () => dots[1] } }) as unknown as ReactPointerEvent<HTMLDivElement>;
  return { draw, hover, pointer, bubble };
}

it('keeps the scrub bubble and finger in CSS coordinates at 0.8 (menus review I1)', () => {
  const host = dotsHost();
  host.draw().tree.props.onPointerDown!(host.pointer(148));
  vi.advanceTimersByTime(300);
  host.draw().tree.props.onPointerMove!(host.pointer(180));
  const { nodes } = host.draw();
  expect(Number.parseFloat(host.bubble.style.left)).toBeCloseTo(100);
  const finger = nodes.find(node => node.props.style?.left);
  expect(Number.parseFloat(finger!.props.style!.left!)).toBeCloseTo(100);
});

it('converts the viewport bubble clamp back to CSS px at 0.8 (menus review I1)', () => {
  const host = dotsHost({ width: 240 });
  host.hover(3);
  // Centre 200 CSS px, right edge 300 viewport px: shift to 240 - 3.2, then convert back.
  expect(Number.parseFloat(host.bubble.style.left)).toBeCloseTo(121);
});

it('clips dots bubbles against scaled client borders and widths at 0.8 (menus review I1)', () => {
  const host = dotsHost({ clipped: true });
  host.hover(3);
  expect(Number.parseFloat(host.bubble.style.left)).toBeCloseTo(150);
});

it('uses scaled client top and height when choosing a bubble side at 0.8 (menus review I1)', () => {
  const host = dotsHost({ clipped: true, vertical: true });
  host.hover(2);
  expect(host.bubble.dataset.side).toBe('above');
});
