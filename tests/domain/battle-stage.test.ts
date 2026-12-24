import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BattleAction, BattleLog, RevealedCombatant } from '@contracts/events';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { loadAssetManifest } from '@/game/assets';
import { CLOTH_COLOURS, HAIR_COLOURS, SKIN_TONES, type Appearance } from '@domain/appearance';
import { eyeShownLayers, lookFor, planActorRoutine } from '@/game/actors';
import type { WornExtras } from '@contracts/reads';
import { LABEL_BASE, NPC_CLOTH, backdropFor, creatureFor, fighterLook, planStage, stageAt, stageLayout, type StageFrame, type StageLayout } from '@/game/battle-stage';
import { REPLAY_OUTRO_MS } from '@/game/replay';
import { FIXTURE_BATTLE_LOGS } from '../fixtures/battles';
import { POTION_REPLAY } from '../fixtures/potion-replay';

it('places a heal label above the drinker at the recorded time and removes it on seek (health potion)', () => {
  const plan = planStage(POTION_REPLAY, loadAssetManifest());
  const layout = stageLayout(loadAssetManifest(), 360, 300);
  expect(stageAt(plan, 9_059, layout).labels.some(label => label.text === '+54')).toBe(false);
  const drink = stageAt(plan, 9_060, layout).labels.find(label => label.text === '+54');
  expect(drink).toMatchObject({ kind: 'heal', target: 0, x: layout.feet[0].x, alpha: 1 });
  expect(drink!.y).toBeLessThan(layout.feet[0].y);
  expect(stageAt(plan, 9_860, layout).labels.some(label => label.text === '+54')).toBe(false);
  expect(stageAt(plan, 9_060, layout, { reducedMotion: true }).labels[0]).toMatchObject({ kind: 'heal', target: 0 });
});

const manifest = loadAssetManifest();
const PUBLIC = join(__dirname, '..', '..', 'public', 'assets');
const images = new Map<string, { width: number; rgba: Uint8Array }>();
/** Opaque pixel bounds of an atlas frame relative to its anchor, in art pixels (read from the shipped PNG). */
const boundsCache = new Map<string, { l: number; r: number; t: number; b: number } | null>();
function frameBounds(atlasKey: string, name: string) {
  const key = `${atlasKey}:${name}`;
  if (boundsCache.has(key)) return boundsCache.get(key)!;
  const atlas = manifest.atlases[atlasKey];
  if (!images.has(atlas.image)) images.set(atlas.image, decodePng(readFileSync(join(PUBLIC, atlas.image))));
  const { width, rgba } = images.get(atlas.image)!;
  const f = atlas.frames[name];
  expect(f, key).toBeDefined();
  let out: { l: number; r: number; t: number; b: number } | null = null;
  for (let y = 0; y < f.h; y += 1) for (let x = 0; x < f.w; x += 1) {
    if (!rgba[((f.y + y) * width + f.x + x) * 4 + 3]) continue;
    const [px, py] = [x - f.anchorX, y - f.anchorY];
    out = out ? { l: Math.min(out.l, px), r: Math.max(out.r, px + 1), t: Math.min(out.t, py), b: Math.max(out.b, py + 1) } : { l: px, r: px + 1, t: py, b: py + 1 };
  }
  boundsCache.set(key, out);
  return out;
}
/** Screen rectangle (CSS px) covered by a fighter pose's opaque pixels. */
function fighterRect(frame: StageFrame, i: 0 | 1, layout: StageLayout) {
  const f = frame.fighters[i];
  const s = layout.scale;
  let r = { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity };
  for (const name of f.frames) {
    const b = frameBounds(f.atlas, name);
    if (b) r = { l: Math.min(r.l, b.l), r: Math.max(r.r, b.r), t: Math.min(r.t, b.t), b: Math.max(r.b, b.b) };
  }
  const [left, right] = f.flip ? [f.x - r.r * s, f.x - r.l * s] : [f.x + r.l * s, f.x + r.r * s];
  return { left: left + frame.shake.x, right: right + frame.shake.x, top: f.y + r.t * s + frame.shake.y, bottom: f.y + r.b * s + frame.shake.y };
}
const combatant = (patch: Partial<RevealedCombatant>): RevealedCombatant => ({
  id: 'x', gladiatorId: 'x', name: 'X', classId: 'guardian', stance: 'balanced',
  attributes: { strength: 5, agility: 5, vitality: 5, endurance: 5, precision: 5 },
  maxHealth: 100, initialHealth: 100, armor: 0, weaponDamage: 6, attackIntervalMs: 1000, efficiencyBasisPoints: 10_000, equipmentSilhouettes: [], ...patch,
});
const attacksOf = (log: BattleLog) => log.events.filter((e): e is BattleAction => e.kind === 'attack');
const index = (log: BattleLog, id: string) => (log.participants[0].id === id ? 0 : 1);
const logs = Object.entries(FIXTURE_BATTLE_LOGS);
const VIEWS: [number, number][] = [[320, 300], [360, 300], [768, 340], [960, 372]];

describe('fighter looks', () => {
  it('maps battle-log catalog ids to the same layers and colours the camp uses', () => {
    const silhouettes = ['sword:1:common', 'round-shield:1:common', 'iron-helmet:1:common', 'light-armor:1:common'];
    const look = fighterLook(combatant({ id: 'g1', gladiatorId: 'g1', equipmentSilhouettes: silhouettes }), manifest);
    expect(look.kind).toBe('gladiator');
    expect(look.atlas).toBe('gladiators');
    expect(look.layers.map(l => l.id)).toEqual(['body', 'cloth', 'armor-light', 'accent', 'head-helmet', 'head-helmet-crest', 'weapon-sword', 'offhand-shield', 'held']);
    const camp = planActorRoutine({ gladiatorId: 'g1', name: 'X', classId: 'guardian', equipmentSilhouettes: [], appearance: null, league: 'bronze', level: 1, phase: 'morning',
      location: 'arena', activityId: null, activityStatus: 'idle', startsAtMs: null, endsAtMs: null, visibleStage: null, resting: false }, 1);
    const tint = Object.fromEntries(look.layers.map(l => [l.id, l.tint]));
    expect(tint).toMatchObject({ body: camp.tint.skin, cloth: camp.tint.cloth, accent: camp.tint.cloth, 'head-helmet-crest': camp.tint.cloth, 'weapon-sword': null, 'armor-light': null });
    expect(look.animations.attack).toBe('gladiator/attack/se');
  });

  it('draws a gladiator in the look it is given, and in the legacy look otherwise', () => {
    const silhouettes = ['sword:1:common', 'round-shield:1:common', 'light-armor:1:common'];
    const p = combatant({ id: 'g1', gladiatorId: 'g1', equipmentSilhouettes: silhouettes });
    const legacy = fighterLook(p, manifest);
    const look: Appearance = { body: 'female', hair: 'ponytail', skin: 4, hairColor: 3, cloth: 11 };
    const chosen = fighterLook(p, manifest, new Map([['g1', look]]));
    // Her fills (2.0.8 Task 15) go under her body, one for each piece she carries.
    expect(chosen.layers.map(l => l.id)).toEqual(['her-fill-weapon-sword', 'her-fill-offhand-shield', 'her-body', 'hair-ponytail', 'her-armor-light',
      'her-skirt', 'weapon-sword', 'offhand-shield', 'held']);
    expect(Object.fromEntries(chosen.layers.map(l => [l.id, l.tint]))).toMatchObject({
      'her-body': SKIN_TONES[4].tint, 'her-skirt': CLOTH_COLOURS[11].tint, 'hair-ponytail': HAIR_COLOURS[3].tint,
      'her-armor-light': null, 'weapon-sword': null, held: null,
    });
    // The replay draws exactly what the camp draws for the same actor.
    const camp = lookFor(look, 'g1', silhouettes);
    expect(chosen.layers.map(l => l.id)).toEqual(camp.layers);
    expect(chosen.layers.find(l => l.id === 'her-skirt')!.tint).toBe(camp.tint.cloth);
    // Nobody to look up, a legacy (null) entry, an entry for someone else, or an invalid one: the legacy look, unchanged.
    expect(legacy.layers.map(l => l.id)).toEqual(['body', 'cloth', 'hair', 'armor-light', 'accent', 'weapon-sword', 'offhand-shield', 'held']);
    expect(fighterLook(p, manifest, new Map())).toEqual(legacy);
    expect(fighterLook(p, manifest, new Map([['g1', null]]))).toEqual(legacy);
    expect(fighterLook(p, manifest, new Map([['someone-else', look]]))).toEqual(legacy);
    expect(fighterLook(p, manifest, new Map([['g1', { ...look, skin: 9 }]]))).toEqual(legacy);
    // The animations do not depend on the look.
    expect(chosen.animations).toEqual(legacy.animations);
  });

  it('names the atlas of every layer: gear on looks, body on gladiators, a creature on its own', () => {
    const look = fighterLook(combatant({ id: 'g1', gladiatorId: 'g1', equipmentSilhouettes: ['summit-plate:30:rare', 'sunbreak-blade:30:rare'] }), manifest);
    expect(look.layers).toContainEqual({ id: 'gear-summit-plate', atlas: 'looks', tint: null });
    expect(look.layers).toContainEqual(expect.objectContaining({ id: 'body', atlas: 'gladiators' }));
    expect(look.layers.every(l => l.atlas === (l.id.startsWith('gear-') ? 'looks' : 'gladiators'))).toBe(true);
    const wolf = fighterLook(combatant({ id: 'creature:timber-wolf:2', gladiatorId: null, classId: null, name: 'Timber Wolf' }), manifest);
    expect(wolf.layers.map(l => l.atlas)).toEqual([wolf.atlas]);
  });

  it('keeps NPC fallbacks and creatures out of the looks', () => {
    const look: Appearance = { body: 'female', hair: 'long', skin: 1, hairColor: 1, cloth: 1 };
    const looks = new Map([['npc:fallback:1', look], ['x', look]]);
    const npc = combatant({ id: 'npc:fallback:1', gladiatorId: null, classId: null, name: 'Iron Warden', equipmentSilhouettes: ['bow:1:common'] });
    expect(fighterLook(npc, manifest, looks)).toEqual(fighterLook(npc, manifest));
    expect(fighterLook(npc, manifest, looks).layers.map(l => l.id)).toContain('body');
    const wolf = combatant({ id: 'creature:timber-wolf:2', gladiatorId: null, classId: null, name: 'Timber Wolf' });
    expect(fighterLook(wolf, manifest, looks)).toEqual(fighterLook(wolf, manifest));
  });

  it('2.0.8: a woman in the level 30 set fights in her cut from her sheet; a man in the same set never touches it', () => {
    const set30 = ['sunbreak-blade:30:rare', 'summit-shield:30:rare', 'sunbreak-helm:30:rare', 'summit-plate:30:rare', 'crest-boots:30:rare'];
    const her: Appearance = { body: 'female', hair: 'ponytail', skin: 2, hairColor: 4, cloth: 6 };
    const him: Appearance = { body: 'male', hair: 'short', skin: 2, hairColor: 4, cloth: 6 };
    const fighter = combatant({ equipmentSilhouettes: set30 });
    const hers = fighterLook(fighter, manifest, new Map([['x', her]]));
    expect(hers.layers.map(l => l.id)).toEqual(expect.arrayContaining(['her-body', 'her-gear-summit-plate', 'her-gear-sunbreak-helm', 'her-gear-crest-boots']));
    for (const layer of hers.layers) {
      // Her layers, and only hers, come from her sheet; every idle frame a replay draws is on the sheet the layer names.
      expect(layer.atlas === manifest.actors.gladiator.her.atlas, layer.id).toBe(layer.id.startsWith('her-'));
      expect(manifest.atlases[layer.atlas].frames[`${layer.id}/idle/se/0`], layer.id).toBeDefined();
    }
    const his = fighterLook(fighter, manifest, new Map([['x', him]]));
    expect(his.layers.some(l => l.atlas === manifest.actors.gladiator.her.atlas)).toBe(false);
    expect(fighterLook(fighter, manifest).layers.some(l => l.atlas === manifest.actors.gladiator.her.atlas)).toBe(false);
  });

  it('stages a replay with the looks it is given, frame by frame in the same layers', () => {
    const log = FIXTURE_BATTLE_LOGS.pvp;
    const first = log.participants[0];
    expect(first.gladiatorId).not.toBeNull();
    const look: Appearance = { body: 'female', hair: 'long', skin: 2, hairColor: 5, cloth: 7 };
    const plan = planStage(log, manifest, new Map([[first.gladiatorId!, look]]));
    expect(plan.looks[0].layers.map(l => l.id)).toEqual(expect.arrayContaining(['her-body']));
    expect(plan.looks[0].layers.map(l => l.id)).not.toContain('body');
    // The other fighter, and a plan without looks, stay legacy.
    expect(plan.looks[1]).toEqual(planStage(log, manifest).looks[1]);
    expect(planStage(log, manifest).looks[0].layers.map(l => l.id)).toContain('body');
    // Every drawn frame of the chosen look exists in the atlas.
    const frame = stageAt(plan, 0, stageLayout(manifest, 960, 372));
    // Each layer's frames are on its own sheet (hers: `her`).
    const atlasOf = new Map(plan.looks[0].layers.map(l => [l.id, l.atlas]));
    for (const name of frame.fighters[0].frames) expect(manifest.atlases[atlasOf.get(name.split('/')[0])!].frames[name], name).toBeDefined();
    // Her body is the first layer drawn after her fills (2.0.8 Task 15).
    expect(frame.fighters[0].frames.find(name => !name.startsWith('her-fill-'))).toMatch(/^her-body\//);
  });

  it('uses the thrust and shoot attacks for spears and bows', () => {
    expect(fighterLook(combatant({ equipmentSilhouettes: ['spear:5:rare'] }), manifest).animations.attack).toBe('gladiator/thrust/se');
    expect(fighterLook(combatant({ equipmentSilhouettes: ['bow:1:common', 'light-armor:1:common'] }), manifest).animations.attack).toBe('gladiator/shoot/se');
  });

  it('draws an NPC fallback as a gladiator in neutral grey, and creatures from the creature atlas', () => {
    const npc = fighterLook(combatant({ id: 'npc:fallback:1', gladiatorId: null, classId: null, name: 'Iron Warden', equipmentSilhouettes: ['bow:1:common'] }), manifest);
    expect(npc).toMatchObject({ kind: 'npc', atlas: 'gladiators', creatureId: null });
    expect(npc.layers.find(l => l.id === 'cloth')!.tint).toBe(NPC_CLOTH);
    const wolf = fighterLook(combatant({ id: 'creature:timber-wolf:2', gladiatorId: null, classId: null, name: 'Timber Wolf' }), manifest);
    expect(wolf).toMatchObject({ kind: 'creature', atlas: 'creatures', creatureId: 'timber-wolf', home: 'woodland' });
    expect(wolf.animations).toMatchObject({ attack: 'creature-timber-wolf/attack/se', defeat: 'creature-timber-wolf/defeat/se', idle: 'creature-timber-wolf/idle/se' });
  });

  it('finds a creature by id prefix, by name, or by its catalog enemy name', () => {
    const find = (id: string, name: string) => creatureFor(combatant({ id, name, gladiatorId: null }), manifest.actors.creatures)?.id ?? null;
    expect(find('creature:frost-troll:3', 'Something')).toBe('frost-troll');
    expect(find('enemy-7', 'Raider Archer')).toBe('raider-archer');
    for (const [expedition, { enemy }] of Object.entries(CATALOG_V1.expeditions)) {
      const id = find(`enemy:${expedition}`, enemy.name);
      expect(manifest.actors.creatures.find(c => c.id === id)?.expedition, enemy.name).toBe(expedition);
    }
    expect(find('npc:fallback:1', 'Iron Warden')).toBeNull();
    expect(creatureFor(combatant({ id: 'creature:dire-wolf:1', gladiatorId: 'g' }), manifest.actors.creatures)).toBeNull();
  });

  it('warns in development whenever a non-gladiator falls back to NPC art, even with a creature id', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const look = (id: string, name: string) => creatureFor(combatant({ id, name, gladiatorId: null }), manifest.actors.creatures);
      expect(look('creature:timber-wolf:2', 'Timber Wolf')?.id).toBe('timber-wolf');
      expect(warn).not.toHaveBeenCalled();
      expect(look('creature:no-such-beast:1', 'Mystery Beast')).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('creature:no-such-beast:1');
    } finally {
      warn.mockRestore();
    }
  });

  it('draws an Arena NPC fallback (id npc:<entrant>) as an NPC without a creature lookup or warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // Named like a creature on purpose: the npc: id alone decides.
      expect(creatureFor(combatant({ id: 'npc:0d5f8471-d919-428f-9ab7-058c95821757', name: 'Timber Wolf', gladiatorId: null }), manifest.actors.creatures)).toBeNull();
      expect(fighterLook(combatant({ id: 'npc:0d5f8471-d919-428f-9ab7-058c95821757', name: 'Iron Warden', gladiatorId: null }), manifest).kind).toBe('npc');
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('stages arena bouts in the arena and encounters where the creature lives', () => {
    expect(backdropFor(FIXTURE_BATTLE_LOGS.pvp, manifest)).toBe('arena');
    expect(backdropFor(FIXTURE_BATTLE_LOGS.npc, manifest)).toBe('arena');
    expect(backdropFor(FIXTURE_BATTLE_LOGS['expedition-2'], manifest)).toBe('woodland');
  });

  it('stages tournament bouts, and only them, in the tournament arena (Task 28)', () => {
    expect(manifest.closeups.backdrops.tournament).toBe('tournament');
    expect(backdropFor(FIXTURE_BATTLE_LOGS.pvp, manifest, { tournament: true })).toBe('tournament');
    expect(backdropFor(FIXTURE_BATTLE_LOGS.tie, manifest, { tournament: true })).toBe('tournament');
    // Arena bouts (ranked, unranked, against an NPC) and practice fights pass no flag, or false.
    expect(backdropFor(FIXTURE_BATTLE_LOGS.pvp, manifest, { tournament: false })).toBe('arena');
    expect(backdropFor(FIXTURE_BATTLE_LOGS.npc, manifest, {})).toBe('arena');
    // A creature's expedition still wins.
    expect(backdropFor(FIXTURE_BATTLE_LOGS['expedition-2'], manifest, { tournament: true })).toBe('woodland');
  });
});

describe('stage layout', () => {
  it('puts the backdrop floor under the fighters at an integer 3x scale', () => {
    expect(stageLayout(manifest, 360, 300)).toEqual({
      width: 360, height: 300, scale: 3, backdropX: -300, backdropY: -78, feet: [{ x: 126, y: 234 }, { x: 234, y: 234 }],
    });
    for (const [w, h] of VIEWS) {
      const l = stageLayout(manifest, w, h);
      expect(Number.isInteger(l.backdropX) && Number.isInteger(l.backdropY), `${w}x${h}`).toBe(true);
      expect(l.backdropX).toBeLessThanOrEqual(0);
      expect(l.backdropY).toBeLessThanOrEqual(0);
      expect(l.backdropX + manifest.closeups.width * 3).toBeGreaterThanOrEqual(w);
      expect(l.backdropY + manifest.closeups.height * 3).toBeGreaterThanOrEqual(h);
      // Feet sit on the backdrop's floor row, on the same 3px art grid.
      for (const [i, f] of l.feet.entries()) expect([f.x, f.y]).toEqual([l.backdropX + manifest.closeups.fighterX[i] * 3, l.backdropY + manifest.closeups.groundY * 3]);
    }
  });

  it('keeps every combat frame of every gladiator loadout and creature inside the smallest stage', () => {
    const g = manifest.actors.gladiator;
    const combat = ['idle', 'attack', 'thrust', 'shoot', 'hit', 'defend', 'evade', 'defeat', 'victory'] as const;
    let union = { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity };
    const grow = (b: { l: number; r: number; t: number; b: number } | null) => { if (b) union = { l: Math.min(union.l, b.l), r: Math.max(union.r, b.r), t: Math.min(union.t, b.t), b: Math.max(union.b, b.b) }; };
    for (const action of combat) for (const name of manifest.animations[g.animations[action].se].frames) for (const layer of g.layers) grow(frameBounds(g.atlas, name.replace(/^body\//, `${layer.id}/`)));
    for (const c of manifest.actors.creatures) for (const d of Object.values(c.animations)) for (const name of manifest.animations[d!.se].frames) grow(frameBounds(c.atlas, name));
    for (const [w, h] of VIEWS) {
      const l = stageLayout(manifest, w, h);
      const s = l.scale;
      // Left fighter faces se; the right one is mirrored to face sw. Room for a 3px shake on each side.
      expect(l.feet[0].x + union.l * s - 3, `${w}x${h} left`).toBeGreaterThanOrEqual(0);
      expect(l.feet[1].x - union.l * s + 3, `${w}x${h} right`).toBeLessThanOrEqual(w);
      expect(l.feet[0].y + union.t * s - 3, `${w}x${h} top`).toBeGreaterThanOrEqual(0);
      expect(l.feet[0].y + union.b * s + 3, `${w}x${h} bottom`).toBeLessThanOrEqual(h);
    }
  });
});

describe('stage choreography from the log', () => {
  const sampleTimes = (log: BattleLog) => [0, ...new Set(log.events.flatMap(e => [e.elapsedMs - 150, e.elapsedMs, e.elapsedMs + 60, e.elapsedMs + 200, e.elapsedMs + 420])),
    ...[300, 700, 1100, 1500, REPLAY_OUTRO_MS].map(d => log.durationMs + d)].filter(t => t >= 0);

  it.each(logs)('keeps both fighters facing each other and fully inside the frame for every action (%s)', (_name, log) => {
    const plan = planStage(log, manifest);
    for (const [w, h] of [[360, 300], [960, 372]] as const) {
      const layout = stageLayout(manifest, w, h);
      for (const t of sampleTimes(log)) {
        const frame = stageAt(plan, t, layout);
        expect([frame.fighters[0].flip, frame.fighters[1].flip], `t=${t}`).toEqual([false, true]);
        expect(frame.fighters[0].x).toBeLessThan(frame.fighters[1].x);
        for (const i of [0, 1] as const) {
          const r = fighterRect(frame, i, layout);
          expect(r.left >= 0 && r.right <= w && r.top >= 0 && r.bottom <= h, `${w}x${h} t=${t} fighter ${i} ${frame.fighters[i].action} ${JSON.stringify(r)}`).toBe(true);
        }
        for (const label of frame.labels) expect(label.y, `label at t=${t}`).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it.each(logs)('animates attacks, reactions, effects and damage labels exactly as logged (%s)', (_name, log) => {
    const plan = planStage(log, manifest);
    const layout = stageLayout(manifest, 960, 372);
    let reactions = 0;
    for (const e of attacksOf(log)) {
      const a = index(log, e.attackerId);
      const d = index(log, e.defenderId);
      const sameGroupAttack = attacksOf(log).some(o => o.elapsedMs === e.elapsedMs && o.attackerId === e.defenderId);
      // A fighter mid-swing finishes its own strike first; otherwise it reacts as logged, and a fighter
      // struck while landing an equal-time blow reacts right after that swing.
      const busy = attacksOf(log).some(o => o.attackerId === e.defenderId && o.elapsedMs !== e.elapsedMs && Math.abs(o.elapsedMs - e.elapsedMs) < 450);
      const impact = stageAt(plan, e.elapsedMs, layout);
      // The blow lands at the logged time: the attacker is on its impact frame.
      expect(impact.fighters[a].action, `seq ${e.sequence}`).toBe('attack');
      expect(impact.fighters[a].frame, `seq ${e.sequence}`).toBe(2);
      const after = stageAt(plan, e.elapsedMs + 10, layout);
      const reaction = e.evade ? 'evade' : e.defend ? 'defend' : 'hit';
      if (!busy) {
        const seen = sameGroupAttack ? stageAt(plan, e.elapsedMs + 280, layout) : after;
        expect(seen.fighters[d].action, `seq ${e.sequence}`).toBe(reaction);
        reactions += 1;
      }
      const effectId = e.evade ? 'evade' : e.critical ? 'critical' : e.defend ? 'defend' : 'hit';
      const effect = after.effects.find(x => x.sequence === e.sequence && x.effect === effectId);
      expect(effect, `seq ${e.sequence} ${effectId}`).toBeDefined();
      expect(effect!.target).toBe(d);
      const body = fighterRect(after, d, layout);
      expect(effect!.x >= body.left - 6 && effect!.x <= body.right + 6 && effect!.y >= body.top && effect!.y <= body.bottom, `effect on defender, seq ${e.sequence}`).toBe(true);
      const label = after.labels.find(l => l.sequence === e.sequence);
      expect(label?.target).toBe(d);
      expect(label?.text).toBe(!e.hit ? 'MISS' : e.critical ? `-${e.damage} CRIT` : e.defend ? `-${e.damage} GUARD` : `-${e.damage}`);
    }
    expect(reactions).toBeGreaterThan(0);
  });

  it.each(logs)('ends with the loser down and the winner celebrating (%s)', (_name, log) => {
    const plan = planStage(log, manifest);
    const layout = stageLayout(manifest, 960, 372);
    const end = stageAt(plan, log.durationMs + REPLAY_OUTRO_MS, layout);
    const winner = index(log, log.winnerId);
    expect(end.fighters[1 - winner].action).toBe('defeat');
    expect(end.fighters[winner].action).toBe('victory');
    const last = (anim: string) => manifest.animations[anim].frames.length - 1;
    expect(end.fighters[1 - winner].frame).toBe(last(end.fighters[1 - winner].animation));
    expect(end.fighters[winner].frame).toBe(last(end.fighters[winner].animation));
    const stars = end.effects.find(x => x.effect === 'defeat' && x.target === 1 - winner)!;
    expect(stars).toBeDefined();
    // The knocked-out stars circle over the fallen body.
    const down = fighterRect(end, (1 - winner) as 0 | 1, layout);
    const drawnTop = stars.y + frameBounds('effects', stars.frameName)!.t * layout.scale;
    expect(stars.x >= down.left && stars.x <= down.right && drawnTop <= down.top + 6, JSON.stringify({ stars, drawnTop, down })).toBe(true);
    // Before the result, nobody is defeated.
    const before = stageAt(plan, log.durationMs - 1, stageLayout(manifest, 960, 372));
    expect(before.fighters.map(f => f.action)).not.toContain('defeat');
  });

  it('shakes and flashes on critical hits only without reduced motion, and keeps labels still with it', () => {
    const log = FIXTURE_BATTLE_LOGS.pvp;
    const crit = attacksOf(log).find(e => e.critical)!;
    const plan = planStage(log, manifest);
    const layout = stageLayout(manifest, 960, 372);
    const moving = stageAt(plan, crit.elapsedMs + 30, layout);
    expect(Math.abs(moving.shake.x) + Math.abs(moving.shake.y)).toBeGreaterThan(0);
    expect(moving.flash).toBeGreaterThan(0);
    const still = stageAt(plan, crit.elapsedMs + 30, layout, { reducedMotion: true });
    expect(still.shake).toEqual({ x: 0, y: 0 });
    expect(still.flash).toBe(0);
    const early = stageAt(plan, crit.elapsedMs + 20, layout, { reducedMotion: true }).labels.find(l => l.sequence === crit.sequence)!;
    const late = stageAt(plan, crit.elapsedMs + 500, layout, { reducedMotion: true }).labels.find(l => l.sequence === crit.sequence)!;
    expect(late.y).toBe(early.y);
    expect(late.text).toBe(`-${crit.damage} CRIT`);
    // Without reduced motion the label rises.
    expect(stageAt(plan, crit.elapsedMs + 500, layout).labels.find(l => l.sequence === crit.sequence)!.y).toBeLessThan(early.y);
    const plain = attacksOf(log).find(e => e.hit && !e.critical)!;
    const calm = stageAt(plan, plain.elapsedMs + 30, layout);
    if (!attacksOf(log).some(e => e.critical && Math.abs(e.elapsedMs - plain.elapsedMs) < 300)) expect([calm.shake, calm.flash]).toEqual([{ x: 0, y: 0 }, 0]);
  });

  it('is a pure function of the replay position', () => {
    const log = FIXTURE_BATTLE_LOGS.npc;
    const plan = planStage(log, manifest);
    const layout = stageLayout(manifest, 360, 300);
    const forward = [1200, 5000, 9100].map(t => stageAt(plan, t, layout));
    const backward = [9100, 5000, 1200].map(t => stageAt(plan, t, layout)).reverse();
    expect(forward).toEqual(backward);
    expect(stageAt(planStage(log, manifest), 5000, layout)).toEqual(forward[1]);
  });
});

it('keeps every non-heal label where it was before potions: two overlapping blows on one fighter share one height (health potion review)', () => {
  const manifest = loadAssetManifest(), layout = stageLayout(manifest, 360, 300), s = layout.scale;
  const base = planStage(Object.values(FIXTURE_BATTLE_LOGS)[0], manifest);
  const first = base.labels.find(label => label.kind === 'damage')!;
  // A 250 ms weapon can land two blows on one fighter inside one label's 800 ms: the older one must not be lifted.
  const plan = { ...base, labels: [first, { ...first, sequence: first.sequence + 1, start: first.start + 100 }] };
  for (const reduced of [false, true]) {
    const at = first.start + 300, labels = stageAt(plan, at, layout, { reducedMotion: reduced }).labels.filter(label => label.target === first.target);
    for (const label of labels) {
      const start = plan.labels.find(entry => entry.sequence === label.sequence)!.start, p = (at - start) / 800;
      expect(label.y).toBe(Math.round(layout.feet[first.target].y - LABEL_BASE * s - (reduced ? 0 : 12 * s * p)));
    }
  }
});

it('lifts a heal label above the blow that triggered it (health potion)', () => {
  const manifest = loadAssetManifest(), layout = stageLayout(manifest, 360, 300);
  const plan = planStage(POTION_REPLAY, manifest);
  const heal = plan.labels.find(label => label.kind === 'heal')!;
  const blow = { ...heal, sequence: heal.sequence - 1, kind: 'damage' as const, text: '12' };
  const both = stageAt({ ...plan, labels: [...plan.labels.filter(label => label !== heal), blow, heal].sort((a, b) => a.start - b.start || a.sequence - b.sequence) }, heal.start, layout).labels;
  const drink = both.find(label => label.kind === 'heal')!, hit = both.find(label => label.sequence === blow.sequence)!;
  expect(drink.y).toBe(hit.y - 28);
});

describe('2.0.4 dyes and eyes in replays (Task 8)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('the replay stage draws a fighter with dyes until its end', () => {
    vi.useFakeTimers();
    const log = FIXTURE_BATTLE_LOGS.pvp;
    const first = log.participants[0].gladiatorId!;
    const end = 1_800_000_000_000;
    const extras: WornExtras = { weaponSkin: null, armorDye: { color: 'gold', endsAtMs: end }, weaponDye: { color: 'black', endsAtMs: end + 1000 }, showWeapon: false, showShield: false };
    const looks = new Map([[first, { appearance: null, skin: null, extras }]]);
    const dyeOf = (plan: ReturnType<typeof planStage>) => Object.fromEntries(plan.looks[0].layers.filter(l => l.dye).map(l => [l.id, l.dye]));
    vi.setSystemTime(end - 1);
    const before = planStage(log, manifest, looks);
    // Sword, round shield, helmet and light armor: the armor dye on the helmet, crest, armor, accent and shield; the weapon dye on the sword.
    expect(dyeOf(before)).toEqual({ 'head-helmet': 'gold', 'head-helmet-crest': 'gold', 'armor-light': 'gold', accent: 'gold', 'offhand-shield': 'gold', 'weapon-sword': 'black' });
    // A dyed layer takes no tint; the next end is when the stage re-plans.
    expect(before.looks[0].layers.filter(l => l.dye).every(l => l.tint === null)).toBe(true);
    // Final review F2: a dyed layer also carries the tint it takes undyed, for when the game is past its cap of dyed textures.
    const undyed = planStage(log, manifest).looks[0].layers;
    for (const layer of before.looks[0].layers.filter(l => l.dye)) expect(layer.plainTint, layer.id).toBe(undyed.find(l => l.id === layer.id)!.tint);
    expect(before.looks[0].layers.find(l => l.id === 'accent')!.plainTint).not.toBeNull();
    expect(before.looks[0].layers.filter(l => !l.dye).every(l => !('plainTint' in l))).toBe(true);
    expect(before.dyeEndsAtMs).toBe(end);
    // The other fighter (no extras) is drawn as before.
    expect(before.looks[1]).toEqual(planStage(log, manifest).looks[1]);
    vi.setSystemTime(end);
    const after = planStage(log, manifest, looks);
    expect(dyeOf(after)).toEqual({ 'weapon-sword': 'black' });
    expect(after.looks[0].layers.find(l => l.id === 'accent')!.tint).toBe(planStage(log, manifest).looks[0].layers.find(l => l.id === 'accent')!.tint);
    expect(after.dyeEndsAtMs).toBe(end + 1000);
    vi.setSystemTime(end + 1000);
    const ended = planStage(log, manifest, looks);
    expect(dyeOf(ended)).toEqual({});
    expect(ended.dyeEndsAtMs).toBeNull();
    // Only the look changes: the same windows, effects and labels at every moment.
    expect({ ...ended, looks: null, dyeEndsAtMs: null }).toEqual({ ...before, looks: null, dyeEndsAtMs: null });
  });

  it('stages the eyes over a full-body skin by atlas layer, one side per frame, with the same timing', () => {
    const log = FIXTURE_BATTLE_LOGS.pvp;
    const first = log.participants[0].gladiatorId!;
    const extras: WornExtras = { weaponSkin: null, showWeapon: true, showShield: true };
    const plan = planStage(log, manifest, new Map([[first, { appearance: null, skin: 'ashroad-ronin', extras }]]), 0);
    const ids = plan.looks[0].layers.map(l => l.id);
    expect(ids.some(id => id.startsWith('front:'))).toBe(true);
    const layout = stageLayout(manifest, 960, 372);
    for (const ms of [0, 1_500, 4_000, log.durationMs + 2_000]) {
      const frame = stageAt(plan, ms, layout);
      const fighter = frame.fighters[0];
      const suffix = manifest.animations[fighter.animation].frames[fighter.frame].slice('body/'.length);
      const shown = eyeShownLayers(ids, suffix);
      expect(fighter.visible, `${ms}`).toEqual(ids.map(id => shown.has(id)));
      expect(fighter.frames.every(name => !name.includes(':')), `${ms}`).toBe(true);
      fighter.frames.forEach((name, k) => expect(manifest.atlases[plan.looks[0].layers[k].atlas].frames[name], name).toBeDefined());
    }
    // Cosmetics never change the timing.
    expect(plan.windows).toEqual(planStage(log, manifest).windows);
  });
});
