// 2.0.4 part 3 (spec Decision 10, "Runtime"): a card's picture and a foe's portrait, as CSS sprite crops of the card sheet at
// whole-number scales with `image-rendering: pixelated`. A tile draws the 216 × 106 picture at scale 1, centred and cropped to the
// tile's width; the big card at the largest whole scale its box fits (1 or 2, by a container query); a portrait 64 × 64 at scale 1.
// Without the sheet or the key's frame, the plain backdrop colour shows (`data-missing`). A locked picture is greyed and dimmed.
// Decorative: the card's words name the place and its foes.
import type { CSSProperties } from 'react';
import type { CardFoe } from './activity-cards';
import { cardSheet, type CardSheet, type SheetFrame } from './card-sheet';
import styles from './ActivityPicker.module.css';

/** The sprite's sheet and frame, for the style sheet to scale (`--scale`). */
function sprite(sheet: CardSheet, frame: SheetFrame): CSSProperties {
  return {
    backgroundImage: `url("${sheet.url}")`,
    '--sheet-w': `${sheet.width}px`, '--sheet-h': `${sheet.height}px`, '--frame-x': `${frame.x}px`, '--frame-y': `${frame.y}px`,
  } as CSSProperties;
}

export function ActivityPicture({ pictureKey, locked, size }: { pictureKey: string; locked: boolean; size: 'tile' | 'big' }) {
  const sheet = cardSheet();
  const frame = sheet && Object.hasOwn(sheet.cards, pictureKey) ? sheet.cards[pictureKey] : null;
  return <span aria-hidden="true" className={`${styles.picture} ${size === 'big' ? styles.pictureBig : styles.pictureTile}`}
    data-card-picture={pictureKey} data-missing={frame ? undefined : ''} data-locked={locked ? '' : undefined}>
    {sheet && frame && <span className={styles.pictureSprite} style={sprite(sheet, frame)} />}
  </span>;
}

export function FoePortrait({ foe }: { foe: CardFoe }) {
  const sheet = cardSheet();
  const frame = sheet && Object.hasOwn(sheet.foes, foe.key) ? sheet.foes[foe.key] : null;
  return <span aria-hidden="true" className={styles.portrait} data-foe-portrait={foe.key} data-missing={frame ? undefined : ''}
    style={sheet && frame ? sprite(sheet, frame) : undefined} />;
}
