import { afterEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OwnShowoff, ShowoffCard } from '../../src/features/showoff/ShowoffCard';
import { ProfileCard } from '../../src/features/character/ProfileCard';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';
import type { PublicActor } from '@contracts/reads';
import type { ProfileRead } from '../../src/lib/api/reads';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api }));
afterEach(() => hooks.reset());

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

function ownShowoffView(actor: PublicActor, reads: { profile(id: string): Promise<ProfileRead> }) {
  let open: (() => void) | undefined;
  const render = (shownActor = actor) => {
    hooks.start();
    const tree = OwnShowoff({ actor: shownActor, reads, children: action => { open = action; return null; } });
    hooks.flush();
    return elements(tree).find(node => node.type === ShowoffCard);
  };
  render();
  return { render, open: () => open!() };
}

it('renders the chosen Arena banner at first open and after the profile arrives', async () => {
  const gateway = createFixtureGateway(), owner = await gateway.owner();
  const profile = await gateway.profile(owner.gladiatorId);
  const actor: PublicActor = { ...profile.actor, looks: { banner: 'arena', pet: null } };
  const reads = { profile: vi.fn(async (_id: string) => ({ ...profile, banner: true })) };
  const view = ownShowoffView(actor, reads);
  view.open();
  const loading = renderToStaticMarkup(view.render()!);
  await reads.profile.mock.results[0].value;
  expect(loading).toContain('data-showoff-banner="arena"');
  expect(renderToStaticMarkup(view.render()!)).toContain('data-showoff-banner="arena"');
});

it('keeps the chosen Arena banner when the profile read fails', async () => {
  const gateway = createFixtureGateway(), owner = await gateway.owner();
  const { actor } = await gateway.profile(owner.gladiatorId);
  const reads = { profile: vi.fn(async (_id: string) => { throw new Error('Unavailable'); }) };
  const view = ownShowoffView({ ...actor, looks: { banner: 'arena', pet: null } }, reads);
  view.open(); view.render();
  await expect(reads.profile.mock.results[0].value).rejects.toThrow('Unavailable');
  expect(renderToStaticMarkup(view.render()!)).toContain('data-showoff-banner="arena"');
});

it('closes the old owner’s Showoff card when the owner changes', async () => {
  const gateway = createFixtureGateway(), owner = await gateway.owner();
  const profile = await gateway.profile(owner.gladiatorId);
  const next = { ...profile.actor, gladiatorId: 'other-owner', name: 'Next owner' };
  const nextProfile = { ...profile, actor: next, titles: [], banner: false };
  const reads = { profile: vi.fn(async (id: string) => id === next.gladiatorId ? nextProfile : profile) };
  const view = ownShowoffView(profile.actor, reads);
  view.open(); view.render();
  await reads.profile.mock.results[0].value;
  expect(view.render()?.props.profile).toMatchObject({ actor: { gladiatorId: owner.gladiatorId }, titles: profile.titles });

  expect(view.render(next)).toBeUndefined();
  expect(view.render()).toBeUndefined();
  expect(view.render(next)).toBeUndefined();
  view.open();
  expect(view.render(next)?.props.profile).toMatchObject({ actor: { gladiatorId: next.gladiatorId }, titles: [] });
  await reads.profile.mock.results[1].value;
  expect(reads.profile.mock.calls).toEqual([[owner.gladiatorId], [next.gladiatorId]]);
});

it('opens the owner public profile from Looks, preserves the chosen public Looks and closes the card', async () => {
  const gateway = createFixtureGateway(), owner = await gateway.owner();
  const profile = await gateway.profile(owner.gladiatorId);
  const actor: PublicActor = { ...profile.actor, looks: { banner: 'supporter', pet: 'camp-dog' } };
  const reads = { profile: vi.fn(async (id: string) => gateway.profile(id)) };
  let open: (() => void) | undefined;
  const render = () => {
    hooks.start();
    const tree = OwnShowoff({ actor, reads, children: action => { open = action; return null; } });
    hooks.flush();
    return elements(tree).find(node => node.type === ShowoffCard);
  };
  expect(render()).toBeUndefined(); expect(open).toBeTypeOf('function');
  open!(); const loading = render();
  expect((loading!.props.profile as ProfileRead).actor.gladiatorId).toBe(owner.gladiatorId);
  await reads.profile.mock.results[0].value;
  const card = render()!;
  expect(reads.profile).toHaveBeenCalledExactlyOnceWith(owner.gladiatorId);
  expect(card.props.profile).toMatchObject({ actor: { gladiatorId: owner.gladiatorId, looks: { banner: 'supporter', pet: 'camp-dog' } }, titles: profile.titles });
  (card.props.onClose as () => void)(); expect(render()).toBeUndefined();
});

it('offers no Looks opener without an own public actor or profile reader', () => {
  for (const props of [{ actor: null, reads: { profile: async () => { throw new Error('must not read'); } } }, { actor: null, reads: null }]) {
    hooks.reset(); hooks.start();
    let open: unknown = 'unset';
    OwnShowoff({ ...props, children: action => { open = action; return null; } }); hooks.flush();
    expect(open).toBeUndefined();
  }
});

it('the profile opener derives Showoff Looks from the current actor instead of the legacy earned flag', async () => {
  const gateway = createFixtureGateway(), owner = await gateway.owner(), profile = await gateway.profile(owner.gladiatorId);
  const actor = { ...profile.actor, looks: { banner: null, pet: 'camp-dog' as const } };
  const props = { actor, profile: { ...profile, banner: true }, own: false, nowMs: 0, onFollow() {}, onOpenMenu() {} };
  const render = () => { hooks.start(); return elements(ProfileCard(props)); };
  const button = render().find(node => node.type === 'button' && node.props.children === '✦ Showoff card')!;
  (button.props.onClick as () => void)();
  const card = render().find(node => node.type === ShowoffCard)!;
  const html = renderToStaticMarkup(card);
  expect(html).not.toContain('data-showoff-banner');
  expect(html).toContain('data-showoff-pet="camp-dog"');
  expect((card.props.profile as ProfileRead).actor.looks).toEqual({ banner: null, pet: 'camp-dog' });
});
