import { afterEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { BuildPanel } from '@/features/build/BuildPanel';
import { createDisplayClock } from '@/game/display-clock';
import type { GameGateway } from '@/lib/api/gateway';
import { ownerFixture } from '../fixtures/domain';

// Drive the real form's handlers, retaining hook state between renders (worn-equipment-ui.test.ts).
// Browser coverage owns the mounted DOM, focus and the live transport.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], index: 0, effects: [] as (() => unknown)[] }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => {
    const at = hooks.index++;
    if (!(at in hooks.slots)) hooks.slots[at] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[at], (next: unknown) => { hooks.slots[at] = typeof next === 'function' ? next(hooks.slots[at]) : next; }];
  },
  useRef: (current: unknown) => { const at = hooks.index++; return hooks.slots[at] ?? (hooks.slots[at] = { current }); },
  useId: () => `plan-${hooks.index++}`,
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => unknown) => { hooks.effects.push(effect); },
  useLayoutEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, _read: unknown, serverRead: () => unknown) => serverRead(),
}));
afterEach(() => { hooks.slots = []; hooks.index = 0; hooks.effects = []; vi.unstubAllGlobals(); });
type Element = ReactElement<{
  children?: ReactNode; id?: string; value?: unknown; onChange?(event: unknown): void; onSubmit?(event: unknown): void;
}>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Element['props']>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const html = (node: ReactNode) => renderToStaticMarkup(node).replaceAll('<!-- -->', '');
function form(owner: OwnerState = structuredClone(ownerFixture)) {
  const clock = createDisplayClock(); clock.freeze(1_791_592_800_000);
  const command = vi.fn<GameGateway['command']>().mockResolvedValue({ ok: true, receiptId: 'queued', value: {} });
  const render = () => { hooks.index = 0; hooks.effects = []; return BuildPanel({ owner, clock, gateway: { command } as unknown as GameGateway, refresh: async () => {} }); };
  return { render, command };
}

it('shows the Health potion select under Stance with the four choices and its help (battle plan)', () => {
  const owner = structuredClone(ownerFixture);
  owner.currentBuild.healthPotionBelow = 60;
  const entry = CATALOG_V1.potions['health-potion'];
  owner.inventory = [2, 3].map((quantity, index) => ({ ...structuredClone(entry), id: `potion-${index}`, ownerId: owner.gladiatorId,
    catalogId: 'health-potion', catalogVersion: 'v1', quantity, origin: 'shop', reservation: null }));
  const tree = form(owner).render();
  const fieldset = elements(tree).find(node => node.type === 'fieldset')!;
  const markup = html(fieldset);
  expect(markup).toMatch(/<legend(?: [^>]*)?>Class and battle plan<\/legend>/);
  expect(markup).toContain('<label for="build-potion">Health potion</label>');
  expect(elements(fieldset).filter(node => node.type === 'select').map(node => node.props.id)).toEqual(['build-stance', 'build-potion']);
  expect(markup).toMatch(/<option value="0">Never drink one<\/option>.*<option value="25">Below 25% health<\/option>.*<option value="40">Below 40% health<\/option>.*<option value="60" selected="">Below 60% health<\/option>/);
  expect(markup).toContain('In a fight your gladiator drinks a health potion by itself when its health falls below this share: one a fight, while you have potions (5 now). Saved with the build, as stance is: it applies from the next slot.');
});

it('defaults an owner without a share to 40 and sends the chosen share with Queue build (battle plan)', async () => {
  const panel = form();
  let tree = panel.render();
  const select = elements(tree).find(node => node.props.id === 'build-potion');
  expect(select?.props.value).toBe(40);
  // Effects stay unmounted; this case checks the submitted command before its asynchronous reply.
  vi.stubGlobal('document', { activeElement: null, body: {} });
  select!.props.onChange!({ target: { value: '60' } });
  tree = panel.render();
  expect(elements(tree).find(node => node.props.id === 'build-potion')?.props.value).toBe(60);
  elements(tree).find(node => node.type === 'form')!.props.onSubmit!({ preventDefault() {} });
  expect(panel.command).toHaveBeenCalledWith(expect.objectContaining({ kind: 'queue-build', healthPotionBelow: 60 }));
  await Promise.resolve();
});

it('reads the current build line with its share or no health potion (battle plan)', () => {
  const owner = structuredClone(ownerFixture), panel = form(owner);
  const summary = () => html(panel.render());
  owner.currentBuild.healthPotionBelow = 60;
  expect(summary()).toContain('guardian · balanced · health potion below 60%');
  owner.currentBuild.healthPotionBelow = 0;
  expect(summary()).toContain('guardian · balanced · no health potion');
  delete owner.currentBuild.healthPotionBelow;
  expect(summary()).toContain('guardian · balanced · health potion below 40%');
});
