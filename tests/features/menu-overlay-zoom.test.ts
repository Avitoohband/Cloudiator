import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { ProfileLayer } from '@/features/character/ProfileCard';
import { useBannerPlace } from '@/features/arrivals/useBannerPlace';
import { hooks } from '../fixtures/hook-runtime';

const mode = vi.hoisted(() => ({ effects: false }));
vi.mock('react', async original => {
  const api = (await import('../fixtures/hook-runtime')).hooks.api;
  return { ...await original<typeof import('react')>(), ...api,
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => { if (mode.effects) api.useEffect(effect, deps); },
  };
});
beforeEach(() => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 900, matchMedia: () => ({ matches: false }) }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { hooks.reset(); mode.effects = false; vi.unstubAllGlobals(); });

it.each([
  ['left', '--card-left', '492px'],
  ['right', '--card-top', '96px'],
] as const)('places the unzoomed profile card beside a %s menu measured at 0.8 (menus review I1)', (menuPlace, property, expected) => {
  const surface = { currentCSSZoom: 0.8, offsetLeft: 100, offsetTop: 120, offsetWidth: 500 };
  vi.stubGlobal('document', { querySelector: () => surface });
  const props = { target: { gladiatorId: 'g', name: 'Aster', screen: null, record: null, focus: false },
    world: null, reads: null, ownerId: null, roster: null, sceneStatus: 'ready' as const, following: null, nowMs: 0,
    menuPlace, onFollow() {}, onWatch() {}, onOpenMenu() {}, onClose() {} };
  hooks.start();
  const tree = ProfileLayer(props) as ReactElement<{ ref: { current: unknown }; style?: Record<string, string> }>;
  tree.props.ref.current = { offsetWidth: 260, offsetHeight: 120 };
  hooks.flush(); hooks.start();
  const placed = ProfileLayer(props) as typeof tree;
  expect(placed.props.style?.[property]).toBe(expected);
});

it.each([
  ['left', 'panelClearLeft', 655.2],
  ['right', 'panelClearRight', 1212],
] as const)('keeps the unzoomed banner clear of the %s menu at 0.8 (menus review I1)', (place, property, expected) => {
  mode.effects = true;
  const panel = { currentCSSZoom: 0.8, offsetLeft: 100, offsetWidth: 704 };
  const shell = { clientWidth: 1280, getBoundingClientRect: () => ({ top: 0 }),
    querySelector: (selector: string) => selector.includes('data-menu-surface') ? panel : null };
  const ref = { current: shell as unknown as HTMLElement };
  hooks.start(); useBannerPlace(ref, 'player', 'inventory', place); hooks.flush();
  hooks.start();
  const result = useBannerPlace(ref, 'player', 'inventory', place);
  expect(result[property]).toBeCloseTo(expected);
});
