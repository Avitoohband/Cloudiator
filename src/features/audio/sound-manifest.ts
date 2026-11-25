export type SoundScene = 'camp' | 'arena' | 'dungeon' | 'expedition';
export type MusicId = 'camp-music' | 'arena-music' | 'dungeon-music';
export type EffectId = 'hit' | 'crit' | 'potion' | 'ui-click' | 'reward' | 'level-up';
export type SoundId = MusicId | EffectId;

type SoundEntry = { file: string | null; loop: boolean; use: string };
export type SoundManifest = Record<SoundId, SoundEntry>;

/** A null file is silent. Add self-hosted, versioned paths after the sources are approved. */
export const SOUND_MANIFEST: SoundManifest = {
  'camp-music': { file: null, loop: true, use: 'Camp, including open menus' },
  'arena-music': { file: null, loop: true, use: 'Arena, tournament, practice and friend-spar battles' },
  'dungeon-music': { file: null, loop: true, use: 'Dungeon runs and room or boss replays' },
  hit: { file: null, loop: false, use: 'Recorded ordinary hit during forward playback' },
  crit: { file: null, loop: false, use: 'Recorded critical hit in place of the ordinary hit' },
  potion: { file: null, loop: false, use: 'Revealed health potion or confirmed stamina potion' },
  'ui-click': { file: null, loop: false, use: 'Deliberate activation of a selected game control' },
  reward: { file: null, loop: false, use: 'Confirmed daily claim or first view of a newly earned activity reward' },
  'level-up': { file: null, loop: false, use: 'First presentation of an authoritative owner level increase' },
};

export const SCENE_MUSIC: Record<SoundScene, MusicId | null> = {
  camp: 'camp-music',
  arena: 'arena-music',
  dungeon: 'dungeon-music',
  expedition: null,
};
