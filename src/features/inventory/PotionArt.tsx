import type { PotionId } from '@domain/potions';

const bottle = (inner: string[]) => ['................', '......kkkk......', '......kcck......', '......kcck......', '.....kkkkkk.....', '......knnk......', '.....kknnkk.....', '....kllllllk....', ...inner, '...kddllllddk...', '....kddddddk....', '.....kkkkkk.....'];
const art = {
  'stamina-potion': { rows: bottle(['...klglllwllk...', '...klgllwwllk...', '...kllwwwwllk...', '...klllwwlllk...', '...kdllwllldk...']), colors: { k: '#24161a', c: '#a0703c', n: '#b9c7d6', l: '#f2b23b', d: '#c46a1e', w: '#fff7d6', g: '#ffe3a0' } },
  'health-potion': { rows: bottle(['...klgllllllk...', '...klgllwlllk...', '...klllwwwllk...', '...kllllwlllk...', '...kdlllllldk...']), colors: { k: '#24161a', c: '#a0703c', n: '#b9c7d6', l: '#d8433a', d: '#8f2c27', w: '#fff1ee', g: '#f08a80' } },
};

/** Approved batch-2 placeholder bottles, drawn on the mockup's 16 × 16 grid. */
export function PotionArt({ potion, size }: { potion: PotionId; size: number }) {
  const { rows, colors } = art[potion];
  return <svg aria-hidden="true" data-art="placeholder" data-item-icon={potion} width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges"
    style={{ display: 'inline-block', flex: 'none', verticalAlign: 'middle', imageRendering: 'pixelated' }}>
    {rows.flatMap((row, y) => [...row].flatMap((color, x) => color === '.' ? [] : [<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={colors[color as keyof typeof colors]} />]))}
  </svg>;
}
