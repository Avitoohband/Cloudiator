// The DOM portrait draws each layer from its own atlas: a gear layer (level 15-30 tier piece) comes from the looks atlas and is
// simply left out until that atlas has loaded. Rendered to static markup (no browser): the atlas hook is replaced by a fixed table set.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SKINS } from '@domain/skins';
import gladiators from '../../public/assets/actors/gladiators.json';
import looks from '../../public/assets/ui/looks.json';
import manifest from '../../public/assets/manifest.json';

let tables = new Map<string, unknown>();
vi.mock('../../src/features/character/use-atlases', () => ({ SPRITE_ATLASES: ['gladiators', 'looks'], useAtlases: () => tables }));

const actor = (showGearSkin: string | null) => ({
  gladiatorId: 'a0000000-0000-4000-8000-000000000001', appearance: null, equipmentSilhouettes: ['summit-plate'],
  looks: { banner: 'none', pet: null, skin: showGearSkin, owned: [], bagSlotsBought: 0 }, botTeam: null,
}) as never;
const render = async (props: { skin?: string | null; showGear?: boolean }) => {
  const { ActorPortrait } = await import('../../src/features/character/ActorPortrait');
  return renderToStaticMarkup(createElement(ActorPortrait, { actor: actor(props.skin ?? null), showGear: props.showGear }));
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
