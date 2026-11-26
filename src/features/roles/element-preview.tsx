import type { ActivityChoice, DungeonSiteId } from '@contracts/commands';
import type { RevealedCombatant } from '@contracts/events';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { dungeonElementProfile, expeditionElementProfile, type ElementProfile } from '@domain/pve-profile';
import { AtlasIcon } from '../shops/ShopArt';
import { elementLines } from './role-text';
import styles from './RoleDetails.module.css';

type ExpeditionId = Extract<ActivityChoice, { kind: 'expedition' }>['expeditionId'];
type Enemy = { name: string; elements?: ElementProfile };

function ElementList({ profile }: { profile: ElementProfile }) {
  return <ul className={styles.tags}>
    {elementLines(profile).map(({ element, label }) => <li key={label}>
      <AtlasIcon frame={`pve-element-${element}`} size={16} /> {label}
    </li>)}
  </ul>;
}

export function GearElements({ profile }: { profile?: ElementProfile }) {
  if (!profile || !elementLines(profile).length) return null;
  return <section aria-label="Elements" className={styles.elements}>
    <h4>Elements</h4><p>PvE only</p><ElementList profile={profile} />
  </section>;
}

function EnemyElements({ enemies }: { enemies: Enemy[] }) {
  const known = enemies.flatMap(enemy => enemy.elements && elementLines(enemy.elements).length
    ? [{ name: enemy.name, profile: enemy.elements }] : []);
  const unique = new Map(known.map(enemy => [enemy.name, enemy]));
  if (!unique.size) return null;
  return <details className={styles.elements}>
    <summary>Enemy elements</summary>
    {[...unique.values()].map(enemy => <div key={enemy.name}>
      <p>{enemy.name}</p><ElementList profile={enemy.profile} />
    </div>)}
  </details>;
}

export function ExpeditionElementPreview({ expeditionId }: { expeditionId: ExpeditionId }) {
  const name = expeditionId === 'mountain' ? 'Frost troll' : 'Raider archer';
  return <EnemyElements enemies={[{ name, elements: expeditionElementProfile(expeditionId, 2) }]} />;
}

export function DungeonElementPreview({ dungeonId }: { dungeonId: DungeonSiteId }) {
  const { major, rooms } = CATALOG_V2.dungeons[dungeonId];
  const enemies = [{ name: major.name, elements: dungeonElementProfile(dungeonId, 4, 1) },
    ...rooms.flatMap((room, fight) => room.map((enemy, position) => ({
      name: enemy.name, elements: dungeonElementProfile(dungeonId, fight + 1, position + 1),
    })))];
  return <EnemyElements enemies={enemies} />;
}

export function RevealedEnemyElements({ participants }: { participants: readonly RevealedCombatant[] }) {
  return <EnemyElements enemies={participants.map(({ name, elements }) => ({ name, elements }))} />;
}
