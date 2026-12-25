'use client';

import type { SeasonPass } from '@/lib/api/season-pass';
import { menuZoom } from '../shell/menu-zoom';

// The "My gladiator" menu. A player sees a summary (name, class, level, league, stamina, wallets and the activity line
// from `activityStatus`) and the build planner; with a refresh that failed it keeps the last loaded summary and says so.
// Patch 1.7: beside the name, the Title button (the worn title; it opens "Choose your title"), and under it the status after a wear.
// Without a gladiator it holds the joining path (Task 13.6): a visitor is told everything is open to watch and offered
// "Sign in with Google to create your gladiator"; signed in without one, "Create your gladiator" reopens the creation
// dialog over the camp; and the session and owner-load states. Names render as React text.
// Patch 1.9 Task 10: the XP bar under Stamina, the Attributes and Stats blocks, and help on their labels (and on Stamina and Load).
// Patch 1.9: Worn equipment's slots open the equip picker (`WornEquipment`); a phone's picker is a sheet over the panel body, and the
// summary and the build planner it covers are hidden meanwhile. Patch 1.9.2: on the desktop the planner stays usable under an open picker.
// Patch 1.9 Task 18: ⚔ Practice fight under Stats opens the shell's practice dialog (a fight against a training dummy; nothing is saved).
// 2.0 balance (the approved mockup, Task 15): Overview offers the one free attribute reset under the class line until it is used, with
// Plan a build with it ›, which opens Plan a build as Spend points does.
// Patch 1.9 Task 33 (menus with Back and Next, the approved paged-menus mockup): a player's My gladiator is five named sections, one shown at
// a time: Overview (name, Title, class, activity, gold and renown), Level and stamina, Attributes and stats (with ⚔ Practice fight), Worn
// equipment (the slots and the build planner under them, as before) and History (the gladiator's own history, `GladiatorHistory`). The strip
// under the menu's title moves between them, and the bottom bar too where a section has no paged list of its own. The shell keeps the
// section (`section`, `onSection`), so the menu reopens on the last section seen in this visit. Every section stays mounted while another
// shows, so a draft build or an open picker is kept; only History reads when it is first shown.
// Patch 2.0.2 (easier friends): a player's Overview has a Friends button under the name, which opens Friends (as the Gladiators list's does).
// 2.0.4 part 3 (design Decision 3, panel 2): eight sections, with Cosmetics (the 2.0.3 tab beside Gear) and Plan a build (the planner that
// sat under the slots) after Worn equipment, each its own. Overview shows the portrait (`ActorPortrait`) at 41% beside the rows (stacked
// under 670 px of content width), Find my gladiator in the activity box (`findTarget`: the camera's Find in the camp, else the live view of
// where the gladiator is, else disabled with the reason beside it), the gold "Worn equipment ›" and More (Plan a build). Worn equipment's
// main action is "Plan a build ›", and More holds ⚔ Practice fight. The Cosmetics tab's dot (new looks unseen) is the panel's `useNewLooks`.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { HistoryKind, OwnerState, PublicActor } from '@contracts/reads';
import { maximumBasePoints, maximumProgressionLevel } from '@domain/economy';
import { RULES_V2 } from '@domain/rules-v2';
import type { Rules } from '@domain/types';
import type { GameGateway } from '../../lib/api/gateway';
import type { PublicBuild } from '../../lib/api/reads';
import type { SessionState } from '../../lib/api/session';
import type { DisplayClock } from '../../game/display-clock';
import { SignIn } from '../auth/SignIn';
import { BuildPanel } from '../build/BuildPanel';
import { fixedClassAndPoints, pendingFreeReset, pointsToSpend } from '../build/fixed-build';
import { nextEquipment } from '../inventory/gear';
import { equipmentLoad, statText } from './equip-picker';
import { useClockMode } from '../../lib/clock-setting';
import { RestGainText } from '../schedule/RestGainText';
import { restingGain, restingGainText } from '../schedule/rest-stamina';
import { slotTimeText } from '../schedule/slot-time';
import { TitleButton } from '../titles/TitlePicker';
import { PanelFooter } from '../paging/PanelFooter';
import { scroller } from '../paging/scroller';
import { SectionPager, SectionStrip, type Section } from '../paging/SectionPager';
import { More } from '../shell/Disclosure';
import { useSectionChange } from '../shell/section-change';
import type { SceneView } from '../shell/scene-url';
import { CurrencyIcon } from '../shops/ShopArt';
import { activityStatus, settledActivity } from './activity-status';
import { ActorPortrait } from './ActorPortrait';
import { ClassCard } from './ClassCard';
import { CosmeticsSection } from './CosmeticsSection';
import { findTarget, type FindContext, type FindTarget } from './find-gladiator';
import { GladiatorHistory } from './GladiatorHistory';
import { createHistoryStore, type HistoryReads } from './history-store';
import { attributeHelpFor, attributeRows, buildOf, cardStats, ownBuild, pointsTotal, statRows, STAT_TIP_KEYS, statsNote } from './profile-card';
import { useStatHints } from './stat-hints';
import { loadHelp, staminaHelp } from './stat-numbers';
import { tipsFor } from './stat-tip';
import { lookCatalog } from './look-catalog';
import { useNewLooks } from './new-looks';
import { useShowGear } from './useShowGear';
import { xpView } from './xp-progress';
import { WornEquipment } from './WornEquipment';
import { StaminaPotionControl } from '../inventory/StaminaPotionControl';
import { useStaminaDrink } from '../inventory/useStaminaDrink';
import { PotionsSection } from './PotionsSection';
import { useCompactLayout } from './useCompactLayout';
import type { Viewer } from './useGameState';
import styles from './CharacterPanel.module.css';
import type { ShopTab } from '../supporter/shop-tabs';

const TICK_MS = 1000;
const title = (value: string) => value[0].toUpperCase() + value.slice(1);

/** My gladiator's sections, in order (Patch 1.9 Task 33), with the tabs' short text (2.0.4 part 3). */
export const GLADIATOR_SECTIONS: readonly Section[] = [
  // 2.0.3 Potions place: its own section after Level and stamina (Avi approved the mockup, 2026-12-11).
  { id: 'overview', name: 'Overview' }, { id: 'level', name: 'Level and stamina', short: 'Level' }, { id: 'potions', name: 'Potions' },
  { id: 'attributes', name: 'Attributes and stats', short: 'Stats' }, { id: 'worn', name: 'Worn equipment', short: 'Worn' }, { id: 'cosmetics', name: 'Cosmetics' },
  { id: 'build', name: 'Plan a build', short: 'Build' }, { id: 'history', name: 'History' },
];
const HISTORY = GLADIATOR_SECTIONS.length - 1;
const sectionAt = (id: string) => GLADIATOR_SECTIONS.findIndex(entry => entry.id === id);
/** Plan a build, the build planner's own section: where Spend points goes (Patch 1.9.2; under Worn equipment's slots until 2.0.4 part 3). */
export const PLAN_SECTION = sectionAt('build');
/** Cosmetics (2.0.3's tab of Worn equipment): where the gift menu, a coupon line or an event's looks link goes. */
export const COSMETICS_SECTION = sectionAt('cosmetics');
const WORN_SECTION = sectionAt('worn');
/** The Cosmetics tab's dot while looks gained since the last visit are unseen, and its words. */
const NEW_LOOKS = 'New looks';

/** The public actor's parts Overview's portrait draws (`ActorPortrait`). */
export type OverviewActor = Pick<PublicActor, 'gladiatorId' | 'appearance' | 'equipmentSilhouettes' | 'looks' | 'botTeam'>;

/** The History section's reads and actions: the shell's history reads, its minute clock, and ▶ Watch (the scene and the chip it came from). */
export type OwnHistory = { reads: HistoryReads; nowMs: number | null; onWatch(view: Exclude<SceneView, { kind: 'bout' }>, kind: HistoryKind): void };

/** The display clock's time, every second while the tab is visible and whenever the clock is held or moved. */
function useNow(clock: DisplayClock) {
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => {
    const update = () => setNow(clock.now());
    const off = clock.subscribe(update);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') update(); }, TICK_MS);
    return () => { off(); window.clearInterval(timer); };
  }, [clock]);
  return now;
}

/**
 * The owner's title on My gladiator (patch 1.7): the title shown as worn (the shell's, which a wear answer sets at once), the status line
 * after a wear ("You now wear Wanderer."), and what the Title button opens.
 */
export type TitleControls = { worn: string | null; status: string | null; onOpen(): void };

type Hints = ReturnType<typeof useStatHints>;

/**
 * The XP bar (Patch 1.9 Task 10): the level, the XP into it, what is left, the level's price, and the next expedition's XP as a ghost segment
 * after the fill (hatched blue, hatched gold where it reaches the end) with the line that says so. The XP is from the saved schedule and the
 * active rules; an expedition pays it only on a win, so the words say "up to".
 */
function XpBar({ owner, rules, nowMs, location }: { owner: OwnerState; rules: Rules; nowMs: number; location: string | null }) {
  const hintId = useId();
  const view = xpView(owner, rules, nowMs, location);
  const percent = (fraction: number) => `${Math.round(fraction * 10000) / 100}%`;
  return (
    <div className={styles.xp} data-testid="xp-block">
      <div className={styles.xpLabel}><span>{view.levelText}</span><span>{view.valueText}</span></div>
      <div className={styles.xpBar} role="progressbar" aria-label="Experience" aria-valuemin={0} aria-valuenow={view.max ? 1 : view.xp} aria-valuemax={view.max ? 1 : view.need}
        aria-valuetext={view.valueText} aria-describedby={view.hint ? hintId : undefined}>
        <i className={styles.xpFill} data-testid="xp-fill" style={{ width: percent(view.fill) }} />
        {view.ghost > 0 && <i className={`${styles.xpGhost} ${view.crosses ? styles.xpGhostUp : ''}`} data-testid="xp-ghost" data-crosses={view.crosses || undefined} style={{ width: percent(view.ghost) }} />}
      </div>
      {!view.max && <p className={styles.xpSub}><span><strong>{view.leftText}</strong> to {view.nextLevelText}</span><span>{view.ruleText}</span></p>}
      {view.hint && <p id={hintId} className={`${styles.xpHint} ${view.crosses ? styles.xpHintUp : ''}`} data-testid="xp-hint"><span className={styles.xpSwatch} aria-hidden="true" />{view.hint}</p>}
    </div>
  );
}

/**
 * Attributes (the build's points and the class's bonus) beside Stats (what a fight uses), each label with its help (Patch 1.9 Task 10).
 * Under them, Patch 1.9 Task 18: ⚔ Practice fight, which tests this build against a training dummy (only for a build the rules can fight).
 * Patch 1.9.2: under the attributes, "N points to spend" with Spend points ›, while points wait (`toSpend`) and the planner can take them.
 * 2.0.3 Quicker buttons (idea 153): otherwise "Change where your points go" with Plan a build ›, the same planner (never in the fixture preview).
 */
function BuildFacts({ owner, hints, onPractice, toSpend, onSpend, rules }: {
  owner: OwnerState; hints: Hints; onPractice?: () => void; toSpend: number; onSpend?: () => void;
  /** The active rules: under v3 (2.0) the stats show the Arena's own health, the weapon's Arena numbers, Aim and Precision's critical damage. */
  rules: Rules;
}) {
  const build = ownBuild(owner);
  const classId = owner.currentBuild.classId;
  const stats = cardStats(classId, build, rules);
  const attributeHelp = attributeHelpFor(rules);
  // Each label's breakdown (2.0.9 part 1), with the health potion note: these are your own figures.
  const tips = tipsFor(classId, build, rules, true);
  // The note speaks of the Arena lines, so it goes when they do (the Arena part failed).
  const note = stats?.arenaShown ? statsNote(build, rules) : null;
  const practiceId = useId(), spendId = useId();
  return <>
    <div className={styles.facts}>
      <section aria-label="Attributes">
        <h3 className={styles.factsHead}>Attributes · {pointsTotal(build.allocations)} points</h3>
        <ul className={styles.factRows}>
          {attributeRows(classId, build.allocations).map(row => <li key={row.attribute} className={styles.factRow} {...hints.hintRow(row.label)}>
            <span className={styles.factName}>{hints.hintLabel(row.label, tips?.[row.attribute] ?? attributeHelp[row.attribute])}</span>
            <span className={styles.track} aria-hidden="true"><i style={{ width: `${row.width * 100}%` }} /></span>
            <span className={styles.factValue}>{row.points}{row.bonus && <span className={styles.bonus}> {row.bonus}</span>}</span>
          </li>)}
        </ul>
        {/* The line describes the button, so a screen reader hears how many points wait with it. */}
        {onSpend && <div className={styles.spend}>
          {toSpend > 0
            ? <p id={spendId} data-testid="points-to-spend"><strong>{toSpend}</strong> {toSpend === 1 ? 'point' : 'points'} to spend</p>
            : <p id={spendId} data-testid="change-points">Change where your points go</p>}
          <button type="button" className={styles.spendButton} aria-describedby={spendId} onClick={onSpend}>
            {toSpend > 0 ? 'Spend points' : 'Plan a build'} <span aria-hidden="true">›</span></button>
        </div>}
      </section>
      {stats && <section aria-label="Stats">
        <h3 className={styles.factsHead}>Stats</h3>
        {note && <p className={styles.factsNote} data-testid="stats-note">{note}</p>}
        <ul className={styles.factRows}>
          {statRows(stats).map(([label, value, arena]) => <li key={label} className={styles.factRow} {...hints.hintRow(label)}>
            <span className={styles.factName}>{tips ? hints.hintLabel(label, tips[STAT_TIP_KEYS[label]]) : label}</span>
            <span className={styles.factValue}>{value}{arena && <small className={styles.arenaLine} data-testid="arena-line">{arena}</small>}</span>
          </li>)}
        </ul>
      </section>}
    </div>
    {/* A practice fight is fought under the Arena's rules: none where the Arena part failed. */}
    {stats?.arenaShown && onPractice && <div className={styles.practice}>
      <button type="button" className={styles.practiceButton} data-practice-button="" aria-describedby={practiceId} onClick={onPractice}>
        <span aria-hidden="true">⚔</span> Practice fight
      </button>
      <p id={practiceId}>Test this build against a training dummy you set up. Free: no stamina, no schedule slot, no rating. Nothing is saved.</p>
    </div>}
  </>;
}

/** One section's box: shown when it is the current one, kept (hidden) otherwise. */
function SectionBox({ id, at, children }: { id: string; at: string; children: ReactNode }) {
  return <div className={styles.section} data-section={id} hidden={id !== at}>{children}</div>;
}

/**
 * Overview's Find my gladiator (2.0.4 part 3): "Find my gladiator" in the camp, "Watch: {place}" away, or "Find my gladiator" disabled with
 * the reason beside it. One button whatever it says, so the focus stays on it as the gladiator leaves or comes back; disabled by
 * `aria-disabled` (a press does nothing), so a time passing never drops the focus.
 */
function FindButton({ target, onFind }: { target: FindTarget; onFind(target: FindTarget): void }) {
  const reasonId = useId();
  const none = target.kind === 'none';
  return <div className={styles.find}>
    <button type="button" className={`outline-button ${styles.findButton}`} data-find-gladiator="" aria-disabled={none || undefined}
      aria-describedby={none ? reasonId : undefined} onClick={() => { if (!none) onFind(target); }}>
      {target.kind === 'watch' ? target.label : 'Find my gladiator'}
    </button>
    {none && <p id={reasonId} className={styles.findReason}>{target.reason}</p>}
  </div>;
}

function OwnerSections({ owner, slotIndex, clock, fixture, stale, resting, onRetry, titles, onOpenRoles, picking, setPicking, rules, location, hints, onPractice, onTryFight, gateway,
  refreshOwner, section, onSection, history, actor, findContext, onFind, battlePlanRequest, planRequested, onPlanShown, openShop, openShowoff, refreshLooks, seasonPass,
  looksOnSale, openPass, cosmeticsRequest, onCosmeticsShown, onFriends }: {
  owner: OwnerState; slotIndex: number | null; clock: DisplayClock; fixture: boolean; stale: boolean; resting: boolean; onRetry(): void;
  titles?: TitleControls;
  onOpenRoles?(opener: HTMLElement): void;
  rules: Rules;
  /** Where the owner's world actor is (`expedition:<id>` while away), which names a running expedition for the XP bar; null when unknown. */
  location: string | null;
  /** The panel's one set of help tooltips (shared with the Worn equipment's Load). */
  hints: Hints;
  /** A Worn equipment picker is open (on a phone a sheet over the panel body, which makes what it covers inert). */
  picking: boolean;
  setPicking(open: boolean): void;
  /** Opens the practice dialog (Patch 1.9 Task 18). */
  onPractice?: () => void;
  /** Plan a build's Fight the dummy with these points (2.0.4 part 3 Task 12): the practice dialog with the build tried (After's). */
  onTryFight?(build: PublicBuild): void;
  gateway: GameGateway;
  refreshOwner(): Promise<void>;
  section: number;
  onSection(index: number): void;
  history?: OwnHistory;
  /** The owner's public actor, drawn in Overview's portrait; none while the world is not loaded. */
  actor: OverviewActor | null;
  /** Where the gladiator is, for Find my gladiator; with `onFind`, or there is no button. */
  findContext?: FindContext;
  onFind?(target: FindTarget): void;
  battlePlanRequest: number;
  /** The shell asks to show Plan a build (`CharacterPanel`'s `planRequested`), and hears when it is shown. */
  planRequested: boolean;
  onPlanShown?(): void;
  openShop?(tab?: ShopTab): void;
  openShowoff?(): void;
  refreshLooks?(): Promise<void>;
  /** 2.0.3 Cosmetics: the season pass, its gift-menu page, and a request to show the Cosmetics section (cleared once shown). */
  seasonPass?: SeasonPass | null;
  looksOnSale?: ReadonlySet<string>;
  openPass?(): void;
  cosmeticsRequest?: number;
  onCosmeticsShown?(): void;
  onFriends?(): void;
}) {
  const now = useNow(clock);
  const { showGear } = useShowGear();
  const clockMode = useClockMode();
  const headingId = useId();
  const staminaId = useId();
  const at = GLADIATOR_SECTIONS[Math.min(Math.max(0, section), HISTORY)].id;
  const index = GLADIATOR_SECTIONS.findIndex(entry => entry.id === at);
  const holder = useRef<HTMLDivElement>(null);
  useSectionChange(index, holder);
  /**
   * 2.0.3 (idea 189) New marks, lifted here from Worn equipment (2.0.4 part 3): a look gained since the last visit is New. Showing Cosmetics
   * marks its looks seen, and their New marks stay on while it shows; the section's tab has a dot ("New looks") meanwhile, never while it shows.
   */
  const news = useNewLooks(owner.gladiatorId, lookCatalog(owner, null).filter(look => look.owned).map(look => look.key), !!openShop && at === 'cosmetics');
  const newLooks = !!openShop && at !== 'cosmetics' && news.fresh.size > 0;
  const sections = useMemo(() => GLADIATOR_SECTIONS.map(entry => (entry.id === 'cosmetics' && newLooks ? { ...entry, badge: NEW_LOOKS } : entry)), [newLooks]);
  const drinking = useStaminaDrink(owner, gateway, refreshOwner, fixture);
  useEffect(() => {
    if (!battlePlanRequest) return;
    // The health card's "Change it in the battle plan ›": the build form's own control takes the focus (the health-potion share once the
    // battle plan has it, else Stance, which it sits beside), after the menu has given the focus to its panel. The planner itself stays
    // unfocusable: a focusable planner would also catch the focus a busy build form hands back to the panel (review fix, 2026-11-17).
    const frame = requestAnimationFrame(() => {
      const planner = holder.current?.querySelector<HTMLElement>('[data-section="build"] [data-build-planner]');
      (planner?.querySelector<HTMLElement>('#build-potion') ?? planner?.querySelector<HTMLElement>('#build-stance'))?.focus({ preventScroll: true });
      planner?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [battlePlanRequest]);
  /**
   * Patch 1.9.2: Spend points (`ask`, this panel's own buttons: Spend points, Plan a build ›, Overview's More) or the shell (`planRequested`,
   * the away summary's Open My gladiator, which may mount this panel as it opens the menu) shows Plan a build (its own section since 2.0.4
   * part 3), scrolled so the planner's heading is at the top of the part of the menu that scrolls, and the heading takes the focus (as a
   * heading a menu opens on does), so Tab goes on into the form. It runs after the section change's scroll to the top. In the fixture
   * preview, which has no planner, its notice is shown.
   */
  const [ask, setAsk] = useState(0);
  const asked = useRef(ask);
  useLayoutEffect(() => {
    if ((asked.current === ask && !planRequested) || at !== 'build') return;
    asked.current = ask;
    if (planRequested) onPlanShown?.();
    const planner = holder.current?.querySelector<HTMLElement>('[data-section="build"] [data-build-planner]');
    if (!planner) return;
    const heading = planner.querySelector<HTMLElement>('[data-plan-heading]'), target = heading ?? planner, body = scroller(target);
    if (body) body.scrollTop += (target.getBoundingClientRect().top - body.getBoundingClientRect().top) / menuZoom(body) - 8;
    if (heading && !heading.closest('[inert]')) heading.focus({ preventScroll: true });
  }, [ask, planRequested, onPlanShown, at]);
  const spend = () => { onSection(PLAN_SECTION); setAsk(n => n + 1); };
  /**
   * The Cosmetics section is asked for (Worn equipment's Cosmetics ›, or the shell's `cosmeticsRequest`: the gift menu, a coupon line, an
   * event): it shows, and its heading takes the focus once it is there (a Cosmetics already shown takes it at once). Then the shell hears it.
   */
  const [looksAsk, setLooksAsk] = useState(0);
  const looksAsked = useRef(looksAsk);
  useEffect(() => {
    if (looksAsked.current === looksAsk || at !== 'cosmetics') return;
    looksAsked.current = looksAsk;
    holder.current?.querySelector<HTMLElement>('[data-section="cosmetics"] [data-looks-heading]')?.focus({ preventScroll: false });
  }, [looksAsk, at]);
  const showCosmetics = () => { onSection(COSMETICS_SECTION); setLooksAsk(n => n + 1); };
  useEffect(() => {
    if (!cosmeticsRequest || !openShop) return;
    showCosmetics();
    onCosmeticsShown?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cosmeticsRequest]);
  /**
   * Patch 1.9.2: what follows Worn equipment (its "Plan a build ›" and More) is inert only while a phone's picker sheet covers it (and hides
   * it). On the desktop the popover lies over the section's top only, so it stays usable: a click or the focus there closes the popover.
   */
  const compact = useCompactLayout();
  const wornCovered = picking && compact;
  /**
   * The section navigation waits only while the Worn equipment section shows its open picker. A picker left open there while the shell moved
   * to another section (Notifications' "Choose a title" shows the Overview) stays open, hidden, until the player comes back (final review I1).
   */
  const locked = picking && at === 'worn';
  /**
   * 1.9.2 review: what a phone's picker sheet covers (the strip, the bottom bar and the stale notice) is inert while it is open. On the desktop
   * the popover lies over the section's own content only, and a press outside closes it before its click lands, so one click on the strip, the
   * bar or Retry both closes it and acts.
   */
  const navCovered = locked && compact;
  /** The section navigation's move: nothing while the Worn equipment section shows a picker (← and → there; a click outside closes it first). */
  const go = (next: number) => { if (!locked) onSection(next); };
  // The History section: the owner's own history (its chip kept while the menu is open), read only once it is first shown.
  const [kind, setKind] = useState<HistoryKind>('arena');
  const [seenHistory, setSeenHistory] = useState(index === HISTORY);
  if (index === HISTORY && !seenHistory) setSeenHistory(true);
  const reads = history?.reads ?? null;
  const store = useMemo(() => (reads?.history ? createHistoryStore(reads, owner.gladiatorId, true) : null), [reads, owner.gladiatorId]);
  const activity = owner.currentActivity;
  const status = activityStatus(owner, slotIndex ?? 0, now, { resting, clock: clockMode });
  const find = findContext && onFind ? findTarget({ ...findContext, activity, nowMs: now, resting }) : null;
  // ⚔ Practice fight needs a build the rules can fight (Attributes and stats shows it on the same terms).
  const canPractice = !!onPractice && !!cardStats(owner.currentBuild.classId, ownBuild(owner), rules)?.arenaShown;
  // Stamina's and Load's breakdowns (2.0.9 part 1). Each stands only where its total is the figure beside the label: the stamina maximum is
  // the server's, and Load shows the next slot's build when that differs. Otherwise the label keeps its sentence.
  const staminaTip = tipsFor(owner.currentBuild.classId, ownBuild(owner), rules, true)?.stamina;
  const shownLoad = equipmentLoad(owner, nextEquipment(owner));
  const queued = owner.pendingBuild?.build ?? owner.currentBuild;
  const nextBuild = buildOf(owner, { stance: queued.stance, allocations: fixedClassAndPoints(queued, owner.currentBuild, pendingFreeReset(owner)).allocations,
    equipment: nextEquipment(owner) });
  const loadTip = tipsFor(owner.currentBuild.classId, nextBuild, rules, true)?.load;
  // The end is shown as every slot time is (Task 24.0b); one that cannot be shown (`slotTimeText` gives '') is left out.
  const ends = status.endsAtMs === null ? '' : slotTimeText(status.endsAtMs, now, clockMode);
  // While a Rest runs (also the one a skipped activity became, "Resting (not enough stamina)") the box says what it will give back when
  // its slot ends (Patch A item 6). A Rest that has not started, or is over, shows none; nor does resting at home, which has no activity.
  const gain = activity?.kind === 'rest' && status.status === 'in-progress' ? restingGainText(restingGain(owner)) : null;
  return <>
    {/* While the Worn equipment section shows its open picker, the section navigation waits: its keys (← →, the shell's listener) do nothing,
        and a phone's sheet, which covers the strip and the bar, makes them inert (fix round 1, review Important 3; only in that section, final
        review I1; inert on phones only, 1.9.2 review). */}
    <div inert={navCovered}><SectionStrip sections={sections} index={index} onGo={go} /></div>
    {/* The stale notice sits over every section; a phone's picker sheet covers it too (fix round 1, review Minor 1). */}
    {stale && (
      <div className={styles.stale} role="status" data-covered={navCovered || undefined} inert={navCovered}>
        <p>Your gladiator could not be refreshed. Showing the last loaded details.</p>
        <button type="button" onClick={onRetry}>Retry</button>
      </div>
    )}
    <div ref={holder}>
      <SectionBox id="overview" at={at}>
        <section className={`${styles.summary} ${styles.overviewHost}`} aria-labelledby={headingId}>
          {/* The portrait at 41% beside the rows, stacked under 670 px of content width (the menus mockup's hero grid); no portrait without
              the public actor (the world still loading). */}
          <div className={actor ? styles.overview : undefined} data-overview-grid="">
            {actor && <div className={styles.portrait} data-overview-portrait=""><div className={styles.portraitArt}><ActorPortrait actor={actor} showGear={showGear} /></div></div>}
            <div className={styles.overviewRows} data-overview-rows="">
              <p className="eyebrow">{fixture ? 'SAMPLE GLADIATOR' : 'YOUR GLADIATOR'}</p>
              {onOpenRoles ? <div className={styles.rolesHeader}>
                <h2 id={headingId} className={styles.name}>{owner.name}</h2>
                <p className={styles.class}>{title(owner.currentBuild.classId)} · Level {owner.progression.level} · {title(owner.progression.league)} league</p>
                <div className={styles.roleActions}>
                  {titles && <TitleButton wornTitle={titles.worn} onOpen={titles.onOpen} />}
                  <button className={styles.rolesButton} type="button" onClick={event => onOpenRoles(event.currentTarget)}>PvE roles</button>
                </div>
              </div> : <>
                <div className={styles.nameRow}>
                  <h2 id={headingId} className={styles.name}>{owner.name}</h2>
                  {titles && <TitleButton wornTitle={titles.worn} onOpen={titles.onOpen} />}
                </div>
                <p className={styles.class}>{title(owner.currentBuild.classId)} · Level {owner.progression.level} · {title(owner.progression.league)} league</p>
              </>}
              {/* The status after a wear: always there (empty and boxless until then), so the line is announced when it arrives. */}
              {titles && <p className={styles.titleStatus} role="status" data-testid="title-status">{titles.status ?? ''}</p>}
              {onFriends && <p className={styles.friendsRow}>
                <button type="button" className={styles.friendsButton} data-friends-entry="" onClick={onFriends}>Friends</button>
              </p>}
              {(owner.attributeReset === 'available' || owner.attributeReset === 'pending') && <div className={styles.resetOffer} data-testid="reset-offer">
                <p className={`eyebrow ${styles.resetEyebrow}`}>NEW WITH 2.0 · ONCE</p>
                <p><strong>One free attribute reset.</strong> Place all your points again, for free. It is optional and your class stays.</p>
                {!fixture && <p><button type="button" className={styles.resetLink} onClick={spend}>Plan a build with it <span aria-hidden="true">›</span></button></p>}
              </div>}
              <ClassCard classId={owner.currentBuild.classId} rules={rules} />
              <div className={styles.activity}>
                <span className="eyebrow">{fixture ? 'SAMPLE ACTIVITY' : 'CURRENT ACTIVITY'}</span>
                {/* Patch 1.9 Task 29 (A3): the next slot's activity is named once its slot is processed, never while the server prepares it. */}
                {settledActivity(owner) && <p>{activity!.label}</p>}
                <p className={styles.status} role="status">{status.label}{ends ? ` · ends ${ends}` : ''}</p>
                {/* 2.0.4 part 3: Find my gladiator replaces Watch live (the live view is its away case, labelled by the place). */}
                {find && onFind && <FindButton target={find} onFind={onFind} />}
                {gain && <p className={styles.gain} data-testid="rest-gain"><RestGainText text={gain} /></p>}
              </div>
              {/* Renown wears the gold laurel, as in the shops, the cards and the corner chip (the 1.9 changelog). */}
              <dl className={styles.wallets}><div><dt>Gold</dt><dd>{owner.wallets.money}</dd></div>
                <div><dt><CurrencyIcon currency="renown" size={14} /> Renown</dt><dd>{owner.wallets.renown}</dd></div></dl>
              {/* The view's main action in gold, and its secondary one under More (the menus mockup's Overview). */}
              <button type="button" className="primary-button" onClick={() => onSection(WORN_SECTION)}>Worn equipment <span aria-hidden="true">›</span></button>
              <More><button type="button" className={`outline-button ${styles.moreButton}`} onClick={spend}>Plan a build</button></More>
            </div>
          </div>
        </section>
      </SectionBox>
      <SectionBox id="level" at={at}>
        <div className={`${styles.stamina} ${styles.hintRow}`} {...hints.hintRow('Stamina')}>
          <span>{hints.hintLabel('Stamina', staminaTip && staminaTip.total === owner.stamina.maximum ? staminaTip : staminaHelp)}</span>
          <span id={staminaId}>{owner.stamina.current} / {owner.stamina.maximum}</span>
        </div>
        <progress className={styles.bar} aria-label="Stamina" aria-describedby={staminaId} value={owner.stamina.current} max={owner.stamina.maximum} />
        {owner.staminaPotions && owner.inventory.some(item => item.catalogId === 'stamina-potion') &&
          <StaminaPotionControl owner={owner} nowMs={now} clock={clockMode} busy={drinking.busy} drink={() => void drinking.drink()} compact sounds />
        }
        {drinking.message && <p role="status">{drinking.message}</p>}{drinking.error && <p role="alert">{drinking.error}</p>}
        {drinking.retry && <button type="button" aria-disabled={drinking.busy || undefined} data-sound={drinking.busy ? undefined : 'none'} onClick={() => void drinking.drink()}>Retry request</button>}
        <XpBar owner={owner} rules={rules} nowMs={now} location={location} />
        {rules.version === 'v4' && <div className={styles.basePoints}>
          <p><strong>Base points: {pointsTotal(owner.currentBuild.allocations)} / {maximumBasePoints(rules)}</strong></p>
          <p className="muted">Class and gear bonuses are added separately.</p>
          {owner.progression.level === maximumProgressionLevel(rules) &&
            <p>{owner.progression.earnedAttributePoints >= maximumBasePoints(rules)
              ? 'Training gives no more attribute points.' : 'Training still earns points, up to 140.'}</p>}
        </div>}
        {owner.progressionCapAdjustment && <div className={styles.basePoints}>
          {owner.progressionCapAdjustment.oldLevel !== undefined && <p>Your gladiator is now level 30.</p>}
          {(owner.progressionCapAdjustment.oldEarned !== undefined || owner.progressionCapAdjustment.adjustedAllocation) &&
            <p>Your base points were adjusted to the new cap.</p>}
          {owner.progressionCapAdjustment.removedGear && <p>Some gear was removed from your build. It’s still in Inventory.</p>}
          {owner.progressionCapAdjustment.canceledBuild && <p>Your planned build was cancelled. Review it in My gladiator.</p>}
        </div>}
      </SectionBox>
      <SectionBox id="potions" at={at}>
        <PotionsSection owner={owner} gateway={gateway} refresh={refreshOwner} preview={fixture} nowMs={now} clock={clockMode} rules={rules} drinking={drinking} onPlan={spend} />
      </SectionBox>
      <SectionBox id="attributes" at={at}>
        <BuildFacts owner={owner} hints={hints} onPractice={onPractice} toSpend={pointsToSpend(owner)} onSpend={fixture ? undefined : spend} rules={rules} />
      </SectionBox>
      <SectionBox id="worn" at={at}>
        <WornEquipment key={`worn-${owner.gladiatorId}`} owner={owner} gateway={gateway} refresh={refreshOwner} clock={clock} preview={fixture} onPicking={setPicking} rules={rules}
          onCosmetics={openShop ? showCosmetics : undefined}
          loadHelp={{ row: hints.hintRow('Load'), label: hints.hintLabel('Load', loadTip && shownLoad && loadTip.groups[0].total?.value === `${statText(shownLoad.load)} / ${statText(shownLoad.capacity)}` ? loadTip : loadHelp), className: styles.loadRow }} />
        <div className={styles.wornActions} data-worn-actions="" data-covered={wornCovered || undefined} inert={wornCovered}>
          <button type="button" className="primary-button" onClick={spend}>Plan a build <span aria-hidden="true">›</span></button>
          {canPractice && <More><button type="button" className={`outline-button ${styles.moreButton}`} data-practice-button="" onClick={onPractice}>
            <span aria-hidden="true">⚔</span> Practice fight</button></More>}
        </div>
      </SectionBox>
      <SectionBox id="cosmetics" at={at}>
        {/* Mounted while it shows, as the Cosmetics tab was: its filter and card order start fresh on each visit. */}
        {at === 'cosmetics' && openShop && <CosmeticsSection owner={owner} gateway={gateway} refresh={refreshOwner} preview={fixture} pass={seasonPass}
          looksOnSale={looksOnSale} openShop={openShop} openPass={openPass} openShowoff={openShowoff} refreshLooks={refreshLooks} fresh={news.fresh} />}
      </SectionBox>
      <SectionBox id="build" at={at}>
        <div className={styles.planner} data-build-planner="">
          {fixture ? <p className="panel-notice">This preview cannot change the build.</p>
            : <BuildPanel key={owner.gladiatorId} owner={owner} gateway={gateway} refresh={refreshOwner} clock={clock} rules={rules} onTryFight={onTryFight} />}
        </div>
      </SectionBox>
      <SectionBox id="history" at={at}>
        {/* The History holds the cards' own History (Task 27), paged (Task 32); ← there goes back to the Overview, this menu's card. Kept
            mounted once seen (its page and chip stay), its bar shows only in this section (`active`), where it is the one bottom bar; with
            `gladiatorId`, Back from a replay opened here lands on the page and row it was opened from (the 1.9 merge). */}
        {store && seenHistory ? <GladiatorHistory store={store} kind={kind} onKind={setKind} name={owner.name} own nowMs={history?.nowMs ?? null}
          onBack={() => onSection(0)} onWatch={view => history?.onWatch(view, kind)} gladiatorId={owner.gladiatorId} active={index === HISTORY} />
          : <p className="muted" role="status">Loading the history…</p>}
      </SectionBox>
    </div>
    {/* The bottom bar of a section with no paged list of its own; History's list pages with its own bar (the list rule), its only bottom bar. */}
    {index !== HISTORY && <PanelFooter><div inert={navCovered}><SectionPager sections={sections} index={index} onGo={go} /></div></PanelFooter>}
  </>;
}

export function CharacterPanel({ viewer, session, owner, ownerError, slotIndex, clock, gateway, fixture, previewAs, previewFailed, refreshOwner, onCreate,
  resting = false, titles, rules = RULES_V2, location = null, onPractice, onTryFight, section, onSection, history, actor = null, findContext, onFind, battlePlanRequest = 0,
  planRequested = false, onPlanShown, openShop, openShowoff, refreshLooks, seasonPass, looksOnSale, openPass, cosmeticsRequest, onCosmeticsShown, onOpenRoles, onFriends }: {
  viewer: Viewer;
  session: SessionState;
  owner: OwnerState | null;
  ownerError: 'unavailable' | null;
  slotIndex: number | null;
  clock: DisplayClock;
  /** The live gateway: build commands always go online. */
  gateway: GameGateway;
  fixture: boolean;
  previewAs?: 'visitor' | 'player';
  /** Fixture mode: the fixture gateway could not be loaded. */
  previewFailed: boolean;
  refreshOwner(): Promise<void>;
  /** Opens the "Create your gladiator" dialog over the camp (signed in without a gladiator). */
  onCreate(): void;
  /** The own gladiator's Title button and status line (patch 1.7); a visitor, who has no gladiator, has neither. */
  titles?: TitleControls;
  /** The owner's own gladiator rests at home in the shared world (Task 23.9 fix round 1). */
  resting?: boolean;
  /** The active rules (`displayRules` of the latest revision read's version): the XP an expedition pays is theirs. */
  rules?: Rules;
  /** The owner's world actor's location (`expedition:<id>` while away), for the XP bar; null while the world is not loaded. */
  location?: string | null;
  /** ⚔ Practice fight under Stats opens the practice dialog (Patch 1.9 Task 18); without it there is no button. */
  onPractice?: () => void;
  /** Plan a build's ⚔ Fight the dummy with these points (2.0.4 part 3 Task 12) opens it with the build tried; without it there is no button. */
  onTryFight?(build: PublicBuild): void;
  /** The section shown (0-based, `GLADIATOR_SECTIONS`) and its change: the shell's, so the menu reopens on it. Without them, the panel's own. */
  section?: number;
  onSection?(index: number): void;
  /** The History section's reads (the shell's); without them the section says the history is loading. */
  history?: OwnHistory;
  /** 2.0.4 part 3: the owner's public actor, for Overview's portrait (a player's own; none for a visitor or while the world loads). */
  actor?: OverviewActor | null;
  /**
   * Find my gladiator (2.0.4 part 3; it replaced Overview's Watch live): where the gladiator is (`FindContext`) and what a press does with the
   * target the panel works out (`findTarget`, with the panel's clock and `resting`). Without both there is no button.
   */
  findContext?: FindContext;
  onFind?(target: FindTarget): void;
  battlePlanRequest?: number;
  /**
   * The shell asks to show Plan a build (Patch 1.9.2: the away summary's Open My gladiator when Training left points to spend), with `section`
   * at `PLAN_SECTION`: the planner's heading is scrolled into view and takes the focus, then `onPlanShown` says so (the shell drops the ask).
   */
  planRequested?: boolean;
  onPlanShown?(): void;
  openShop?(tab?: ShopTab): void;
  openShowoff?(): void;
  refreshLooks?(): Promise<void>;
  /** 2.0.3 Cosmetics: the season pass, its gift-menu page, and a request to show the Cosmetics section (cleared once shown). */
  seasonPass?: SeasonPass | null;
  looksOnSale?: ReadonlySet<string>;
  openPass?(): void;
  cosmeticsRequest?: number;
  onCosmeticsShown?(): void;
  onOpenRoles?(opener: HTMLElement): void;
  /** Opens Friends (Patch 2.0.2): the Overview's Friends button; without it there is none (a visitor, the fixture preview). */
  onFriends?(): void;
}) {
  const retry = () => { void refreshOwner().catch(() => undefined); };
  // Patch 1.9: a Worn equipment slot opens the equip picker. On a phone the picker is a sheet over the panel body, and what it covers is hidden
  // and inert. Patch 1.9.2: on the desktop the popover closes when the click or the focus goes outside it, and the build planner stays usable.
  const [picking, setPicking] = useState(false);
  // One set of help tooltips for the whole panel (the stamina, attribute and stat labels and the Worn equipment's Load): one is open at a time.
  const hints = useStatHints({ buttonClass: styles.hintButton, tipClass: styles.hint, aboveClass: styles.hintAbove });
  const [ownSection, setOwnSection] = useState(0);
  if (owner) {
    return <OwnerSections owner={owner} slotIndex={slotIndex} clock={clock} fixture={fixture} stale={ownerError !== null} resting={resting} onRetry={retry}
      titles={titles} onOpenRoles={onOpenRoles} picking={picking} setPicking={setPicking} rules={rules} location={location} hints={hints} onPractice={onPractice} onTryFight={onTryFight}
      gateway={gateway} refreshOwner={refreshOwner} section={section ?? ownSection} onSection={onSection ?? setOwnSection} history={history}
      actor={viewer === 'player' ? actor : null} findContext={viewer === 'player' ? findContext : undefined} onFind={viewer === 'player' ? onFind : undefined}
      battlePlanRequest={battlePlanRequest}
      planRequested={planRequested} onPlanShown={onPlanShown} openShop={openShop} openShowoff={openShowoff} refreshLooks={refreshLooks} seasonPass={seasonPass} looksOnSale={looksOnSale} openPass={openPass} cosmeticsRequest={cosmeticsRequest} onCosmeticsShown={onCosmeticsShown}
      onFriends={onFriends} />;
  }
  let joining: ReactNode;
  if (fixture) {
    joining = previewAs === 'visitor' ? <SignIn unavailable="This preview cannot sign in." />
      : <p role="status">{previewFailed || viewer === 'unavailable' ? 'The fixture preview could not be loaded.' : 'Loading local preview…'}</p>;
  } else if (session.status === 'loading') joining = <p role="status">Checking your session…</p>;
  else if (session.status !== 'signed-in') {
    joining = <SignIn unavailable={session.status === 'signed-out' ? null : 'Google sign-in is unavailable until the project is configured.'} />;
  } else if (ownerError) {
    // A failed read is never "no gladiator": it offers no creation.
    joining = <><p role="alert">Your character could not be loaded. Please retry before creating a gladiator.</p>
      <button type="button" className={styles.retry} onClick={retry}>Retry owner load</button></>;
  } else if (viewer === 'no-gladiator') {
    joining = <div className={styles.join}>
      <p>You’re signed in. Create your gladiator to join; the camp keeps running while you choose.</p>
      <button type="button" className={styles.create} onClick={onCreate}>Create your gladiator</button>
    </div>;
  } else joining = <p role="status">Loading your gladiator…</p>;
  return (
    <section className={styles.summary} aria-label="Your gladiator">
      <p className="eyebrow">YOUR GLADIATOR</p>
      <h2 className={styles.name}>A legend awaits</h2>
      <p className={styles.class}>One fighter. Your choices.</p>
      {joining}
    </section>
  );
}
