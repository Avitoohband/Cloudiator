'use client';

import type { RaidResultSummary } from '@contracts/raids';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { boundOverflowLines } from '../messages/notifications';
import { raidName } from './raid-state';
import styles from './raids.module.css';

export function RaidRewards({ results, now, onWatch }: { results: readonly RaidResultSummary[]; now: number; onWatch(activityId: string): void }) {
  return <>{results.map(row => {
    const raid = row.content === 'ironwake-redoubt', won = row.result === 'victory' || row.chestStatus === 'missed-boss';
    const { money, xp, loot, boundOverflow } = row.rewards;
    const earnedChest = row.chestStatus === 'opened' || money > 0 || loot.length > 0;
    const helped = won && row.chestStatus === 'already-opened';
    return <section key={row.activityId} className={styles.rewards}>
      <h3>{raidName(row.content)}</h3>
      <strong>{raid ? won ? 'Raid cleared' : 'Raid ended' : won ? 'Boss defeated' : 'Party defeated'}</strong>
      <p>{earnedChest ? raid ? 'Raid chest opened.' : 'Weekly chest opened.' : helped ? 'Helped the party' : 'No chest earned'}</p>
      <p>{earnedChest ? raid ? 'Anyone who fought in the raid can earn the chest on a full clear.' : 'Join the boss fight and win to earn a chest.'
        : helped ? 'You already opened your chest this week.' : raid ? 'The chest opens on a full clear.'
          : row.chestStatus === 'missed-boss' ? 'Join the boss fight and win to earn a chest.' : 'Defeat Veyr to open a chest.'}</p>
      {earnedChest && <ul><li>{xp > 0 ? `+${xp} XP` : 'Max level'}</li>{money > 0 && <li>+{money} gold</li>}
        {loot.map((item, index) => <li key={`${item.catalogId}:${index}`}>{item.catalogId === 'salvage' ? `+${item.quantity} Salvage`
          : `${CATALOG_V2.items[item.catalogId]?.name ?? item.catalogId} · Account-bound · View in Inventory.`}</li>)}
        {boundOverflowLines(boundOverflow).map((line, index) => <li key={`overflow:${index}`}>{line}</li>)}</ul>}
      {(row.replayExpiresAtMs === undefined || now < row.replayExpiresAtMs) && <button type="button" onClick={() => onWatch(row.activityId)}>Replay</button>}
    </section>;
  })}</>;
}
