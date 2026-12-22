import { expect, it } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { wearSound } from '@/features/audio/wear-sound';

type Entry = { id: string; slot: string; templateId: string; arenaTemplate?: string };
const wood = new Set(['axe', 'spear', 'bow']);

/** What a piece's group should be, said once and independently of the code: the weapon's kind, else plate. */
function expected(entry: Entry, kind: string) {
  if (entry.slot !== 'weapon') return 'wear-plate';
  return wood.has(kind) ? 'wear-wood' : 'wear-metal';
}

for (const [version, catalog] of [['v1', CATALOG_V1], ['v2', CATALOG_V2]] as const) {
  it(`maps every ${version} catalog piece to the sound of its group, from its template and slot`, () => {
    const seen = new Set<string>();
    // The v2 catalog repeats the v1 pieces; an instance of one of those carries version v1, so only v2's own pieces count here.
    for (const entry of Object.values(catalog.items).filter(entry => version === 'v1' || !Object.hasOwn(CATALOG_V1.items, entry.id)) as Entry[]) {
      // The weapon's kind is its arena template where it has one (the 2.0 pool pieces carry their own names), else its template.
      const kind = entry.arenaTemplate ?? entry.templateId;
      const sound = wearSound({ catalogId: entry.id, catalogVersion: version });
      expect(sound, entry.id).toBe(expected(entry, kind));
      seen.add(sound);
    }
    expect([...seen].sort()).toEqual(['wear-metal', 'wear-plate', 'wear-wood']);
  });
}

it('plays the plate sound for a round shield, helmets, body armor and shoes, and metal for a sword', () => {
  for (const id of ['round-shield:1:common', 'leather-hood:5:rare', 'iron-helmet:10:common', 'light-armor:1:common', 'heavy-armor:5:uncommon', 'light-boots:1:common', 'heavy-boots:10:renown']) {
    expect(wearSound({ catalogId: id, catalogVersion: 'v1' }), id).toBe('wear-plate');
  }
  expect(wearSound({ catalogId: 'sword:1:common', catalogVersion: 'v1' })).toBe('wear-metal');
  for (const kind of ['axe', 'spear', 'bow']) expect(wearSound({ catalogId: `${kind}:1:common`, catalogVersion: 'v1' }), kind).toBe('wear-wood');
});

it('treats a piece the catalog does not know as metal, never silent', () => {
  expect(wearSound({ catalogId: 'unknown:1:common', catalogVersion: 'v9' })).toBe('wear-metal');
});

it('plays a weapon the list does not name as metal', () => {
  // A weapon whose template is not named by the list: the 2.0 pool's names, mapped through their arena template; none is left over.
  const odd = Object.values(CATALOG_V2.items).filter(entry => entry.slot === 'weapon' && !['sword', 'axe', 'spear', 'bow'].includes(entry.arenaTemplate ?? entry.templateId));
  for (const entry of odd) expect(wearSound({ catalogId: entry.id, catalogVersion: 'v2' }), entry.id).toBe('wear-metal');
});
