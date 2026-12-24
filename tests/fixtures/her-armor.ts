// 2.0.8 (her armor, plan Task 5): two women in armor in the fixture preview's camp, so it always draws her cut and loads her sheet:
// Camilla in the full level 30 set and Junia in the early heavy set. Public fields only; they train in the yard this slot.
import type { EquipmentSilhouette, PublicActor } from '../../supabase/functions/_shared/contracts/reads.ts';
import { worldFixture } from './domain.ts';
import { fixtureUuid } from './arena-ids.ts';

/** The level 30 set by template id, as the camp's projection carries tier gear. */
export const HER_SET_30 = ['sunbreak-helm', 'summit-plate', 'crest-boots', 'sunbreak-blade', 'summit-shield'] as unknown as EquipmentSilhouette[];
/** The early heavy set: iron helmet, heavy armor and boots, with a sword and a shield. */
export const HER_HEAVY_SET: EquipmentSilhouette[] = ['weapon-sword', 'offhand-shield', 'head-helmet', 'armor-heavy', 'feet-heavy'];

const training = (label: string): Pick<PublicActor, 'location' | 'activityId' | 'activityStatus' | 'startsAtMs' | 'endsAtMs' | 'visibleStage' | 'resting' | 'phase'> => ({
  location: 'training', activityId: fixtureUuid(`her-armor-activity-${label}`), activityStatus: 'active',
  startsAtMs: worldFixture.actors[0].startsAtMs, endsAtMs: worldFixture.actors[0].endsAtMs, visibleStage: null, resting: false, phase: worldFixture.actors[0].phase,
});

export const HER_ARMOR_ACTORS: readonly PublicActor[] = [
  { gladiatorId: fixtureUuid('her-armor-camilla'), name: 'Camilla', classId: 'duelist', equipmentSilhouettes: HER_SET_30,
    appearance: { body: 'female', hair: 'ponytail', skin: 2, hairColor: 4, cloth: 6 }, league: 'gold', level: 30, ...training('camilla') },
  { gladiatorId: fixtureUuid('her-armor-junia'), name: 'Junia', classId: 'guardian', equipmentSilhouettes: HER_HEAVY_SET,
    appearance: { body: 'female', hair: 'long', skin: 4, hairColor: 1, cloth: 2 }, league: 'silver', level: 12, ...training('junia') },
];
