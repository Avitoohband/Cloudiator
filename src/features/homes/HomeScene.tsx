'use client';

import type { HomePlacement, HomeTier } from '@contracts/homes';
import type { PublicActor } from '@contracts/reads';
import { homeSpotCount } from '@domain/homes';
import { HOME_ART_HEIGHT, HOME_ART_WIDTH, HomeRoomArt, homeArtSpots } from './HomeRoomArt';
import { HOME_ROOM_NAMES, HOME_TROPHY_TEXT } from './home-text';
import styles from './homes.module.css';

export function HomeScene({ tier, placements, gold, preview, sleeper, visitor, spot, onSpot, onTrophy }: {
  tier: HomeTier;
  placements: HomePlacement[];
  gold?: number;
  preview?: boolean;
  sleeper?: PublicActor;
  visitor?: PublicActor;
  spot?: number;
  onSpot?(spot: number): void;
  onTrophy?(spot: number): void;
}) {
  return <div className={styles.scene}>
    <div className={styles.art}>
      <HomeRoomArt tier={tier} placements={placements} sleeper={sleeper} visitor={visitor} />
      {preview && <span className={styles.badge}>Room preview</span>}
      {!onSpot && onTrophy && homeArtSpots(tier).map(({ spot: id, x, y }) => {
        const placement = placements.find(entry => entry.spot === id);
        if (!placement) return null;
        return <button className={styles.trophyHit} key={id} type="button" onClick={() => onTrophy(id)}
          aria-label={'View ' + HOME_TROPHY_TEXT[placement.trophyId].name}
          style={{ left: x / HOME_ART_WIDTH * 100 + '%', top: y / HOME_ART_HEIGHT * 100 + '%' }} />;
      })}
      {onSpot && homeArtSpots(tier).map(({ spot: id, x, y }) => {
        const placement = placements.find(entry => entry.spot === id);
        if (gold === undefined && !placement) return null;
        const label = placement ? HOME_TROPHY_TEXT[placement.trophyId].name : 'Empty';
        return <button className={styles.pin} key={id} type="button" onClick={() => onSpot(id)} aria-label={'Spot ' + id + ' · ' + label}
          aria-pressed={id === spot} style={{ left: x / HOME_ART_WIDTH * 100 + '%', top: y / HOME_ART_HEIGHT * 100 + '%' }}>{id}</button>;
      })}
    </div>
    <div className={styles.stats}>
      {tier > 0 && <span>{HOME_ROOM_NAMES[tier]} · {placements.length} of {homeSpotCount(tier)} trophy spots</span>}
      {gold !== undefined && <span className={styles.wallet}>{gold} gold</span>}
    </div>
  </div>;
}
