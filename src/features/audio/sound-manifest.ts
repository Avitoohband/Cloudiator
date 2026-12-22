export type SoundScene = 'camp' | 'arena' | 'dungeon' | 'expedition';
export type MusicId = 'camp-music' | 'arena-music' | 'dungeon-music';
export type EffectId = 'hit' | 'crit' | 'potion' | 'ui-click' | 'reward' | 'level-up' | 'friend-request'
  | 'wear-metal' | 'wear-wood' | 'wear-plate' | 'take-off' | 'sell' | 'salvage' | 'discard';
export type SoundId = MusicId | EffectId;

type SoundEntry = { file: string | null; loop: boolean; use: string };
export type SoundManifest = Record<SoundId, SoundEntry>;

/** A null file is silent. Shipped paths match the audio entries in the generated asset manifest. */
export const SOUND_MANIFEST: SoundManifest = {
  'camp-music': { file: '/assets/audio/camp-music.abe924a2f5.mp3', loop: true, use: 'Camp, including open menus' },
  'arena-music': { file: '/assets/audio/arena-music.92a53cc29a.mp3', loop: true, use: 'Arena, tournament, practice and friend-spar battles' },
  'dungeon-music': { file: '/assets/audio/dungeon-music.d73243348e.mp3', loop: true, use: 'Dungeon runs and room or boss replays' },
  hit: { file: '/assets/audio/hit.773e223df8.mp3', loop: false, use: 'Recorded ordinary hit during forward playback' },
  crit: { file: '/assets/audio/crit.58789700c6.mp3', loop: false, use: 'Recorded critical hit in place of the ordinary hit' },
  potion: { file: '/assets/audio/potion.f896b4f3a1.mp3', loop: false, use: 'Revealed health potion or confirmed stamina potion' },
  'ui-click': { file: '/assets/audio/ui-click.d585c0c3fb.mp3', loop: false, use: 'Deliberate activation of a selected game control' },
  reward: { file: '/assets/audio/reward.dbd9bf78ef.mp3', loop: false, use: 'Confirmed daily claim or first view of a newly earned activity reward' },
  'level-up': { file: '/assets/audio/level-up.ae94570d8f.mp3', loop: false, use: 'First presentation of an authoritative owner level increase' },
  // Patch 2.0.2: the reward chime's file until 2.1's sound work picks a ping of its own.
  'friend-request': { file: '/assets/audio/reward.dbd9bf78ef.mp3', loop: false, use: 'A new incoming friend request (the reward chime until 2.1)' },
  // 2.0.6 Task 18: the item card's sounds, one per button word (`wear-sound.ts` picks the Wear sound from the piece).
  'wear-metal': { file: '/assets/audio/wear-metal.358e0c3b89.mp3', loop: false, use: 'A sword is worn from the next slot (Wear)' },
  'wear-wood': { file: '/assets/audio/wear-wood.e20a7f3783.mp3', loop: false, use: 'An axe, spear or bow is worn from the next slot (Wear)' },
  'wear-plate': { file: '/assets/audio/wear-plate.6b75bb74f0.mp3', loop: false, use: 'A shield, helmet, body armor or shoes are worn from the next slot (Wear)' },
  'take-off': { file: '/assets/audio/take-off.49cfbc812f.mp3', loop: false, use: 'Undo, Remove or Cancel changes on gear is accepted' },
  sell: { file: '/assets/audio/sell.2a4f2a746f.mp3', loop: false, use: 'A sale is accepted (the first piece of a run)' },
  salvage: { file: '/assets/audio/salvage.fd96a96883.mp3', loop: false, use: 'A salvage is accepted (the first piece of a run)' },
  discard: { file: '/assets/audio/discard.4ee97339e6.mp3', loop: false, use: 'A discard is accepted' },
};

export const SCENE_MUSIC: Record<SoundScene, MusicId | null> = {
  camp: 'camp-music',
  arena: 'arena-music',
  dungeon: 'dungeon-music',
  expedition: null,
};
