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
