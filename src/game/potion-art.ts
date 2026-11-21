import type { PotionId } from '@domain/potions';

const bottle = (inner: string[]) => ['................', '......kkkk......', '......kcck......', '......kcck......', '.....kkkkkk.....', '......knnk......', '.....kknnkk.....', '....kllllllk....', ...inner, '...kddllllddk...', '....kddddddk....', '.....kkkkkk.....'];

/** The approved placeholder bottles, shared by SVG cards/chips and the replay scene's local texture. */
export const POTION_ART: Record<PotionId, { rows: string[]; colors: Record<string, string> }> = {
  'stamina-potion': { rows: bottle(['...klglllwllk...', '...klgllwwllk...', '...kllwwwwllk...', '...klllwwlllk...', '...kdllwllldk...']), colors: { k: '#24161a', c: '#a0703c', n: '#b9c7d6', l: '#f2b23b', d: '#c46a1e', w: '#fff7d6', g: '#ffe3a0' } },
  'health-potion': { rows: bottle(['...klgllllllk...', '...klgllwlllk...', '...klllwwwllk...', '...kllllwlllk...', '...kdlllllldk...']), colors: { k: '#24161a', c: '#a0703c', n: '#b9c7d6', l: '#d8433a', d: '#8f2c27', w: '#fff1ee', g: '#f08a80' } },
};
