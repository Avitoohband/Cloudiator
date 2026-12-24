export type SoundScene = 'camp' | 'arena' | 'dungeon' | 'expedition';
export type MusicId = 'camp-music' | 'arena-music' | 'dungeon-music';
export type EffectId = 'hit' | 'crit' | 'potion' | 'ui-click' | 'reward' | 'level-up' | 'friend-request'
  | 'wear-metal' | 'wear-wood' | 'wear-plate' | 'take-off' | 'sell' | 'salvage' | 'discard'
  | 'ui-tab' | 'ui-switch-on' | 'ui-switch-off' | 'ui-open' | 'ui-close' | 'ui-confirm' | 'ui-cancel' | 'ui-step-up' | 'ui-step-down' | 'ui-refused';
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
  'ui-click': { file: '/assets/audio/ui-click.d585c0c3fb.mp3', loop: false, use: 'A button or link is pressed' },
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
  // 2.0.8 Task 14: a sound for each kind of menu control (`ui-sound.ts` picks it from the control pressed).
  'ui-tab': { file: '/assets/audio/ui-tab.b3f56c3056.mp3', loop: false, use: 'A tab is pressed' },
  'ui-switch-on': { file: '/assets/audio/ui-switch-on.c85606073f.mp3', loop: false, use: 'A switch or checkbox is turned on' },
  'ui-switch-off': { file: '/assets/audio/ui-switch-off.faede8c3bb.mp3', loop: false, use: 'A switch or checkbox is turned off' },
  'ui-open': { file: '/assets/audio/ui-open.e545b8530d.mp3', loop: false, use: 'A menu or panel is opened' },
  'ui-close': { file: '/assets/audio/ui-close.287bde2a05.mp3', loop: false, use: 'A menu, panel or notice is closed' },
  'ui-confirm': { file: '/assets/audio/ui-confirm.75a56f5530.mp3', loop: false, use: 'A choice is confirmed or a form is sent' },
  'ui-cancel': { file: '/assets/audio/ui-cancel.2b9f953529.mp3', loop: false, use: 'Cancel or Back' },
  'ui-step-up': { file: '/assets/audio/ui-step-up.c04db92e07.mp3', loop: false, use: 'A number stepper goes up' },
  'ui-step-down': { file: '/assets/audio/ui-step-down.e3275dfb0b.mp3', loop: false, use: 'A number stepper goes down' },
  'ui-refused': { file: '/assets/audio/ui-refused.7b6d0e4ef3.mp3', loop: false, use: 'A control that cannot act is pressed' },
};

export const SCENE_MUSIC: Record<SoundScene, MusicId | null> = {
  camp: 'camp-music',
  arena: 'arena-music',
  dungeon: 'dungeon-music',
  expedition: null,
};
