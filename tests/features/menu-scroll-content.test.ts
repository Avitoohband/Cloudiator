import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement, isValidElement, type ReactElement, type ReactNode, type RefObject } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HistoryEntry } from '@contracts/reads';
import { TitlePicker } from '@/features/titles/TitlePicker';
import { GladiatorHistory } from '@/features/character/GladiatorHistory';
import { createHistoryStore } from '@/features/character/history-store';
import { MarketOffers } from '@/features/market/MarketPanel';
import { StandingsView, type StandingsModel } from '@/features/arena/StandingsPanel';
import { MENU_PREFS_KEY, writeMenuPrefs } from '@/features/shell/menu-prefs';
import { ownerFixture } from '../fixtures/domain';
import { ARENA_STANDINGS } from '../fixtures/arena-build';
import { MARKET_ROWS } from '../fixtures/market';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api }));
beforeEach(() => {
  const data = new Map([[MENU_PREFS_KEY, '{"lists":"scroll"}']]);
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
});
afterEach(() => { hooks.reset(); vi.unstubAllGlobals(); });
type Props = { children?: ReactNode; ref?: RefObject<HTMLElement | null>; 'data-list-end'?: string; onClick?(): void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}

it('keeps the existing later-title line after all choices in Scroll (menus 2.0 review)', () => {
  const props = { owner: ownerFixture, gateway: { command: vi.fn(), profile: vi.fn() }, refresh() {}, onWorn() {}, onClose() {} };
  hooks.start();
  const tree = TitlePicker(props);
  elements(tree).find(node => node.type === 'button' && Array.isArray(node.props.children) && node.props.children[0] === 'All · ')!.props.onClick!();
  hooks.start();
  const html = renderToStaticMarkup(TitlePicker(props));
  expect(html).toContain('4 more arrive later: 2 in the Deep, Outfitter with the new gear, and Legend-Bearer if a Legendary rarity ever comes.');
});

it('keeps the existing history-end line after the final older batch in Scroll (menus 2.0 review)', async () => {
  const row = (n: number): HistoryEntry => ({ entryId: `entry-${n}`, activityId: `activity-${n}`, kind: 'arena',
    foughtAtMs: 1000 - n, settledAtMs: 1000 - n, result: 'victory', success: true, replayExpiry: { state: 'expired' },
    league: null, tournamentId: null, round: null, place: null, expeditionId: null, opponent: null });
  const store = createHistoryStore({ history: async (_id, _kind, cursor) => cursor ? { rows: [row(2)], nextCursor: null } : { rows: [row(1)], nextCursor: 'older' } }, 'gladiator', false);
  store.load('arena'); await Promise.resolve(); await store.more('arena');
  hooks.start();
  const html = renderToStaticMarkup(createElement(GladiatorHistory, { store, kind: 'arena', name: 'Aster', own: false,
    nowMs: 2000, onKind() {}, onBack() {}, onWatch() {} }));
  expect(html).toContain('That is everything.');
});

it('keeps a Marketplace end marker mounted when the loaded offers have no search match (menus 2.0 review)', () => {
  hooks.start();
  const tree = MarketOffers({ model: { rows: [...MARKET_ROWS], nextCursor: 'older', status: 'ready' }, query: 'no-such-item',
    access: 'browse', ownerId: null, now: 0, busy: false, onBuy() {}, onCancel() {}, onMore() {}, onRetry() {}, onRefresh() {} });
  const marker = elements(tree).find(node => node.props['data-list-end'] !== undefined);
  expect(marker).toBeDefined();
  expect(marker!.props.ref).toBeDefined();
});

it('does not replace a restored Standings row with a table-top jump when entering Scroll (menus 2.0 review)', () => {
  writeMenuPrefs({ lists: 'pages' });
  const model: StandingsModel = { league: 'bronze', rows: ARENA_STANDINGS.bronze.slice(0, 1), nextCursor: null,
    seasonId: null, archived: false, status: 'ready', ownerId: null, own: null, seasons: [], nowMs: 0 };
  const jump = vi.fn();
  const draw = () => {
    hooks.start();
    const tree = StandingsView({ model, onLeague() {}, onMore() {}, onRetry() {} });
    const table = elements(tree).find(node => node.type === 'div' && node.props.ref);
    expect(table).toBeDefined();
    table!.props.ref!.current = { scrollIntoView: jump } as unknown as HTMLElement;
    hooks.flush();
  };
  draw(); writeMenuPrefs({ lists: 'scroll' }); draw();
  expect(jump).not.toHaveBeenCalled();
});
