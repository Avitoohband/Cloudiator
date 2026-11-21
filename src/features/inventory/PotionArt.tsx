import type { PotionId } from '@domain/potions';
import { POTION_ART } from '../../game/potion-art';

/** Approved batch-2 placeholder bottles, drawn on the mockup's 16 × 16 grid. */
export function PotionArt({ potion, size }: { potion: PotionId; size: number }) {
  const { rows, colors } = POTION_ART[potion];
  return <svg aria-hidden="true" data-art="placeholder" data-item-icon={potion} width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges"
    style={{ display: 'inline-block', flex: 'none', verticalAlign: 'middle', imageRendering: 'pixelated' }}>
    {rows.flatMap((row, y) => [...row].flatMap((color, x) => color === '.' ? [] : [<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={colors[color as keyof typeof colors]} />]))}
  </svg>;
}
