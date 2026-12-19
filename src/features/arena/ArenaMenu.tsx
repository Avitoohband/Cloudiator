'use client';

// The "Arena" menu: the bouts in the camp's sparring rings now (the keyboard and touch equivalent of clicking a fighting
// pair, from the bridge's `arena-fights` event), the Arena card, and the league standings with their seasons (Task 21.4:
// no separate seasons menu; the picker, season card and archives live inside the standings). The card section stays
// mounted while the menu is closed, so a click on an Arena entrant in the camp (`open-arena`) opens its card as before;
// the standings mount, and read, only while the menu is open. 2.0.4 part 3 (design Decision 3, panel 4; the menus mockup's Arena standings):
// the Arena section sits beside the standings' rows at 36% of the menu's width (`rankLayout`), and above them when the menu is 680 px wide
// or less; "In the rings now" stays above both.
import type { OwnerState, StandingRow, WorldSnapshot } from '@contracts/reads';
import type { GameGateway } from '../../lib/api/gateway';
import type { ArenaFightSummary, SceneBridge } from '../../game/bridge';
import type { DisplayClock } from '../../game/display-clock';
import { arenaFightButton } from '../../game/arena-layout';
import { ArenaPanel, type ArenaSample } from './ArenaPanel';
import { StandingsPanel } from './StandingsPanel';
import type { BoutsStore } from '../bouts/bouts-store';
import type { MyBout } from '../../lib/api/reads';
import type { Rules } from '@domain/types';
import styles from './ArenaPanel.module.css';

export function ArenaMenu({ open, bridge, reads, owner, world, clock, fixture, samples, fights, sceneUnavailable, revision, onProfile, bouts, onWatchBout, onAllBouts, rules }: {
  open: boolean;
  /** The active rules: the standings' leagues and their explanation (2.0: six leagues under v3). */
  rules?: Rules;
  bouts?: BoutsStore | null;
  onWatchBout?(bout: MyBout, round?: number): void;
  onAllBouts?(): void;
  bridge: SceneBridge;
  reads: GameGateway | null;
  owner: OwnerState | null;
  world: WorldSnapshot | null;
  clock: DisplayClock;
  fixture: boolean;
  samples: readonly ArenaSample[];
  /** The scene's last `arena-fights` event: the revealed bouts in the rings now. */
  fights: readonly ArenaFightSummary[];
  sceneUnavailable: boolean;
  revision: string | null;
  /** Opens a standings row's profile card (Task 13.7). */
  /** A standings row's profile card, with the season the standings show (null for the current one). */
  onProfile(row: StandingRow, season: string | null): void;
}) {
  return <div className={styles.arenaMenu}>
    {open && !sceneUnavailable && fights.length > 0 && (
      <div className={styles.rings}>
        <p className="eyebrow">IN THE RINGS NOW</p>
        <div className={styles.fights} role="group" aria-label="Arena bouts in the rings">
          {fights.map(fight => {
            const { label, entrant } = arenaFightButton(fight);
            return (
              <button key={fight.battleId} type="button" onClick={() => {
                if (entrant.gladiatorId) bridge.emit('find-character', { gladiatorId: entrant.gladiatorId });
                bridge.emit('open-arena', { activityId: entrant.activityId, gladiatorId: entrant.gladiatorId });
              }}>{label}</button>
            );
          })}
        </div>
      </div>
    )}
    <div className={styles.rankLayout} data-rank-layout="">
      {/* Live mode reads Arena timelines and opponent profiles through the live gateway (Tasks 10/16); without an owner
          it is a spectator's: cards opened from the camp, with public stages and results only. */}
      <ArenaPanel bridge={bridge} reads={reads} owner={owner} world={world} clock={clock} fixture={fixture} presented={open} samples={samples} bouts={open ? bouts : null} onWatchBout={onWatchBout} onAllBouts={onAllBouts} />
      {/* Live mode reads the paginated league standings through the live gateway (Task 16); the same reads serve the seasons
          for the season picker and card, finished seasons' archives, and the owner's own season row (Task 21.4). */}
      {open && <StandingsPanel key={owner?.gladiatorId ?? 'none'} reads={reads} owner={owner} clock={clock} revision={revision} onProfile={onProfile} rules={rules} />}
    </div>
  </div>;
}
