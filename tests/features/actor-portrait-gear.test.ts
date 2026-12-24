// The DOM portrait draws each layer from its own atlas: a gear layer (level 15-30 tier piece) comes from the looks atlas and is
// simply left out until that atlas has loaded. Rendered to static markup (no browser): the atlas hook is replaced by a fixed table set.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SKINS } from '@domain/skins';
import gladiators from '../../public/assets/actors/gladiators.json';
import her from '../../public/assets/actors/her.json';
import looks from '../../public/assets/ui/looks.json';
import manifest from '../../public/assets/manifest.json';

let tables = new Map<string, unknown>();
// Only the loading hook is replaced; the module's pure helpers (2.0.8 `portraitCut`, `spriteAtlases`) stay as they are.
vi.mock('../../src/features/character/use-atlases', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/features/character/use-atlases')>(), useAtlases: () => tables }));

const actor = (showGearSkin: string | null, appearance: unknown = null) => ({
  gladiatorId: 'a0000000-0000-4000-8000-000000000001', appearance, equipmentSilhouettes: ['summit-plate'],
  looks: { banner: 'none', pet: null, skin: showGearSkin, owned: [], bagSlotsBought: 0 }, botTeam: null,
}) as never;
const render = async (props: { skin?: string | null; showGear?: boolean; appearance?: unknown }) => {
  const { ActorPortrait } = await import('../../src/features/character/ActorPortrait');
  return renderToStaticMarkup(createElement(ActorPortrait, { actor: actor(props.skin ?? null, props.appearance), showGear: props.showGear }));
};
const looksImage = `/assets/${manifest.atlases.looks.image}`;

beforeEach(() => { tables = new Map(); });

describe('the portrait waits for the gear atlas', () => {
  it('draws the body without the gear until the looks atlas has loaded, then draws the gear from the looks image', async () => {
    tables = new Map<string, unknown>([['gladiators', gladiators]]);
    const before = await render({});
    expect(before).toContain('data-layer="body"');
    expect(before).not.toContain('data-layer="gear-summit-plate"');
    tables = new Map<string, unknown>([['gladiators', gladiators], ['looks', looks]]);
    const after = await render({});
    const gear = /<span[^>]*data-layer="gear-summit-plate"[^>]*>/.exec(after)?.[0] ?? '';
    expect(gear).toContain(`background-image:url(${looksImage})`);
    expect(after).toContain(`background-image:url(/assets/${manifest.atlases.gladiators.image})`);
  });
});

describe('Show gear draws the tier pieces under a skin', () => {
  it('draws the gear with showGear and the costume without it', async () => {
    tables = new Map<string, unknown>([['gladiators', gladiators], ['looks', looks]]);
    const skin = Object.keys(SKINS)[0];
    expect(await render({ skin, showGear: true })).toContain('data-layer="gear-summit-plate"');
    expect(await render({ skin, showGear: false })).not.toContain('data-layer="gear-summit-plate"');
  });
});

describe('2.0.8: a woman in armor in the portrait', () => {
  const female = { body: 'female', hair: 'long', skin: 1, hairColor: 2, cloth: 3 };
  it('draws the shared cut until her frame table is in (or when it does not load), then her cut from her sheet', async () => {
    tables = new Map<string, unknown>([['gladiators', gladiators], ['looks', looks]]);
    const shared = await render({ appearance: female });
    expect(shared).toContain('data-layer="body-female"');
    expect(shared).toContain('data-layer="gear-summit-plate"');
    expect(shared).not.toContain('data-layer="her-');
    tables = new Map<string, unknown>([['gladiators', gladiators], ['looks', looks], ['her', her]]);
    const hers = await render({ appearance: female });
    const plate = /<span[^>]*data-layer="her-gear-summit-plate"[^>]*>/.exec(hers)?.[0] ?? '';
    expect(plate).toContain(`background-image:url(/assets/${manifest.atlases.her.image})`);
    expect(hers).toContain('data-layer="her-body"');
    expect(hers).not.toContain('data-layer="gear-summit-plate"');
  });
});
