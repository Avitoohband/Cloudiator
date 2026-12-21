'use client';

// 2.0.4 part 3 (spec Decision 6): the big card. The picture with its Current or Booked badge and the foes in order (boss last,
// marked "Boss"); the kicker, the name, the facts and the line on what happens there; the reward box; the modes applied with the
// choice (Depth, Normal or Hard, Party challenge, the Aerie's Standard or Party challenge); Preparation; and the action bar in the
// menu's footer slot. Presentational: the picker owns the state and passes the card on screen, its modes and its action view.
import { useId, type ReactNode } from 'react';
import type { DeepDepth, DungeonSiteId } from '@contracts/commands';
import { catalogItem } from '@domain/catalog';
import { CATALOG_V2, DEEP_DEPTHS, isNewDungeonId } from '@domain/catalog-v2';
import type { Rules } from '@domain/types';
import { ItemIcon } from '../../inventory/ItemPresentation';
import { PanelFooter } from '../../paging/PanelFooter';
import { Details } from '../../shell/Disclosure';
import { AtlasIcon } from '../../shops/ShopArt';
import { HARD_CHALLENGE_HINT, HARD_DEPTH_LOCK, HARD_DUNGEON_LOCK, HardDifficulty, HardDungeonDetails } from '../HardDifficulty';
import { trainingRoom } from '../training-cap';
import { cardFoes, cardRewards, cardTeam, pictureKey, type ActivityCard, type CardFoe, type CardKey, type CardMode, type CardRewards } from './activity-cards';
import type { ApplyKind, CardActionView, ExtraKind } from './card-action';
import type { Offer } from './card-offers';
import { preparationText, type PreparationInput } from './card-text';
import { ActivityPicture, FoePortrait } from './ActivityPicture';
import styles from './ActivityPicker.module.css';

/** The hard mode read as the picker gets it: the unlocked dungeons and depths and the weekly bonus, `'failed'`, or null before it answers. */
export type PickerHardMode = { unlocked: readonly DungeonSiteId[]; depths: readonly DeepDepth[]; bonusUsed: boolean } | 'failed' | null;

export type BigCardProps = {
  offer: Offer; mode: CardMode; level: number; rules: Rules; earnedAttributePoints: number; restMaximum: number | null;
  badge: string | null; nextAfternoon: boolean; hardMode: PickerHardMode;
  /** The phase's current choice's modes when this card is the current choice (a saved Hard stays selectable). */
  currentMode: CardMode | null;
  compact: boolean; view: CardActionView; preparationTimes: Pick<PreparationInput, 'time' | 'end'>;
  preparation(card: ActivityCard, mode: CardMode): ReactNode;
  onMode(change: Partial<CardMode>): void;
  onPress(kind: ApplyKind | ExtraKind, button: HTMLElement): void;
};

const DEPTHS = Object.keys(DEEP_DEPTHS).map(Number) as DeepDepth[];
const isDungeonKey = (key: CardKey): key is DungeonSiteId => Object.hasOwn(CATALOG_V2.dungeons, key);
const count = (value: number) => value.toLocaleString('en-US');
const percent = (chance: number) => `${Math.round(chance * 1000) / 10}%`;
const OUTCOME_ICON = { training: 'training', rest: 'stamina', arena: 'renown' } as const;
// SchedulePanel's Party challenge words, beside the same checkbox there.
const CHALLENGE_FALLBACK = 'Needs 2 players. Falls back to the standard run.';
const CHALLENGE_PAY = 'Less recovery between rooms. Better boss loot.';

function kicker(card: ActivityCard, nextAfternoon: boolean): string {
  if (card.key === 'arena') return 'Evening bouts';
  return card.group === 'special' || (card.group === 'dungeon' && nextAfternoon) ? `${card.kind} · Next afternoon` : card.kind;
}

/** The phone link's words: the modes the card would apply. Null for a card without modes. */
function modeLabel(card: ActivityCard, mode: CardMode): string | null {
  const difficulty = mode.hard ? 'Hard' : 'Normal';
  if (card.key === 'cinder-aerie') return mode.challenge ? 'Party challenge' : 'Standard';
  if (card.key === 'deep') return `Depth ${mode.depth} · ${difficulty}`;
  if (card.group === 'dungeon') return `${difficulty}${mode.challenge && isNewDungeonId(card.key) ? ' · Challenge' : ''}`;
  return null;
}

function exampleName(id: string): string {
  return catalogItem('v2', id)?.name ?? catalogItem('v1', id)?.name ?? id;
}

function Foes({ foes }: { foes: readonly CardFoe[] }) {
  return <ul className={styles.foes}>
    {foes.map((foe, index) => <li key={`${foe.key}-${index}`} data-card-foe={foe.key} data-boss={foe.boss ? '' : undefined}>
      <FoePortrait foe={foe} />
      <span>{foe.boss && <><b>Boss</b>{' '}</>}{foe.name}</span>
    </li>)}
  </ul>;
}

function Rewards({ card, rewards }: { card: ActivityCard; rewards: CardRewards }) {
  if (rewards.outcome.length > 0) {
    const [first, ...rest] = rewards.outcome;
    const icon = OUTCOME_ICON[card.key as keyof typeof OUTCOME_ICON];
    return <div className={styles.rewards}>
      <small>{rewards.terms}</small>
      <p className={styles.payout}><span>{icon && <AtlasIcon frame={icon} size={21} />}{first}</span></p>
      {rest.map(line => <p key={line}>{line}</p>)}
    </div>;
  }
  const { gear } = rewards;
  const gearText = gear ? `${gear.boss ? 'Boss gear' : 'Gear'} · ${percent(gear.chance)} chance · Tier ${gear.tier}${gear.bound ? ' · Bound' : ''}`
    : rewards.noGearAbove !== null ? `No gear above level ${rewards.noGearAbove}` : null;
  const gearLine = [gearText, rewards.xpCapped ? 'XP capped' : null].filter(Boolean).join(' · ');
  return <div className={styles.rewards} data-reduced={rewards.reduced ? '' : undefined}>
    <small>{`${rewards.terms}${rewards.reducedAbove !== null ? ` · Reduced above level ${rewards.reducedAbove}` : ''}`}</small>
    <p className={styles.payout}>
      <span><AtlasIcon frame="money" size={21} />{`${count(rewards.gold)} gold`}</span>
      <span><AtlasIcon frame="xp" size={21} />{`${count(rewards.xp)} XP`}</span>
      <span><AtlasIcon frame="salvage" size={21} />{`${count(rewards.salvage)} Salvage`}</span>
    </p>
    {gearLine && <p>{gearLine}</p>}
    {rewards.examples.length > 0 && <div className={styles.examples} data-card-examples="">
      <span className={styles.examplesLabel}>Examples</span>
      {rewards.examples.map(id => <span key={id}><ItemIcon catalogId={id} size={24} />{exampleName(id)}</span>)}
    </div>}
  </div>;
}

type ModesInput = { hardMode: PickerHardMode; mode: CardMode; currentMode: CardMode | null };
/** The card's current choice is Hard (for the Deep, at the depth on screen): a saved Hard stays selectable before the read answers. */
const isCurrentHard = (card: ActivityCard, mode: CardMode, currentMode: CardMode | null) =>
  !!currentMode?.hard && (card.key !== 'deep' || currentMode.depth === mode.depth);
/** Normal or Hard shows on a dungeon or the Deep once the hard-mode read answers (or fails), or when the card or its current choice is Hard. */
function showsDifficulty(card: ActivityCard, { hardMode, mode, currentMode }: ModesInput): boolean {
  if (card.key !== 'deep' && !isDungeonKey(card.key)) return false;
  return hardMode !== null || mode.hard || isCurrentHard(card, mode, currentMode);
}
/** Whether the big card shows any mode (`Modes` renders): the phone's mode link appears only then, so it never jumps to nothing. */
export function hasModes(card: ActivityCard, input: ModesInput): boolean {
  return card.key === 'deep' || card.key === 'cinder-aerie' || isNewDungeonId(card.key) || showsDifficulty(card, input);
}

function Modes({ id, card, mode, level, hardMode, currentMode, previewOnly, fullRewards, onMode }: {
  id: string; card: ActivityCard; mode: CardMode; level: number; hardMode: PickerHardMode; currentMode: CardMode | null; previewOnly: boolean;
  fullRewards: boolean; onMode(change: Partial<CardMode>): void;
}) {
  const name = useId();
  const deep = card.key === 'deep';
  const dungeonId = isDungeonKey(card.key) ? card.key : null;
  const read = hardMode !== null && hardMode !== 'failed' ? hardMode : null;
  const parts: ReactNode[] = [];
  if (deep) {
    parts.push(<fieldset key="depth" className={styles.choices} disabled={previewOnly}>
      <legend>Depth</legend>
      <div className={styles.choiceRow}>
        {DEPTHS.map(depth => <label key={depth}><input type="radio" name={`${name}-depth`} value={depth} checked={mode.depth === depth}
          disabled={depth > level} onChange={() => onMode({ depth, hard: false })} />{depth}</label>)}
      </div>
      {DEPTHS.some(depth => depth > level) && <p>Each depth needs the matching level.</p>}
    </fieldset>);
  }
  if (showsDifficulty(card, { hardMode, mode, currentMode })) {
    const unlocked = read ? (dungeonId ? read.unlocked.includes(dungeonId) : read.depths.includes(mode.depth)) : isCurrentHard(card, mode, currentMode);
    parts.push(<HardDifficulty key="hard" hard={mode.hard} locked={unlocked ? null : dungeonId ? HARD_DUNGEON_LOCK : HARD_DEPTH_LOCK}
      disabled={previewOnly || (deep && level < mode.depth)} onChange={hard => onMode({ hard })}>
      {dungeonId && mode.hard && read && <HardDungeonDetails dungeonId={dungeonId} bonusUsed={read.bonusUsed} fullRewards={fullRewards} />}
    </HardDifficulty>);
  }
  if (isNewDungeonId(card.key)) {
    parts.push(<div key="challenge" className={styles.challenge}>
      <label><input type="checkbox" checked={mode.challenge} disabled={previewOnly} aria-describedby={`${name}-challenge`}
        onChange={event => onMode({ challenge: event.currentTarget.checked })} />Party challenge</label>
      <div id={`${name}-challenge`}><p>{mode.hard ? HARD_CHALLENGE_HINT : CHALLENGE_FALLBACK}</p><p>{CHALLENGE_PAY}</p></div>
    </div>);
  }
  if (card.key === 'cinder-aerie') {
    parts.push(<fieldset key="aerie" className={styles.choices} disabled={previewOnly}>
      <legend>Mode</legend>
      <div className={styles.choiceRow}>
        <label><input type="radio" name={`${name}-aerie`} checked={!mode.challenge} onChange={() => onMode({ challenge: false })} />Standard</label>
        <label><input type="radio" name={`${name}-aerie`} checked={mode.challenge} onChange={() => onMode({ challenge: true })} />Party challenge</label>
      </div>
    </fieldset>);
  }
  return parts.length > 0 ? <div id={id} className={styles.modes} data-card-modes="">{parts}</div> : null;
}

export function BigCard(props: BigCardProps) {
  const { offer: { card, lockedLevel }, mode, level, rules, view, compact } = props;
  const modesId = useId(), primaryId = useId();
  const rewards = cardRewards(card, { mode, level, earnedAttributePoints: props.earnedAttributePoints, restMaximum: props.restMaximum }, rules);
  const foes = cardFoes(card, mode.depth);
  const previewOnly = view.primary.kind === 'locked' || view.primary.kind === 'attempt-used';
  const label = hasModes(card, { hardMode: props.hardMode, mode, currentMode: props.currentMode }) ? modeLabel(card, mode) : null;
  const text = preparationText(card.key, {
    cap: card.key === 'training' ? trainingRoom({ level, earnedAttributePoints: props.earnedAttributePoints }, rules)?.cap ?? null : null,
    ...props.preparationTimes,
  });
  const warn = previewOnly || view.primary.kind === 'retry' || view.primary.kind === 'recheck';
  return <>
    <div className={styles.card} data-big-card={card.key}>
      {/* Task 5 fix round 1: the foes come after the brief in the page (a grid area puts them under the picture in two columns), so on a
          phone the name and facts follow the picture at once, and the tab order follows what is seen. */}
      <div className={styles.scene}>
        <div className={styles.poster}>
          <ActivityPicture pictureKey={pictureKey(card, mode.depth)} locked={lockedLevel !== null} size="big" />
          {props.badge && <span className={styles.badge}>{props.badge}</span>}
        </div>
      </div>
      <div className={styles.brief}>
        <div className={styles.kicker}>
          <small>{kicker(card, props.nextAfternoon)}</small>
          {compact && label && <button type="button" className={styles.modeLink} disabled={previewOnly} onClick={() => {
            const modes = document.getElementById(modesId);
            modes?.scrollIntoView({ block: 'center' });
            modes?.querySelector<HTMLElement>('input:not(:disabled)')?.focus({ preventScroll: true });
          }}>{`${label} ↓`}</button>}
        </div>
        <h2>{card.name}</h2>
        <p className={styles.facts}>
          <span>{`Level ${card.key === 'deep' ? mode.depth : card.level}`}</span>
          <span><AtlasIcon frame="stamina" size={19} />{`${count(card.stamina)} base stamina`}</span>
          <span>{cardTeam(card, mode)}</span>
        </p>
        <p>{card.text}</p>
        <Rewards card={card} rewards={rewards} />
        <Modes id={modesId} card={card} mode={mode} level={level} hardMode={props.hardMode} currentMode={props.currentMode}
          previewOnly={previewOnly} fullRewards={!rewards.reduced} onMode={props.onMode} />
        {text !== null ? <Details summary="Preparation"><p>{text}</p></Details> : props.preparation(card, mode)}
      </div>
      {foes.length > 0 && <div className={styles.foesBox}>
        <small>{card.group === 'trip' ? 'Fights in order' : card.key === 'ironwake-redoubt' ? 'Solo foes & boss' : 'Foes & boss'}</small>
        <Foes foes={foes} />
        {card.partyFoes.length > 0 && <Details summary="Party foes"><small>Party only</small><Foes foes={card.partyFoes} /></Details>}
      </div>}
    </div>
    <PanelFooter>
      <div className={styles.bar} data-picker-bar="">
        <p role="status" className={styles.status} data-warn={warn ? '' : undefined}>{view.status}</p>
        <div className={styles.barButtons}>
          {/* Final review (Minor 1, ruling): aria-disabled, not disabled. A background read (the slot starts, the Deep answers) can turn
              this button unavailable while a keyboard player is on it; a natively disabled button is blurred to <body> a frame after the
              focus rescue has looked. It keeps the focus and the press is ignored here. */}
          <button type="button" id={primaryId} className="primary-button" aria-disabled={view.primary.disabled || undefined}
            onClick={event => { if (!view.primary.disabled) props.onPress(view.primary.kind, event.currentTarget); }}>{view.primary.label}</button>
          {/* 2.0.4 part 3 (Task 6): a read can take an outlined button away while it has the focus (a booking made elsewhere removes
              Ironwake's Choose party); the shell's focus rescue then gives the focus to the card's own button. */}
          {view.extras.map(extra => <button key={extra.kind} type="button" className="outline-button" data-focus-fallback={primaryId}
            onClick={event => props.onPress(extra.kind, event.currentTarget)}>{extra.label}</button>)}
        </div>
      </div>
    </PanelFooter>
  </>;
}
