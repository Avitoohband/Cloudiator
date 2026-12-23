// Deterministic 50-gladiator public world for fixture previews and scene tests.
// Uses only public projection fields; no private schedules, wallets or seeds.
import type { CampLocation, EquipmentSilhouette, PublicActor, WorldSnapshot } from '@contracts/reads';
import type { ClassId, LeagueId } from '@contracts/commands';
import { randomAppearance, type Appearance } from '@domain/appearance';
import type { PetId, PetWords } from '@domain/pets';
import { phaseOfSlot, SLOT_MS } from './lighting';
import { hashString } from './actors';

const NAMES = ['Aster', 'Brennus', 'Cassia', 'Drusus', 'Eira', 'Flavia', 'Gaius', 'Hesper', 'Ilaria', 'Jovan', 'Kael', 'Livius', 'Mira', 'Nero', 'Octavia', 'Pax',
  'Quintus', 'Rhea', 'Severus', 'Talia', 'Ursa', 'Varro', 'Wren', 'Xanthe', 'Yara', 'Zeno', 'Atticus', 'Bryn', 'Corvin', 'Dara', 'Elio', 'Fenna', 'Galen', 'Hale',
  'Isolde', 'Juno', 'Kestrel', 'Lucan', 'Maren', 'Niko', 'Orla', 'Petra', 'Remus', 'Sabine', 'Tiber', 'Una', 'Vesta', 'Wulf', 'Xeno', 'Yorick'];
/**
 * The titles the fixture world wears (Patch 1.7 spec "Client", the approved mockup), by name: Aster (the owner) Founder, then the crowd's. Ilaria
 * and everyone not named here wear none. Octavia's long "Lion of the Arena" is there to wrap in the Gladiators list. The fixture gateway gives
 * the owner and the Arena gladiators (Lucilla, Severus) theirs by this table; the crowd takes theirs below.
 */
export const FIXTURE_TITLES: Readonly<Record<string, string>> = {
  Aster: 'founder', Atticus: 'pathfinder', Brennus: 'tiro', Eira: 'invictus', Jovan: 'crowd-pleaser', Lucilla: 'champion', Mira: 'collector', Pax: 'bloodied',
  Quintus: 'trailblazer', Severus: 'moneyed', Wren: 'rare-find', Xanthe: 'victor', Octavia: 'lion',
};
/**
 * Patch 2.0.7: the pets the fixture preview's crowd wears, by name (as `FIXTURE_TITLES`), with the words their owners wrote: Talia's winged
 * cat Mochi with three lines beside her, and Dara's tabby cat in its sorrel coat, which stays in camp while Dara is on her expedition (no
 * lines, so it says a line of its kind). `withDemoCrowd` dresses the crowd; the fixture gateway answers their words and Dara's trip.
 */
export const FIXTURE_PETS: Readonly<Record<string, { pet: PetId; stays: boolean; words: PetWords }>> = {
  Talia: { pet: 'winged-cat', stays: false, words: { name: 'Mochi', lines: ['Talia saves me the warm spot by the fire.', 'Wings are for show. Naps are for real.',
    'Pet me and I will purr for the whole camp.'], coat: null } },
  Dara: { pet: 'tabby-cat', stays: true, words: { name: 'Pepper', lines: [], coat: 'sorrel' } },
};
const CAMP_LOCATIONS: CampLocation[] = [...Array(14).fill('training'), ...Array(12).fill('rest'), ...Array(14).fill('arena'), ...Array(4).fill('orientation'), ...Array(6).fill('camp')];
const AWAY_LOCATIONS: CampLocation[] = ['expedition:woodland', 'expedition:outpost', 'expedition:mountain'];
const LOADOUTS: EquipmentSilhouette[][] = [
  ['weapon-sword', 'offhand-shield'], ['weapon-axe', 'offhand-shield', 'armor-light'], ['weapon-spear', 'armor-heavy', 'head-helmet'],
  ['weapon-bow', 'armor-light', 'head-hood'], ['weapon-sword', 'armor-light'], ['weapon-axe', 'armor-heavy', 'head-helmet', 'offhand-shield'],
  ['weapon-spear', 'armor-light'], ['weapon-sword', 'offhand-shield', 'head-hood'],
];
const CLASSES: ClassId[] = ['berserker', 'guardian', 'duelist'];
const LEAGUES: LeagueId[] = ['bronze', 'bronze', 'bronze', 'silver', 'silver', 'gold', 'champion'];

/** Deterministic version-4-shaped UUID from a label (fixture data only). */
function demoUuid(label: string): string {
  const hex = [0, 1, 2, 3].map(k => hashString(`${label}#${k}`).toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * A demo gladiator's look: one in three keeps the legacy look (as every gladiator created before the look could be chosen), the
 * rest get a deterministic random one, so a fixture camp shows both bodies, every hair style and the whole palettes.
 */
function demoAppearance(label: string): Appearance | null {
  let state = hashString(label);
  if (state % 3 === 0) return null;
  // mulberry32: a small seeded generator, so the same label always has the same look.
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return randomAppearance(random);
}

/** A demo crowd member's gladiator and activity ids by name (the first of that name), or null for a name the crowd lacks. */
export function demoGladiator(name: string): { gladiatorId: string; activityId: string } | null {
  const i = NAMES.indexOf(name);
  return i < 0 ? null : { gladiatorId: demoUuid(`demo-gladiator-${i}`), activityId: demoUuid(`demo-activity-${i}`) };
}

/** `inCamp` gladiators spread over the camp zones plus `away` gladiators on expeditions. */
export function createDemoWorld(serverNowMs: number, inCamp = 50, away = 6): WorldSnapshot {
  const count = inCamp + away;
  const slotIndex = Math.floor(serverNowMs / SLOT_MS);
  const startsAtMs = slotIndex * SLOT_MS;
  const actors: PublicActor[] = Array.from({ length: count }, (_, i) => {
    const h = hashString(`demo-${i}`);
    // A stride coprime with 50 spreads even a small crowd over every camp zone (all 50 still use each once).
    const location = i < inCamp ? CAMP_LOCATIONS[(i * 7) % CAMP_LOCATIONS.length] : AWAY_LOCATIONS[(i - inCamp) % AWAY_LOCATIONS.length];
    return {
      gladiatorId: demoUuid(`demo-gladiator-${i}`),
      name: NAMES[i % NAMES.length],
      classId: CLASSES[h % CLASSES.length],
      equipmentSilhouettes: LOADOUTS[(h >>> 3) % LOADOUTS.length],
      appearance: demoAppearance(`demo-look-${i}`),
      league: LEAGUES[(h >>> 7) % LEAGUES.length],
      level: 1 + ((h >>> 11) % 12),
      phase: phaseOfSlot(slotIndex),
      location,
      activityId: demoUuid(`demo-activity-${i}`),
      activityStatus: 'active',
      startsAtMs,
      endsAtMs: startsAtMs + SLOT_MS,
      visibleStage: null,
      resting: false,
      // The crowd's own names only (a second lap of the names is a different gladiator), and not Aster, who is the owner in a fixture preview.
      title: i < NAMES.length && NAMES[i] !== 'Aster' ? FIXTURE_TITLES[NAMES[i]] ?? null : null,
    };
  });
  return { revision: `demo-${slotIndex}`, serverNowMs, slotIndex, actors };
}

/** A crowd member wearing its `FIXTURE_PETS` pet: in its coat, and in camp while its owner is on an expedition when the pet stays. */
function withFixturePet(actor: PublicActor): PublicActor {
  const sample = FIXTURE_PETS[actor.name];
  if (!sample || actor.gladiatorId !== demoGladiator(actor.name)?.gladiatorId) return actor;
  const { coat } = sample.words, away = actor.location.startsWith('expedition');
  return { ...actor, looks: { banner: null, pet: sample.pet, ...(coat ? { petCoat: coat } : {}), ...(sample.stays && away ? { petInCamp: true } : {}) } };
}
/**
 * Fixture previews only: surround the fixture actors with a demo crowd, filling the world to its 50 public rows
 * (6 of them away). When the fixture world has its own Arena entrants (with timelines), the crowd trains or rests
 * instead, so every Arena entrant in the preview has a real timeline to read. 2.0.7: Talia and Dara wear their `FIXTURE_PETS`.
 */
export function withDemoCrowd(world: WorldSnapshot, away = 6, rows = 50): WorldSnapshot {
  const inCamp = Math.max(0, rows - away - world.actors.length);
  const arena = world.actors.some(a => a.location === 'arena');
  const crowd = createDemoWorld(world.serverNowMs, inCamp, away).actors
    .filter(a => !world.actors.some(b => b.gladiatorId === a.gladiatorId))
    .map((a, i): PublicActor => (arena && a.location === 'arena' ? { ...a, location: i % 2 ? 'rest' : 'training' } : a))
    .map(withFixturePet);
  return { ...world, actors: [...world.actors, ...crowd] };
}
