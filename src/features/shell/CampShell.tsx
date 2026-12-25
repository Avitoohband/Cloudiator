'use client';

// The game screen (spec "Full-screen camp"): the camp fills the window, and everything else floats on it. A hidden rail
// on the left edge (or the right or bottom one, by the Settings choice) opens one menu at a time, beside it (a bottom sheet on touch); the corner chip sits top right. The
// shell owns the shared game state (`useGameState`), the scene bridge and the menus' contents, which are the existing
// panels, re-housed. Keyboard: the first Tab reaches the skip link and the next one the rail's first icon, which reveals
// the rail (Task 23.5: the shell no longer takes the first Tab); Escape closes the open menu and returns the focus to its
// icon. Menus render outside the camp view's element, so its keys never see their typing. The focus is never left on
// <body>: a control that leaves the page gives it to the nearest panel or control (`useFocusRescue`, Task 23.5).
//
// Task 13.6, visitors and joining: anyone watches the camp and its public menus; the chip starts Google sign-in. Signed in
// without a gladiator, the "Create your gladiator" dialog opens over the running camp (`useJoining`). When the viewer
// stops being a player (sign-out, expiry, another account), a private menu that is open closes. A cancelled or failed
// sign-in comes back as `?signin=cancelled|failed` (plan Decision 6): the shell shows a short message and removes it.
//
// Task 13.7: clicks on gladiators and merchants' stalls in the camp (`useCampClicks`) open profile cards and the shops; the
// Gladiators list and the standings open the same cards. Escape closes the card first when it has the focus or no menu
// is open. Results lists the recent results.
//
// Task 13.8: replays and expeditions open as full-screen scenes over the running camp (`SceneOverlay`), each a history
// entry on the camp's route (`?view=…`, plan Decision 4, `useSceneHistory`). The bridge carries them: `view-replay` and
// `view-expedition` open one (the Arena card's Watch replay, the Gladiators list's away rows), `return-camp` closes it
// (the scene's "Back to camp"); Results opens each result by its kind. The camp pauses beneath a scene, which covers it
// (Task 23.4, C8), and goes on from the shared clock's time when the scene closes. A scene opened from a menu names it (`from`, Arena
// replays Task 3): its Back button says so, and when the scene closes and that menu is not open (a reload, a link), the shell opens it.
// Arena replays Task 4: Results opens on My bouts for a player, one list store per reader and owner (a new account never sees the last
// one's bouts). Its tab and chip are the shell's state, reset to My bouts and All when the owner changes, and the origin rule sets them:
// a row of Everyone goes back to Everyone, a My bouts row to My bouts under its chip (`bouts-won` → Won).
//
// Task 18.3: the 💰 Marketplace reads the public offers for anyone; only a player gets the command gateway to trade.
//
// Patch A item 2: a new player is announced. One banner in its own slot (`ArrivalSlot`), for every viewer, once the viewer is known
// (the newcomer's own player is welcomed instead of announced) and while no scene covers the camp; Find is the Gladiators list's.
// The slot is always first in the column the notices share under the chip, one place in the page, so the banner is never remounted (its 15 s,
// a fade and the focus in it survive): CSS takes it out of the column into the top row when the chip leaves room for it beside
// (`bannerPlace`, the chip's width measured, `data-stacked`); in a window where the column reaches over an open menu panel it waits for the
// panel to close.
//
// Patch A item 3: the away button. While the player's own gladiator is on an expedition (and for the slot after it) a pill at the bottom of
// the camp (beside ☰ on a phone) says where it is and opens the live view, or offers the whole trip once it is back (`AwayButton`,
// `useAwayTrip`, `away-trip.ts`). Like the arrival banner it is not mounted while a scene covers the camp; unlike it, it is the player's own
// (nothing is read for a visitor). The scene it opens gives the focus back to it when the camp returns.
//
// 2.0.6 Task 16: your gladiator is always one tap away. While it is in the camp or resting at home, the same pill stays at the bottom (`CampBar`,
// `camp-bar.ts`): ◎ Find moves the camera to it and shows the "You" mark (a gold ring and a tag, 5 seconds), Open home opens the Home menu. A finished
// trip or bout, the raid's live bar and the Save Prince Tavin invitation share its place in one stack (`awayStack`: they sit above it, 8 px apart), which
// hides exactly where the away button always hid. Task 21: the party bar (`PartyBar`, `party-bar.ts`: the newest dungeon invite not put off, else party news)
// tops the stack, and waits while the party window is open. The mark also shows once per page load, the first time the camp is in view with nothing over it.
//
// Patch 1.9 Task 18: practice fights. My gladiator's ⚔ Practice fight opens the dummy dialog, and ⚔ Fight shows the fight over the camp like a
// scene, with one history entry of its own and the camp paused beneath (`usePractice`: the state, kept here so Change dummy reopens the dialog
// as it was). Nothing is sent or saved. Like a scene, a practice fight holds back the arrival banner and the away button until the camp is back
// (Task 19). Task 19: a player's profile cards offer ⚔ Spar a copy, which starts a spar at once.
//
// 2.0.4 part 3 (Decisions 1 and 2): an open menu is a framed window (`data-menu-window`) under the corner chip, over a veil that closes it
// like a camp click; in the pointer layout the window holds its own rail and the edge rail is not rendered while a menu is open, so the page
// has one "Game menus" at a time. In the chooser layout (no hover, or 700 px or less) there is no rail: ☰ (and an open menu's "☰ Menu")
// opens the Menu chooser, and the menus are sheets.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { CommandResult, DailyRewardValue, EscalateFeedbackValue, FindFoxCommand, FindFoxValue, Phase, ReportPetCommand, ReportPetValue, SendFeedbackValue, WearTitleValue } from '@contracts/commands';
import { petWordsFor } from '../../lib/api/pets';
import type { DailyRewardActions, GiftSeasonRequest } from '../daily-reward/DailyRewardButton';
import { usePresentOwnerLevel } from '../audio/use-owner-sound';
import type { PublicActivitySummary } from '@contracts/events';
import type { OwnerState } from '@contracts/reads';
import type { DungeonPartyInvite } from '@contracts/parties';
import { createLiveGateway, type GameGateway } from '../../lib/api/gateway';
import type { LooksSample } from '../../lib/api/fixture-gateway';
import { useGameState } from '../character/useGameState';
import { CharacterPanel, COSMETICS_SECTION, GLADIATOR_SECTIONS, PLAN_SECTION } from '../character/CharacterPanel';
import { findTarget, type FindTarget } from '../character/find-gladiator';
import { saveLooks, skinRefundTransition, withOwnerLooks } from '../character/looks';
import { receiptRows } from '../messages/receipts';
import { supporterOrder } from '../../lib/api/crossovers';
import { useCrossovers } from '../events/useCrossovers';
import { ownRestingText, settledActivity } from '../character/activity-status';
import { campViewReason } from '../character/actor-text';
import { CreateCharacter } from '../character/CreateCharacter';
import { ChangeLookDialog } from '../character/ChangeLookDialog';
import { lookSavedLine } from '../character/look-change';
import { RosterPanel, type Roster } from '../character/RosterPanel';
import { TitlePicker } from '../titles/TitlePicker';
import { RolePicker } from '../roles/RolePicker';
import { isPveVersion, PVE_VERSION } from '@domain/pve-profile';
import { shownWornTitle, type WornAnswer } from '../titles/title-wear';
import { ArrivalBannerView, ArrivalSlot } from '../arrivals/ArrivalBanner';
import { useArrivals } from '../arrivals/useArrivals';
import { useBannerPlace } from '../arrivals/useBannerPlace';
import { ProfileLayer, type CompareProp } from '../character/ProfileCard';
import { OwnShowoff } from '../showoff/ShowoffCard';
import { ownBuild } from '../character/profile-card';
import { SchedulePanel, type ScheduleGoRequest } from '../schedule/SchedulePanel';
import { ActivitiesPanel } from '../activities/ActivitiesPanel';
import { goTarget, type ActivityRow } from '../activities/activities';
import { RaidRewards } from '../raids/RaidRewards';
import { useRaidRead } from '../raids/useRaidRead';
import { QUEST_NAME, raidName, raidSite } from '../raids/raid-state';
import type { RaidResultSummary } from '@contracts/raids';
import { activityCosts, autoPotionsOf, calendarChoiceAvailable, forecastCalendar, partVerdicts } from '../schedule/rest-stamina';
import { nextSlotNotice, restingNowPopup } from '../schedule/stamina-text';
import { useRunningRest } from '../schedule/use-running-rest';
import { useMinuteNow } from '../schedule/use-minute-now';
import { useRotations } from '../schedule/use-rotations';
import { DungeonPartyPanel, type PartyEntry } from '../dungeon/DungeonPartyPanel';
import { PartyBar, PartyBarSaid, usePartyBar } from '../dungeon/PartyBar';
import { rosterEntry } from '../schedule/party-entries';
import { partyMark, useDungeonParties } from '../dungeon/useDungeonParties';
import { InventoryPanel } from '../inventory/InventoryPanel';
import { clearPayPalReturn, readPayPalReturn } from '../supporter/paypal-return';
import { coalescedRead, type PayPalReturn } from '../supporter/useCheckout';
import { supporterReadKey } from '../supporter/supporter-text';
import type { ShopTab } from '../supporter/shop-tabs';
import { VisitorSeasonShop } from '../season-pass/SeasonPassShop';
import { useSeasonPass } from '../season-pass/useSeasonPass';
import { MarketPanel } from '../market/MarketPanel';
import { ArenaMenu } from '../arena/ArenaMenu';
import type { ArenaSample } from '../arena/ArenaPanel';
import { TournamentPanel, type TournamentSample } from '../tournaments/TournamentPanel';
import { titleLookupOf } from '../titles/title-text';
import { ResultsPanel } from '../results/ResultsPanel';
import { FIRST_RESULTS, choiceFor, choiceOwner, choose, type ResultsChoice } from '../results/results-choice';
import { createBoutsStore, type BoutsStore } from '../bouts/bouts-store';
import type { BoutFilter, MyBout } from '../../lib/api/reads';
import { replayKept } from '../../lib/replay-retention';
import { messagesRequestFor, type MessagesRequest, type MessagingActions } from '../messages/messages';
import type { NoticeTitles } from '../messages/TitleNotices';
import { GameViewport } from '../../game/GameViewport';
import type { TalkInsets } from '../../game/TalkBubble';
import type { DisplayClock } from '../../game/display-clock';
import { NO_SEASONAL_THEME, SEASONAL_CALENDAR, watchSeasonalTheme, type SeasonalTheme } from '../../game/seasonal';
import { appearancesOf } from '../../game/replay-looks';
import { useClockMode } from '../../lib/clock-setting';
import { PATCH, noticeFor } from '../../lib/patch';
import { RULES_V1 } from '@domain/rules-v1';
import { hasV2Economy } from '@domain/rules';
import type { Rules } from '@domain/types';
import { createSceneBridge, type ArenaFightSummary } from '../../game/bridge';
import { isClick } from '../../game/camera';
import { CornerChip } from './CornerChip';
import { PromoWelcome } from '../promo/PromoWelcome';
import { promoWelcomeBlocked, usePromoWelcome } from '../promo/usePromoWelcome';
import { WelcomeGiftCard } from '../welcome-gift/WelcomeGiftCard';
import { useWelcomeGift } from '../welcome-gift/useWelcomeGift';
import { GiftCard } from '../gifts/GiftCard';
import { useGifts } from '../gifts/useGifts';
import type { PromoSource } from '../promo/source';
import { MenuRail } from './MenuRail';
import { MenuChooser } from './MenuChooser';
import { WindowRail } from './WindowRail';
import { headerFacts } from './window-header';
import { useChooserLayout } from '../paging/useCompactLayout';
import { SettingsPanel } from './SettingsPanel';
import { setSeasonalDecorations, useSeasonalDecorations } from './seasonal-preference';
import type { FeedbackActions } from '../messages/feedback';
import { DEFAULT_MENU_PREFS, useLabelPrefs, useMenuPrefs } from './menu-prefs';
import { MenuSurface } from './MenuSurface';
import { PatchNotice, reloadPage } from './PatchNotice';
import { BugNotice } from './BugNotice';
import { dismissNotice, noticeToShow, readDismissedNotices } from './notices';
import { StaminaNotice } from './StaminaNotice';
import { OwnerStaminaNotices } from './OwnerStaminaNotices';
import { STAMINA_DISMISSED_KEY, dismissSlot, pruneDismissedSlots, readDismissedSlots, type NoticeKind } from './stamina-dismissals';
import { modalOpen, useModalOpen } from './modal';
import { AwaySummaryDialog, type AwaySummaryAction } from '../away-summary/AwaySummaryDialog';
import { writeAwaySeen } from '../away-summary/away-seen';
import { useAwaySummary } from '../away-summary/useAwaySummary';
import { PerfOverlay, perfPhaseOf } from './PerfOverlay';
import { PAGED_MENUS, menusFor, originMenu, type MenuId } from './menus';
import { COMPACT_QUERY, railReducer, railVisible, type RailEvent, type RailState } from './rail-reveal';
import { SceneOverlay } from './SceneOverlay';
import {
  boutFilterOf, boutsFrom, historyOriginOf, sceneForResult, sceneFromOf, sceneKeyOf, withHistoryOrigin, type HistoryOrigin, type SceneAddress, type SceneFrom, type SceneView,
} from './scene-url';
import { AwayButton } from './AwayButton';
import { CampBar } from './CampBar';
import { campBar, nextActivityLabel } from './camp-bar';
import { actorDestination, useAwayTrip } from './useAwayTrip';
import { useCampClicks } from './useCampClicks';
import { CraterDialog } from '../camp/CraterDialog';
import { useFocusRescue } from './useFocusRescue';
import { useJoining } from './useJoining';
import { useSceneHistory } from './useSceneHistory';
import { useSoundScene } from '../audio/sound';
import { PracticeLayer, usePractice } from '../practice/usePractice';
import type { HomeNotice } from '@contracts/homes';
import { HomeGuestDialog } from '../homes/HomeGuestDialog';
import { HomeOwnerPanel } from '../homes/HomeOwnerPanel';
import { FriendsPanel, type FriendGateway } from '../friends/FriendsPanel';
import { SAVE_ERROR, socialError } from '../friends/friend-text';
import type { FriendCommandValue } from '@contracts/friends';
import { FriendSparScene } from '../friends/FriendSparScene';
import { useFriendsLayer, type FriendTab } from '../friends/useFriendsLayer';
import styles from './shell.module.css';

/** How a Google sign-in that did not complete came back (`AuthCallback`, plan Decision 6). */
export type SignInResult = 'cancelled' | 'failed';
const SIGN_IN_MESSAGES: Record<SignInResult, string> = {
  cancelled: 'Google sign-in was canceled. You can keep watching the camp.',
  failed: 'Google sign-in could not be completed. Please try again.',
};

type Sample = { activityId: string; label: string };
type Samples = { replays: readonly Sample[]; expeditions: readonly Sample[]; dungeons: readonly Sample[]; arena: readonly ArenaSample[]; tournaments: readonly TournamentSample[] };
/** No owner-only reads (a visitor, or before the reads load): the rested-instead pop-up asks nothing. */
const NO_OWNER_READS: Pick<GameGateway, 'rested'> = {};
const NO_ACTIVITY = { currentActivity: null };
const SLOT_MS_SHELL = RULES_V1.clock.slotMs;
const NO_SAMPLES: Samples = { replays: [], expeditions: [], dungeons: [], arena: [], tournaments: [] };

/**
 * Whether an element is rendered and not hidden (the touch row of icons hides while a sheet is open).
 * `checkVisibility` arrived in Safari 17.4, below the project's Safari 16.4 floor, so it is feature-detected.
 */
const shown = (element: HTMLElement | null): element is HTMLElement => !!element && (typeof element.checkVisibility === 'function'
  ? element.checkVisibility({ visibilityProperty: true })
  : element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden');

/** The shell's touch layout (the phone's short notice), kept up to date. */
const subscribeCompact = (onChange: () => void) => {
  const query = window.matchMedia?.(COMPACT_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
};
const readCompact = () => window.matchMedia?.(COMPACT_QUERY).matches ?? false;

/** Gives the keyboard back to the camp view (the menus hand the view to the camp). */
const focusCamp = () => document.querySelector<HTMLElement>('[data-camp-view] [role="application"]')?.focus({ preventScroll: true });
/**
 * Where the focus goes when the creation dialog that opened on its own is dismissed: the chip's "Create your gladiator",
 * which offers it again, else the camp view (Task 23.5 fix round 1: never <body>, the first screen of a new account).
 */
const focusOffer = () => {
  const offer = document.querySelector<HTMLElement>('[data-create-offer]');
  if (shown(offer)) offer.focus({ preventScroll: true });
  else focusCamp();
};

/** Where the focus goes when the change-look dialog closes: the Messages button that led to it (the native dialog gives it back there too), else the camp. */
const focusMessages = () => {
  const button = document.querySelector<HTMLElement>('[data-messages-button]');
  if (shown(button)) button.focus({ preventScroll: true });
  else focusCamp();
};

/** Where the focus goes when "Choose your title" closes: the Title button on My gladiator (the native dialog gives it back there too), else the camp. */
const focusTitleButton = () => {
  const button = document.querySelector<HTMLElement>('[data-title-button]');
  if (shown(button)) button.focus({ preventScroll: true });
  else focusCamp();
};

/** The fixture preview's schedule: the sample plan, read-only. */
function SchedulePreview({ owner }: { owner: OwnerState | null }) {
  return <>
    <div className="section-title"><div><p className="eyebrow">PLAN THE NEXT CHAPTER</p><h2>Regular schedule</h2></div><span className="tag">{owner ? 'Sample plan' : 'Awaiting character'}</span></div>
    <p className="muted">A morning of practice. An afternoon of adventure. An evening to recover.</p>
    <div className="schedule-grid">{(['morning', 'afternoon', 'evening'] as Phase[]).map((phase, index) => {
      const choice = owner?.schedule[phase];
      const title = choice ? choice.kind === 'expedition' ? 'Expedition' : choice.kind : 'Awaiting character';
      return <article className={`schedule-slot slot-${index}`} key={phase}><span className="eyebrow">{phase}</span><h3>{title}</h3>
        <p>{choice?.kind === 'expedition' ? 'Woodland Path' : choice?.kind === 'training' ? 'Practice yard' : choice?.kind === 'rest' ? 'Recover stamina' : 'Create your gladiator to begin'}</p>
        <span className="slot-duration">80-minute slot</span></article>;
    })}</div>
    <p className="panel-notice">This preview cannot save schedule changes.</p>
  </>;
}

/**
 * A fixture sample as a link to its scene over the camp (spec "Scenes", Task 13.8 fix round 1): a plain click opens the
 * scene in place; a modified click (a new tab or window) follows the link, which opens the same scene over a new camp.
 */
function SampleLink({ view, label, onOpen }: { view: Exclude<SceneView, { kind: 'bout' }>; label: string; onOpen(view: SceneView): void }) {
  const href = view.kind === 'dungeon' ? `/dungeon/?mode=fixture&activity=${encodeURIComponent(view.activityId)}`
    : `?mode=fixture&view=${view.kind}&activity=${encodeURIComponent(view.activityId)}${view.from ? `&from=${view.from}` : ''}`;
  return <a href={href} onClick={event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpen(view);
  }}>{label}</a>;
}

/** Results: the recent results (a player's My bouts first), and in fixture mode the sample replays and expeditions below them, opened as scenes. */
function ResultsMenu({ fixture, samples, previewFailed, reads, viewerId, clock, onWatch, onOpen, bouts, choice, onChoose, onWatchBout, rules, soundSeenThroughMs, raidResults }: {
  fixture: boolean; samples: Samples; previewFailed: boolean; reads: GameGateway | null; viewerId: string | null; clock: DisplayClock;
  onWatch(activityId: string, kind: PublicActivitySummary['resolvedKind'], origin?: 'rewards'): void;
  onOpen(view: SceneView): void;
  bouts: BoutsStore | null; choice: ResultsChoice; onChoose(next: Partial<Pick<ResultsChoice, 'view' | 'filter'>>): void;
  onWatchBout(bout: MyBout, filter: BoutFilter): void;
  rules: Rules;
  soundSeenThroughMs?: number;
  raidResults?: readonly RaidResultSummary[];
}) {
  // The sample rows sit in the Results menu, which stays open beneath the scene: Back says Results.
  const sample = (view: Exclude<SceneView, { kind: 'bout' }>): Exclude<SceneView, { kind: 'bout' }> => ({ ...view, from: 'results' });
  return <>
    {reads ? <ResultsPanel reads={reads} viewerId={viewerId} clock={clock} onWatch={onWatch} bouts={bouts} view={choice.view} onView={view => onChoose({ view })}
      filter={choice.filter} onFilter={filter => onChoose({ filter })} onWatchBout={onWatchBout} loadRewards={reads.notifications}
      loadRested={reads.rested ? ids => reads.rested!(ids) : undefined} loadDrank={reads.drank ? ids => reads.drank!(ids) : undefined} rules={rules} soundSeenThroughMs={soundSeenThroughMs} />
      : <p role="status">{previewFailed ? 'The fixture preview could not be loaded.' : 'Loading local preview…'}</p>}
    {choice.view === 'rewards' && viewerId && raidResults && <RaidRewards results={raidResults} now={clock.now()}
      onWatch={activityId => onOpen({ kind: 'raid', activityId, play: 'trip', from: 'rewards' })} />}
    {fixture && samples.replays.length > 0 && <nav className="sample-replays" aria-label="Sample replays">
      <p className="eyebrow">SAMPLE REPLAYS</p>
      <ul>{samples.replays.map(r => <li key={r.activityId}><SampleLink view={sample({ kind: 'replay', activityId: r.activityId })} label={r.label} onOpen={onOpen} /></li>)}</ul>
    </nav>}
    {fixture && samples.expeditions.length > 0 && <nav className="sample-replays" aria-label="Sample expeditions">
      <p className="eyebrow">SAMPLE EXPEDITIONS</p>
      <ul>{samples.expeditions.map(e => <li key={e.activityId}><SampleLink view={sample({ kind: 'expedition', activityId: e.activityId })} label={e.label} onOpen={onOpen} /></li>)}</ul>
    </nav>}
    {fixture && samples.dungeons.length > 0 && <nav className="sample-replays" aria-label="Sample dungeons">
      <p className="eyebrow">SAMPLE DUNGEONS</p>
      <ul>{samples.dungeons.map(run => <li key={run.activityId}><SampleLink view={sample({ kind: 'dungeon', activityId: run.activityId })} label={run.label} onOpen={onOpen} /></li>)}</ul>
    </nav>}
  </>;
}

export function CampShell({ fixture, previewAs, previewResting = false, previewAway, previewBag, previewRules, previewLooks, fixtureRefused = false, signInResult = null, scene = null, perf = false, deepLink = false, promoSource = null }: {
  fixture: boolean;
  deepLink?: boolean;
  previewAs?: 'visitor' | 'player';
  /** `?as=resting` (fixture mode only): the player's gladiator rests at home (Task 23.9). */
  previewResting?: boolean;
  previewAway?: 'big' | 'small' | 'empty';
  /** `?bag=demo` (fixture mode only): Aster gets 18 extra items in her bag. */
  previewBag?: 'demo';
  /** `?rules=v3` (fixture mode only, 2.0): the preview under rules v3. */
  previewRules?: 'v3' | 'v4';
  /** `?looks=supporter|arena|none|camp-dog` (fixture mode only): equipped public Looks on Aster. */
  previewLooks?: LooksSample;
  /** `?mode=fixture` was asked for in a build without the preview: say so over the live camp. */
  fixtureRefused?: boolean;
  /** `?signin=`: a Google sign-in that was cancelled or failed has returned to the camp. */
  signInResult?: SignInResult | null;
  /** `?view=replay|expedition&activity=…`: the scene over the camp (plan Decision 4). */
  scene?: SceneAddress | null;
  /** `?perf=1`: the opt-in frame-rate overlay (plan Decision 2, Task 23.4); never shown without it. */
  perf?: boolean;
  promoSource?: PromoSource | null;
}) {
  const [initialScene] = useState(scene);
  const [bridge] = useState(createSceneBridge);
  const [gateway] = useState(createLiveGateway);
  const [previewError, setPreviewError] = useState(false);
  const [samples, setSamples] = useState<Samples>(NO_SAMPLES);
  const [fixtureReads, setFixtureReads] = useState<GameGateway | null>(null);

  useEffect(() => {
    let active = true;
    // The inlined build flag (as the replay and expedition pages guard it) lets a production export drop the fixture
    // gateway's chunk and its sample data; the prop alone would keep it (final review Minor 4).
    if (process.env.NEXT_PUBLIC_FIXTURE_ENABLED === 'true' && fixture) {
      import('../../lib/api/fixture-gateway')
        .then(({ createFixtureGateway, FIXTURE_REPLAYS, FIXTURE_EXPEDITIONS, FIXTURE_DUNGEONS, FIXTURE_ARENA, FIXTURE_TOURNAMENTS }) => {
          if (!active) return;
          setSamples({ replays: FIXTURE_REPLAYS, expeditions: FIXTURE_EXPEDITIONS, dungeons: FIXTURE_DUNGEONS, arena: FIXTURE_ARENA, tournaments: FIXTURE_TOURNAMENTS });
          setFixtureReads(createFixtureGateway({ resting: previewResting, bag: previewBag, away: previewAway, rules: previewRules, looks: previewLooks }));
        })
        .catch(() => { if (active) setPreviewError(true); });
    }
    return () => { active = false; };
  }, [fixture, previewResting, previewAway, previewBag, previewRules, previewLooks]);

  const reads = fixture ? fixtureReads : gateway;
  // 2.0.7: a pet's Report in camp (the same gateway the camp reads with, so the fixture preview answers its samples).
  const reportPet = useCallback((command: ReportPetCommand) => reads ? reads.command<ReportPetValue>(command) : Promise.resolve({ ok: false, code: 'unavailable' } as const),
    [reads]);
  // One sync controller, display clock and owner state for the camp and every menu (the fixture gateway once loaded).
  const game = useGameState(reads, { fixture, previewAs });
  const { owner, world: publicWorld, clock, viewer } = game;
  // 2.0.7 Task 13: a signed-in player's find of the fox (the camp sends it once a day); a found prize shows in the owner's gold and bag.
  const { refreshOwner: refreshFoxOwner } = game;
  const findFox = useCallback(async (command: FindFoxCommand) => {
    const result: CommandResult<FindFoxValue> = reads ? await reads.command<FindFoxValue>(command) : { ok: false, code: 'unavailable' };
    if (result.ok) void refreshFoxOwner();
    return result;
  }, [reads, refreshFoxOwner]);
  const seasonalEnabled = useSeasonalDecorations();
  const [seasonalTheme, setSeasonalTheme] = useState<SeasonalTheme | null>(null);
  useEffect(() => watchSeasonalTheme(SEASONAL_CALENDAR, clock, document, setSeasonalTheme), [clock]);
  const ownerId = owner?.gladiatorId ?? null;
  const world = useMemo(() => withOwnerLooks(publicWorld, owner), [publicWorld, owner]);
  const lastWornSkin = useRef<Parameters<typeof skinRefundTransition>[0]>(null);
  const [skinRefundNotice, setSkinRefundNotice] = useState<string | null>(null);
  useEffect(() => {
    const previous = lastWornSkin.current;
    if (skinRefundTransition(previous, owner)) {
      setSkinRefundNotice(ownerId);
    } else if (previous?.gladiatorId !== ownerId || owner?.looks?.skin) {
      setSkinRefundNotice(null);
    }
    lastWornSkin.current = ownerId ? { gladiatorId: ownerId, skin: owner?.looks?.skin ?? null } : null;
  }, [owner, ownerId]);
  const skinRefunded = skinRefundNotice !== null && skinRefundNotice === ownerId;
  // The owner's league now (Task 16 fix round 1: the season-end notice shows while its gladiator fights in the league it moved down to).
  const ownLeague = owner?.progression.league ?? null;
  // Saved appearance can fill in while a replay waits for the fighters' current skins.
  const knownLooks = useMemo(() => appearancesOf(world?.actors), [world]);
  // The titles those actors wear now: the brackets show them under the entrants' names.
  const worldTitles = useMemo(() => titleLookupOf(world?.actors), [world]);
  // The display time the owner's resting line shows its return against (Task 23.10): it follows the shared clock by the minute.
  const nowMs = useMinuteNow(clock);
  const clockMode = useClockMode();
  // My bouts' lists: one store per reader and owner, a player's only (a visitor, or an account without a gladiator, sees Everyone alone).
  const boutsOwner = viewer === 'player' ? owner?.gladiatorId ?? null : null;
  const bouts = useMemo(() => (reads && boutsOwner ? createBoutsStore(reads) : null), [reads, boutsOwner]);
  // The Results tab and chip (`results-choice.ts`): My bouts and All for each owner until changed; another owner (or none) starts there
  // again. A choice made while the viewer loads (Back from a scene right after a reload) waits for the first owner that loads (fix round 1).
  const choiceKey = choiceOwner(viewer, owner?.gladiatorId);
  // Auth identity can change while both gladiator reads are still loading. Only the initial unknown session may adopt an account.
  const requestAccount = fixture ? (previewAs === 'visitor' ? null : 'fixture')
    : game.session.status === 'loading' ? undefined : game.session.status === 'signed-in' ? game.session.userId : null;
  const homeGateway = !fixture && viewer === 'player' && owner && typeof requestAccount === 'string' && gateway.homeOwner && gateway.homeNotices && gateway.homeVisit
    ? gateway as GameGateway & Required<Pick<GameGateway, 'homeOwner' | 'homeNotices' | 'homeVisit'>> : null;
  const homeKey = homeGateway && owner ? requestAccount + ':' + owner.gladiatorId : null;
  const seasonScope = !fixture && requestAccount !== undefined ? requestAccount ?? 'visitor' : null;
  const season = useSeasonPass(seasonScope, gateway.seasonPass, nowMs, supporterReadKey(owner));
  const crossoverScope = !fixture && viewer === 'player' && owner && typeof requestAccount === 'string' && gateway.crossovers
    ? `${requestAccount}:${owner.gladiatorId}` : null;
  const crossoverInvalidation = JSON.stringify([supporterReadKey(owner), owner?.inbox?.unread, owner?.inbox?.newNotifications, owner?.progression.xp]);
  const crossovers = useCrossovers(crossoverScope, gateway.crossovers, clock, crossoverInvalidation);
  // The event skins Featured shows now (its event has not ended): only these are offered in Cosmetics to players who do not own them.
  const saleEvent = crossovers.read?.event;
  const looksOnSale = useMemo(() => new Set<string>(saleEvent && saleEvent.phase !== 'ended' ? saleEvent.offers.map(offer => offer.sku) : []), [saleEvent]);
  const menus = menusFor(viewer, { seasonalShop: season.pass?.phase === 'sale', homes: !!homeGateway });
  const [messagesRequest, setMessagesRequest] = useState<MessagesRequest | null>(null);
  const messageRequests = useRef(0);
  /** The result a Watch from Notifications opened (Task 31): the panel comes back on the page that holds it. */
  const watchedRow = useRef<string | null>(null);
  useEffect(() => {
    setMessagesRequest(request => messagesRequestFor(request, requestAccount, choiceKey));
  }, [requestAccount, choiceKey]);
  const currentMessagesRequest = messagesRequestFor(messagesRequest, requestAccount, choiceKey);
  const [resultsChoice, setResultsChoice] = useState<ResultsChoice>({ account: undefined, owner: undefined, ...FIRST_RESULTS });
  const results = choiceFor(resultsChoice, choiceKey, requestAccount);
  // Bind the account even while its owner loads; render rejects another account before cleanup can run.
  useEffect(() => { setResultsChoice(state => choiceFor(state, choiceKey, requestAccount)); }, [choiceKey, requestAccount]);
  const chooseResults = useCallback((next: Partial<Pick<ResultsChoice, 'view' | 'filter'>>) => setResultsChoice(state => choose(state, choiceKey, next, requestAccount)), [choiceKey, requestAccount]);

  const [rail, setRail] = useState<RailState>({ revealed: false, open: null });
  const send = useCallback((event: RailEvent) => setRail(state => railReducer(state, event)), []);
  // A menu the viewer no longer has (a player's menu after the session ends) is not shown, and is closed, so the rail
  // can slide away again (13.5 review).
  const open = rail.open !== null && menus.some(m => m.id === rail.open) ? rail.open : null;
  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; });
  const lost = rail.open !== null && open === null;
  useEffect(() => { if (lost) send('escape'); }, [lost, send]);
  const show = useCallback((id: MenuId) => { if (openRef.current !== id) send({ toggle: id }); }, [send]);
  // 2.0.4 part 3: the navigation (the pointer layout's rails, or the chooser layout's Menu chooser) and whether the chooser is open.
  const chooserLayout = useChooserLayout();
  const [chooserOpen, setChooserOpen] = useState(false);
  // Fix round 1: leaving the chooser layout closes the chooser, so it never opens by itself when the window narrows again.
  if (chooserOpen && !chooserLayout) setChooserOpen(false);
  const chooserShown = chooserOpen && chooserLayout;
  // The button that opened the chooser (☰, or an open sheet's "☰ Menu") takes the focus back when it closes; ☰ when that one is gone.
  // Fix round 1: only those buttons count. Safari does not focus a button on a click or a tap, so the focus may be on the body or the sheet
  // then; the focus goes to the open sheet's "☰ Menu" (☰ is hidden under a sheet), else ☰.
  const chooserOpener = useRef<HTMLElement | null>(null);
  const openChooser = useCallback(() => {
    const active = document.activeElement;
    chooserOpener.current = active instanceof HTMLElement && active.matches('[data-menu-burger], [data-menu-surface] button[aria-haspopup="dialog"][aria-label="Menu"]') ? active : null;
    setChooserOpen(true);
  }, []);
  const closeChooser = useCallback(() => {
    setChooserOpen(false);
    const opener = chooserOpener.current;
    chooserOpener.current = null;
    const sheetMenu = document.querySelector<HTMLElement>('[data-menu-surface]:not([hidden]) button[aria-haspopup="dialog"][aria-label="Menu"]');
    [opener, sheetMenu, document.querySelector<HTMLElement>('[data-menu-burger]')].find(target => target?.isConnected && shown(target))?.focus({ preventScroll: true });
  }, []);

  const account = game.session.userId;
  const { ownerCreated } = game;
  const joined = useCallback((created: OwnerState) => {
    writeAwaySeen(created.gladiatorId, clock.synced() ? clock.now() : created.inbox.notificationsSeenMs);
    ownerCreated(created);
  }, [clock, ownerCreated]);
  const joining = useJoining({ viewer, account, fixture, ownerCreated: joined, show });

  // A sign-in that did not complete: keep its message, and take the parameter out of the address.
  const [signInNotice, setSignInNotice] = useState<SignInResult | null>(signInResult);
  useEffect(() => {
    if (!signInResult) return;
    setSignInNotice(signInResult);
    const url = new URL(window.location.href);
    url.searchParams.delete('signin');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [signInResult]);

  // Close a menu and give the focus back to its icon (the ☰ button when the touch row is hidden). Patch 2.0.2: Inventory and shops
  // opened by the rail's Shop button gives it back to Shop.
  const [focusBack, setFocusBack] = useState<MenuId | 'shop' | null>(null);
  const shopOpened = useRef(false);
  const close = useCallback((id: MenuId) => { send('escape'); setFocusBack(id === 'inventory' && shopOpened.current ? 'shop' : id); }, [send]);
  useEffect(() => {
    if (focusBack === null || rail.open !== null) return;
    const icon = document.querySelector<HTMLElement>(`[data-menu-icon="${focusBack}"]`);
    const target = shown(icon) ? icon : document.querySelector<HTMLElement>('[data-menu-burger]');
    target?.focus({ preventScroll: true });
    setFocusBack(null);
  }, [focusBack, rail.open]);

  // Find and Follow hand the view back to the camp: the menu closes and the camp view takes the keyboard.
  const handBack = useCallback(() => {
    send('camp-click');
    focusCamp();
  }, [send]);

  const { card, cardRef, openRow, openHistory, closeCard, shop, crater, closeCrater } = useCampClicks({ bridge, open, viewer, world, show, focusCamp });
  const socialGateway = !fixture && viewer === 'player' && owner && typeof requestAccount === 'string' &&
    gateway.friends && gateway.friendProfile && gateway.sparReplay
    ? gateway as FriendGateway & Required<Pick<GameGateway, 'friendProfile'>> : null;
  const liveOwner = !fixture && viewer === 'player' && owner && typeof requestAccount === 'string'
    ? `${requestAccount}:${owner.gladiatorId}` : null;
  const partyOwner = hasV2Economy(game.rules) ? liveOwner : null;
  const { read: partyRead, refresh: refreshParties } = useDungeonParties(partyOwner, gateway.dungeonParties, open === 'schedule', game.slotIndex);
  const raidOwner = game.rules.version === 'v4' ? liveOwner : null;
  const questLevel = !!owner && owner.progression.level >= 27;
  const raids = useRaidRead(raidOwner, gateway.raids, game.slotIndex, open === 'schedule' || open === 'results', questLevel);
  const livingRaid = raids.read?.activeActivityId ?? (owner?.currentActivity?.kind === 'raid' && owner.currentActivity.status === 'active'
    ? owner.currentActivity.id : null);
  const rotationOwner = game.rules.version === 'v4' && owner?.rotationVersion !== undefined ? liveOwner : null;
  const rotations = useRotations(rotationOwner, gateway.readRotations, game.slotIndex, game.publishedSlotIndex,
    owner?.scheduleVersion, owner?.rotationVersion, owner?.progression.level, open === 'schedule');
  /** The party the calendar and the raids were last read for (`partyMark`), per owner: null until the first party read. */
  const calendarParty = useRef<{ owner: string; mark: string } | null>(null);
  const refreshPartyAndCalendar = useCallback(async () => {
    const [party] = await Promise.all([refreshParties().then(read => {
      if (read && partyOwner) calendarParty.current = { owner: partyOwner, mark: partyMark(read) };
      return read;
    }), rotations.refresh(), raids.refresh()]);
    return party;
  }, [refreshParties, partyOwner, rotations.refresh, raids.refresh]);
  // 2.0.6 final wave: a party that changed with the poll (a friend joined, the leader cancelled) changed the calendar and the raid booking too, so
  // they are read again: the camp bar, Day plans and the locked card then agree with the party window. A player's own command has already read them.
  useEffect(() => {
    if (!partyRead || !partyOwner) return;
    const before = calendarParty.current, mark = partyMark(partyRead);
    calendarParty.current = { owner: partyOwner, mark };
    if (before?.owner !== partyOwner || before.mark === mark) return;
    void rotations.refresh();
    if (raids.read) void raids.refresh();
  }, [partyRead, partyOwner, rotations.refresh, raids.refresh, raids.read]);
  const rolesOwner = gateway.readPveRoles && isPveVersion(PVE_VERSION, game.rules.version) ? liveOwner : null;
  const [roleRequest, setRoleRequest] = useState<{ owner: string; opener: HTMLElement } | null>(null);
  const rolesOpen = rolesOwner !== null && roleRequest?.owner === rolesOwner;
  const openRoles = useCallback((opener: HTMLElement) => {
    if (rolesOwner) setRoleRequest({ owner: rolesOwner, opener });
  }, [rolesOwner]);
  const closeRoles = useCallback(() => {
    setRoleRequest(null);
    requestAnimationFrame(() => {
      const opener = roleRequest?.opener;
      if (opener && shown(opener)) opener.focus({ preventScroll: true });
      else focusCamp();
    });
  }, [roleRequest]);
  useEffect(() => {
    if (roleRequest && !rolesOpen) setRoleRequest(null);
  }, [roleRequest, rolesOpen]);
  const [partyRequest, setPartyRequest] = useState<{ owner: string; serial: number; entry: PartyEntry } | null>(null);
  const [partyCovers, setPartyCovers] = useState(false);
  const [partyShows, setPartyShows] = useState(false);
  const partySerial = useRef(0);
  const partyOpener = useRef<HTMLElement | null>(null);
  const partyOpen = open === 'schedule' && partyRequest?.owner === partyOwner ? partyRequest : null;
  const openParty = useCallback((entry: PartyEntry, opener: HTMLElement | null = null) => {
    if (!partyOwner) return;
    partyOpener.current = opener;
    setPartyCovers(false);
    setPartyRequest({ owner: partyOwner, serial: ++partySerial.current, entry });
  }, [partyOwner]);
  const closeParty = useCallback(() => {
    const opener = partyOpener.current;
    partyOpener.current = null;
    setPartyCovers(false);
    setPartyRequest(null);
    requestAnimationFrame(() => {
      const schedule = document.querySelector<HTMLElement>('[data-menu-surface="schedule"]');
      (opener?.isConnected ? opener : schedule?.querySelector<HTMLElement>('[data-party-trigger]') ?? schedule)?.focus({ preventScroll: true });
    });
  }, []);
  useEffect(() => {
    if (partyRequest && !partyOpen) {
      partyOpener.current = null;
      setPartyRequest(null);
      setPartyCovers(false);
    }
  }, [partyRequest, partyOpen]);
  // The one way an invite opens (Messages and the party bar): the Schedule with the invite's window over it.
  const openInvite = useCallback((invite: DungeonPartyInvite) => { closeCard(false); show('schedule'); openParty({ kind: 'invite', invite }); }, [closeCard, show, openParty]);
  const focusFriendsEntry = useCallback(() => {
    requestAnimationFrame(() => {
      const entry = document.querySelector<HTMLElement>('[data-friends-entry]');
      if (entry && shown(entry)) entry.focus({ preventScroll: true });
    });
  }, []);
  const friends = useFriendsLayer(socialGateway ? `${requestAccount}:${owner?.gladiatorId}` : null, focusFriendsEntry);
  const friendsOpen = open === 'gladiators' && friends.view !== null;
  const openFriends = useCallback((tab: FriendTab = 'friends', rowId?: string, watch?: boolean, restore?: () => void) => {
    closeCard(false);
    show('gladiators');
    friends.open(tab, rowId, watch, restore);
  }, [closeCard, show, friends.open]);
  const [homeOverflow, setHomeOverflow] = useState<{ slotIndex: number; actorIds: string[] } | null>(null);
  const [homeRequest, setHomeRequest] = useState<{ key: string; notice: HomeNotice } | null>(null);
  const shownHomeRequest = homeRequest?.key === homeKey ? homeRequest : null;
  useEffect(() => bridge.on('home-rest-overflow', setHomeOverflow), [bridge]);
  useEffect(() => bridge.on('open-home', () => {
    if (homeGateway) { closeCard(false); show('home'); }
  }), [bridge, closeCard, show, homeGateway]);
  const closeHomeVisit = useCallback((restore: boolean) => {
    setHomeRequest(null);
    if (restore && shownHomeRequest) {
      setMessagesRequest({ tab: 'notifications', n: ++messageRequests.current, account: requestAccount, owner: choiceKey, row: 'home:' + shownHomeRequest.notice.id });
    } else focusMessages();
  }, [shownHomeRequest, requestAccount, choiceKey]);
  const [friendsCover, setFriendsCover] = useState(false);
  const closeFriends = friends.close;
  const dismissFriends = friends.dismiss;
  useEffect(() => { if (open !== 'gladiators') dismissFriends(); }, [open, dismissFriends]);
  const profileRequestFocus = useRef<{ gladiatorId: string; requestId: string } | null>(null);
  const [inventorySection, setInventorySection] = useState<'inventory' | 'supporter'>('inventory');
  const [supporterMerchant, setSupporterMerchant] = useState<number | undefined>(undefined);
  const [inventoryRequest, setInventoryRequest] = useState(0);
  /** Patch 2.0.2: the Supporter shop's page the next request opens (a shortcut's page, else Featured). */
  const [supporterTab, setSupporterTab] = useState<ShopTab>('featured');
  const [seasonShopFocus, setSeasonShopFocus] = useState(false);
  const [seasonGift, setSeasonGift] = useState<GiftSeasonRequest | null>(null);
  /** 2.0.3: a request to show My gladiator › Cosmetics (the gift menu's line, a coupon line, an event), cleared once shown. */
  const [cosmeticsRequest, setCosmeticsRequest] = useState(0);
  const seasonRequests = useRef(0);
  const [paymentReturn, setPaymentReturn] = useState<{ reference: PayPalReturn; account: typeof requestAccount } | null>(null);
  const openedPayment = useRef<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search), reference = readPayPalReturn(params);
    if (params.has('supporter')) clearPayPalReturn();
    if (reference) setPaymentReturn({ reference, account: undefined });
    if (!reference && params.has('season-pass')) setSeasonGift({ id: ++seasonRequests.current, from: 'link' });
  }, []);
  const openSupporter = useCallback((seasonal = false, tab: ShopTab = 'featured') => {
    setSeasonShopFocus(seasonal); setSupporterTab(tab); setSupporterMerchant(shop?.request); setInventorySection('supporter'); setInventoryRequest(n => n + 1); show('inventory');
  }, [show, shop?.request]);
  useEffect(() => { if (open !== 'inventory') shopOpened.current = false; }, [open]);
  const openShop = useCallback(() => { openSupporter(false, 'featured'); shopOpened.current = true; }, [openSupporter]);
  const openSeasonShop = useCallback(() => { openSupporter(true); void season.refresh(); }, [openSupporter, season.refresh]);
  const openSeasonGift = useCallback(() => {
    setSeasonShopFocus(false);
    // Leaving the menus for the Season pass puts the rail away too ('escape' keeps it out for its icon; 2.0.2 film fix).
    send('camp-click');
    setSeasonGift({ id: ++seasonRequests.current, from: 'shop' });
    void season.refresh();
  }, [send, season.refresh]);
  const sectionRequestHandled = useCallback((request: number) => { if (request === inventoryRequest) setInventorySection('inventory'); }, [inventoryRequest]);
  const returnHandled = useCallback((orderId: string) => {
    setPaymentReturn(current => current?.reference.orderId === orderId ? null : current);
  }, []);
  useEffect(() => {
    if (!paymentReturn || !owner || viewer !== 'player') return;
    if (paymentReturn.account !== undefined && paymentReturn.account !== requestAccount) { setPaymentReturn(null); return; }
    if (openedPayment.current === paymentReturn.reference.orderId) return;
    openedPayment.current = paymentReturn.reference.orderId;
    setPaymentReturn(current => current ? { ...current, account: requestAccount } : null);
    openSupporter();
  }, [paymentReturn, owner, viewer, requestAccount, openSupporter]);
  const shownPaymentReturn = paymentReturn && (paymentReturn.account === undefined || paymentReturn.account === requestAccount) ? paymentReturn.reference : null;
  // Patch 1.9 Task 27 fix round 1: the names of the gladiators whose History opened a scene this session, for the scene's back button.
  const historyNames = useRef(new Map<string, string>());
  const historyName = useCallback((gladiatorId: string) => historyNames.current.get(gladiatorId) ?? null, []);
  // Task 21 fix round 1: a card that no side of the open panel holds replaces it (ProfileLayer's `onCover`): the panel is hidden
  // and inert while the card is open, and back the moment the card closes.
  const [cardCovers, setCardCovers] = useState(false);
  const covering = card !== null && cardCovers;

  // The scene's public facts the menus show, kept while they are closed.
  const [fights, setFights] = useState<readonly ArenaFightSummary[]>([]);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [following, setFollowing] = useState<string | null>(null);
  useEffect(() => bridge.on('arena-fights', ({ fights: next }) => setFights(next)), [bridge]);
  useEffect(() => bridge.on('roster', next => setRoster(next)), [bridge]);
  useEffect(() => bridge.on('follow-character', ({ gladiatorId }) => setFollowing(gladiatorId)), [bridge]);
  // A click on an Arena entrant (or a ring-fight button) opens its card in the Arena menu.
  useEffect(() => bridge.on('open-arena', () => setRail(state => (state.open === 'arena' ? state : railReducer(state, { toggle: 'arena' })))), [bridge]);

  // Escape closes the profile card when it has the focus or no menu is open, and otherwise the open menu (a native dialog
  // inside a panel, such as a discard confirmation, handles its own). It stands down while a modal dialog is open (the
  // creation dialog, a discard confirmation): the page behind it is inert, and the dialog owns Escape (13.6 review I1).
  // Tab is the browser's: the first one reaches the skip link (Task 23.5, C19), and focusing a rail icon reveals the rail.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (modalOpen()) return;
      if (event.key === 'Escape') {
        const current = openRef.current;
        if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('dialog'))) return;
        if (cardRef.current && (!current || (event.target instanceof Element && event.target.closest('[data-profile-card]')))) {
          event.preventDefault();
          closeCard(true);
          return;
        }
        if (!current) return;
        event.preventDefault();
        if (current === 'inventory' && seasonShopFocus) openSeasonGift();
        else close(current);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [close, closeCard, openSeasonGift, seasonShopFocus]);

  const shellRef = useRef<HTMLDivElement>(null);
  useFocusRescue(shellRef, focusCamp);

  // Practice fights (Task 18): the owner's; while one is shown the camp is paused beneath it, and its banner and away button wait, as under a scene.
  const practice = usePractice(viewer === 'player' ? owner : null, game.rules);
  // The same gateway read the replays use for current skins and dyes (the fixture preview's, once loaded).
  const readLooks = reads?.looks;
  const practiceLookReader = useMemo(() => readLooks ? (ids: readonly string[]) => readLooks(ids) : null, [readLooks]);
  const practising = practice.fight !== null;
  const viewingCamp = scene === null && !practising && friends.replay === null;
  useSoundScene(viewingCamp ? 'camp' : null);
  // Patch 1.9 Task 23c: ⇄ Compare with mine on a profile card. Its on/off lives here, not in the card (a card is re-created for each gladiator), so it
  // stays on while other cards open; it resets on reload and nothing is saved or sent. Offered to a player with a gladiator only, like ⚔ Spar a copy.
  const [comparing, setComparing] = useState(false);
  const compare = useMemo<CompareProp | undefined>(() => (viewer === 'player' && owner ? {
    mine: { name: owner.name, level: owner.progression.level, classId: owner.currentBuild.classId, build: ownBuild(owner) },
    on: comparing, onToggle: () => setComparing(on => !on),
  } : undefined), [viewer, owner, comparing]);

  // Scenes over the camp: a history entry each; the bridge opens and closes them.
  const { open: openScene, close: closeScene, replace: replaceScene } = useSceneHistory();
  const [deepRequest, setDeepRequest] = useState(0);
  const [raidRequest, setRaidRequest] = useState(0);
  // 2.0.9: Activities' Go. The request lives while the Schedule is open, so opening it later shows the schedule, not the picker again.
  const [goRequest, setGoRequest] = useState<ScheduleGoRequest | null>(null);
  const goRequests = useRef(0);
  useEffect(() => { if (open !== 'schedule') setGoRequest(null); }, [open]);
  function goTo(row: ActivityRow) {
    const target = goTarget(row, clock.now());
    if ('menu' in target) { show(target.menu); return; }
    setDeepRequest(0); setRaidRequest(0);
    setGoRequest({ id: ++goRequests.current, ...target });
    show('schedule');
  }
  const openedDeepLink = useRef(false);
  useEffect(() => {
    if (!deepLink || !owner || game.rules.version !== 'v4' || openedDeepLink.current) return;
    openedDeepLink.current = true;
    setDeepRequest(request => request + 1);
    show('schedule');
  }, [deepLink, owner, game.rules.version, show]);
  useEffect(() => bridge.on('view-replay', ({ activityId, stageId, from }) => openScene({ kind: 'replay', activityId, ...(stageId ? { stageId } : {}), ...(from ? { from } : {}) })),
    [bridge, openScene]);
  useEffect(() => bridge.on('view-expedition', ({ activityId, from }) => openScene({ kind: 'expedition', activityId, ...(from ? { from } : {}) })), [bridge, openScene]);
  useEffect(() => bridge.on('view-dungeon', ({ activityId, from }) => openScene({ kind: 'dungeon', activityId, ...(from ? { from } : {}) })), [bridge, openScene]);
  useEffect(() => bridge.on('return-camp', () => closeScene()), [bridge, closeScene]);
  // A scene takes the screen: the profile card closes (the menus stay, to come back to).
  const sceneKey = scene ? sceneKeyOf(scene) : null;
  useEffect(() => { if (sceneKey) closeCard(false); }, [sceneKey, closeCard]);
  // A scene that closes opens its origin if that menu is not open: Back, Escape and the browser's Back all return to the menu the scene came
  // from, which stays open beneath it; after a reload or a link it is not, and the shell opens it (`show` does nothing when it is).
  const sceneOpen = scene !== null;
  const sceneFrom = scene ? sceneFromOf(scene) ?? null : null;
  const sceneCard = scene ? historyOriginOf(scene) : null;
  const sceneCardKey = sceneCard ? `${sceneCard.gladiatorId}|${sceneCard.kind}` : null;
  const cameFrom = useRef<SceneFrom | null>(null);
  const cameFromCard = useRef<HistoryOrigin | null>(null);
  /** Patch 1.9 Task 33: the open scene came from My gladiator's History (not a card's): Back goes back there, the menu open on it. */
  const fromOwnHistory = useRef<string | null>(null);
  // Results opens on the tab and chip the scene came from (Task 4): Everyone for its rows, My bouts with the chip for a bout's. Task 27 fix
  // round 1: a scene a History row opened reopens that gladiator's card on its History, at the chip it came from.
  useEffect(() => {
    if (sceneOpen) { cameFrom.current = sceneFrom; cameFromCard.current = sceneCard; return; }
    const from = cameFrom.current, historyCard = cameFromCard.current;
    cameFrom.current = null;
    cameFromCard.current = null;
    if (!from) return;
    const ownHistory = fromOwnHistory.current;
    fromOwnHistory.current = null;
    if (from === 'history' && historyCard && ownHistory === historyCard.gladiatorId) { show('gladiator'); return; }
    if (from === 'history' && historyCard) {
      openHistory(historyCard.gladiatorId, historyCard.kind, historyNames.current.get(historyCard.gladiatorId));
      return;
    }
    if (from === 'notifications') {
      const row = watchedRow.current ?? undefined;
      watchedRow.current = null;
      setMessagesRequest({ tab: 'notifications', n: ++messageRequests.current, account: requestAccount, owner: choiceKey, row });
    }
    const filter = boutFilterOf(from);
    if (filter) chooseResults({ view: 'mine', filter });
    else if (from === 'results') chooseResults({ view: 'everyone' });
    else if (from === 'rewards') chooseResults({ view: 'rewards' });
    const menu = originMenu(from);
    if (menu) show(menu);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneOpen, sceneFrom, sceneCardKey, show, chooseResults, choiceKey, requestAccount, openHistory]);
  // The away button (Patch A item 3): the player's own trip, from the owner state, the world, the owner's results and its timeline. It opens
  // the scene `awayScene` names; when the scene closes, the focus goes back to the button (the scene's own opener is gone with it).
  const away = useAwayTrip({ reads, owner: game.viewer === 'player' ? owner : null, world, nowMs, clock });
  const awayOpened = useRef(false);
  const openFromAway = useCallback((view: SceneView) => { awayOpened.current = true; openScene(view); }, [openScene]);
  useEffect(() => {
    if (scene !== null || !awayOpened.current) return;
    awayOpened.current = false;
    document.querySelector<HTMLElement>('[data-away-main]')?.focus({ preventScroll: true });
  }, [scene]);
  // Results open each kept result by its kind: an expedition its expedition, a bout its replay (13.7 review).
  const watchResult = useCallback((activityId: string, kind: PublicActivitySummary['resolvedKind'], origin?: 'rewards') => {
    const view = sceneForResult(activityId, kind);
    // Everyone's rows: Back returns to Results, on Everyone.
    if (view) openScene({ ...view, from: origin ?? 'results' });
  }, [openScene]);
  // My bouts' rows: the bout's replay (or the saved outcome of one that is gone), from its chip, which Back returns to.
  // A v3 evening's bout (2.0) opens at its own stage, `<activity>:<round>` (SQL35's reveal), from which its evening's other bouts follow.
  const watchBout = useCallback((bout: MyBout, filter: BoutFilter, round?: number) => openScene({ kind: 'replay', activityId: bout.activityId,
    ...(round ? { stageId: `${bout.activityId}:${round}` } : {}), from: boutsFrom(filter) }), [openScene]);

  // The messages button's reads and marks (Task 6). The lists are read through the gateway the shell reads with (the fixture preview's, once
  // loaded); a mark is a command with no receipt and is followed by an owner read, so the badge drops at once. Both reject when the
  // command is refused (the fixture preview takes none) or the read fails; the panel never shows that, and asks again when the player
  // opens the same message or tab again.
  const { refreshOwner } = game;
  const daily = useMemo<DailyRewardActions | undefined>(() => game.viewer === 'player' ? {
    claim: command => gateway.command<DailyRewardValue>(command), refresh: refreshOwner, preview: fixture, ownerId: ownerId ?? undefined,
  } : undefined, [game.viewer, gateway, refreshOwner, fixture, ownerId]);
  // Patch 1.9: Feedback, for a signed-in account of the live game only (a visitor and the fixture preview show no feedback entry): the
  // account's own feedback, `send-feedback` and `escalate-feedback` through the live gateway, on the shared clock (the game day is server time).
  const feedbackOn = !fixture && game.session.status === 'signed-in';
  const feedback = useMemo<FeedbackActions | undefined>(() => (feedbackOn && gateway.feedback ? {
    load: () => gateway.feedback!(),
    send: command => gateway.command<SendFeedbackValue>(command),
    escalate: command => gateway.command<EscalateFeedbackValue>(command),
    clock,
  } : undefined), [feedbackOn, gateway, clock]);
  const eventOrders = crossovers.read?.orders;
  const receiptsKey = JSON.stringify([supporterReadKey(owner), eventOrders]);
  const loadReceipts = useMemo(() => reads ? coalescedRead(async () => receiptRows([
    ...(await reads.supporterShop()).orders, ...(eventOrders ?? []).map(supporterOrder),
  ], clock)) : undefined, [reads, clock, receiptsKey]);
  const messaging = useMemo<MessagingActions | undefined>(() => reads ? {
    feedback,
    homeInvites: homeGateway && homeKey ? {
      load: homeGateway.homeNotices,
      open: notice => { closeCard(false); setHomeRequest({ key: homeKey, notice }); },
    } : undefined,
    dungeonInvites: partyRead ? {
      items: partyRead.invites,
      open: openInvite,
    } : undefined,
    soundOwnerId: fixture ? null : ownerId,
    invitations: socialGateway ? {
      answer: async (row, decision, operationId) => {
        const command = row.status === 'incoming-request'
          ? { kind: 'respond-to-friend-request' as const, requestId: row.id, decision, operationId }
          : { kind: 'respond-to-spar-invite' as const, sparId: row.id, decision, operationId };
        try {
          const reply = await socialGateway.command<FriendCommandValue>(command);
          if (reply.ok) return { ok: true, status: reply.value.status };
          const text = socialError(reply.code, command.kind);
          return { ok: false, text, retry: text === SAVE_ERROR };
        } catch { return { ok: false, text: SAVE_ERROR, retry: true }; }
      },
    } : undefined,
    social: socialGateway ? {
      load: cursor => socialGateway.friends('notifications', cursor ? { cursor } : undefined),
      open: row => {
        const menu = openRef.current;
        const restore = () => {
          if (menu) show(menu);
          else send('escape');
          setMessagesRequest({ tab: 'notifications', n: ++messageRequests.current, account: requestAccount, owner: choiceKey, row: `social:${row.id}` });
        };
        if (row.status === 'incoming-request') openFriends('requests', row.id, false, restore);
        else if (row.status === 'incoming-spar' || row.status === 'replay-ready') openFriends('spars', row.id, row.status === 'replay-ready', restore);
      },
    } : undefined,
    watch: {
      kept: note => clock.synced() && replayKept(note.summary.replayExpiry, clock.now()),
      open: note => {
        if (!clock.synced() || !replayKept(note.summary.replayExpiry, clock.now()) || note.kind === 'training') return;
        const view = sceneForResult(note.activityId, note.kind);
        if (view) { watchedRow.current = note.activityId; openScene({ ...view, from: 'notifications' }); }
      },
    },
    load: () => reads.messages(),
    loadReceipts, receiptsKey,
    // Patch 1.9 Task 29: with the owner's rests that replaced a planned activity (a gateway without that read, or a failed one, lists none).
    loadNotifications: async () => {
      const [read, rested] = await Promise.all([reads.notifications(), reads.rested ? reads.rested().catch(() => []) : Promise.resolve([])]);
      return { ...read, rested };
    },
    rules: game.rules,
    // 2.0 (Task 16 fix round 1): the season-end notice of a move down (the owner's demotion notices; none without the read).
    ...(reads.demotionNotices ? { demotions: { load: reads.demotionNotices, league: ownLeague, nowMs: () => clock.now() } } : {}),
    loadPatches: beforeSortKey => reads.patches(beforeSortKey),
    read: async messageId => {
      const result = await reads.command({ kind: 'read-message', operationId: crypto.randomUUID(), messageId });
      if (!result.ok) throw new Error(result.code);
      await refreshOwner();
    },
    seeNotifications: async upToMs => {
      const result = await reads.command({ kind: 'see-notifications', operationId: crypto.randomUUID(), upToMs });
      if (!result.ok) throw new Error(result.code);
      await refreshOwner();
    },
    seeInvitations: async upToMs => {
      const result = await reads.command({ kind: 'see-invitations', operationId: crypto.randomUUID(), upToMs });
      if (!result.ok) throw new Error(result.code);
      await refreshOwner();
    },
  } : undefined, [reads, refreshOwner, clock, openScene, feedback, game.rules, ownLeague, loadReceipts, receiptsKey,
    fixture, ownerId, socialGateway, openFriends, show, send, requestAccount, choiceKey, partyRead, openParty, closeCard, homeGateway, homeKey]);
  // Settings → Help's "See my feedback": Settings closes and the messages panel opens on My feedback (a player with a gladiator only).
  const openMyFeedback = useCallback(() => {
    send('escape');
    setMessagesRequest({ tab: 'feedback', n: ++messageRequests.current, account: requestAccount, owner: choiceKey });
  }, [send, requestAccount, choiceKey]);

  // The change-look dialog (Task 7), opened by the look note's Change look button: the messages panel has closed by then, and the focus
  // goes back to the Messages button when the dialog does. A saved look is said by a status line that stays until it is dismissed, the
  // next dialog opens or another gladiator is shown. The save reads the camp's world again at once (the new look is drawn now, not at the
  // next poll) as well as the owner.
  const { refreshWorld } = game;
  const [lookOpen, setLookOpen] = useState(false);
  const [lookSaved, setLookSaved] = useState<{ gladiatorId: string; text: string } | null>(null);
  const ownerRef = useRef(owner);
  useEffect(() => { ownerRef.current = owner; });
  const openLook = useCallback(() => { setLookSaved(null); setLookOpen(true); }, []);
  const closeLook = useCallback((saved: boolean) => {
    setLookOpen(false);
    const current = ownerRef.current;
    if (saved && current) setLookSaved({ gladiatorId: current.gladiatorId, text: lookSavedLine(current.name) });
    focusMessages();
  }, []);
  const refreshLook = useCallback(async () => {
    void refreshWorld();
    await refreshOwner();
  }, [refreshWorld, refreshOwner]);
  // The dialog belongs to one gladiator: when none is shown (sign-out) or another is, it is closed and does not come back on its own.
  const lookOwner = owner?.gladiatorId ?? null;
  useEffect(() => { setLookOpen(false); }, [lookOwner]);
  const savedLook = lookSaved && lookSaved.gladiatorId === lookOwner ? lookSaved.text : null;

  // Patch 1.7: the title worn now and "Choose your title". A wear's answer is shown as worn at once, until an owner read that started after
  // the answer lands; a read that started before it never puts the old title back (Review Focus 5, `shownWornTitle`). The picker opens over
  // My gladiator (from its Title button, or from elsewhere with `openTitlePicker`); when it closes the focus goes to the Title button, and a
  // wear's status line shows under the name until the picker opens again or another gladiator is shown.
  const { ownerReadStart, ownerReadsStarted } = game;
  const [titleOpen, setTitleOpen] = useState(false);
  const [titleStatus, setTitleStatus] = useState<{ gladiatorId: string; text: string } | null>(null);
  const [wornAnswer, setWornAnswer] = useState<WornAnswer | null>(null);
  const wornTitle = owner ? shownWornTitle(owner, ownerReadStart, wornAnswer) : null;
  const pickerOwner = useMemo(() => (owner ? { ...owner, wornTitle } : null), [owner, wornTitle]);
  // Patch 1.9 Task 33: My gladiator's section, kept while the page lives, so the menu reopens on the last section seen in this visit (a reload
  // starts at the Overview, as does another gladiator). The Title button is on the Overview: the picker opens over it, and its close focuses it.
  const [gladiatorSection, setGladiatorSection] = useState(0);
  const [battlePlanRequest, setBattlePlanRequest] = useState(0);
  const openBattlePlan = () => { setGladiatorSection(PLAN_SECTION); setBattlePlanRequest(n => n + 1); show('gladiator'); };
  /** Patch 1.9.2: My gladiator is asked to show Plan a build (`CharacterPanel`'s `planRequested`) until it says it has. */
  const [planRequested, setPlanRequested] = useState(false);
  const planShown = useCallback(() => setPlanRequested(false), []);
  const openTitlePicker = useCallback(() => { setTitleStatus(null); setGladiatorSection(0); show('gladiator'); setTitleOpen(true); }, [show]);
  // An accepted wear, from the picker or a notice's Wear (each names the gladiator it wore for), told the moment it arrives, also after
  // the picker or the messages panel has closed.
  const titleAnswered = useCallback((gladiatorId: string, titleId: string | null) => {
    setWornAnswer({ gladiatorId, titleId, afterRead: ownerReadsStarted() });
  }, [ownerReadsStarted]);
  const refreshTitle = useCallback(() => {
    void refreshWorld();
    void refreshOwner().catch(() => undefined);
  }, [refreshWorld, refreshOwner]);
  const closeTitle = useCallback((status: string | null) => {
    setTitleOpen(false);
    const current = ownerRef.current;
    if (status && current) setTitleStatus({ gladiatorId: current.gladiatorId, text: status });
    focusTitleButton();
  }, []);
  useEffect(() => { setTitleOpen(false); setGladiatorSection(0); setPlanRequested(false); }, [lookOwner]);
  const shownTitleStatus = titleStatus && titleStatus.gladiatorId === lookOwner ? titleStatus.text : null;
  // The Notifications tab's titles (Task 11): the owner's, the title shown as worn (the same answered-wear rule as the Title button), Wear
  // (the picker's command, through the gateway the shell reads with: the fixture preview refuses it) and "Choose a title".
  const noticeTitles = useMemo<NoticeTitles | undefined>(() => (owner && reads ? {
    gladiatorId: owner.gladiatorId, held: owner.titles, worn: wornTitle, preview: fixture,
    send: command => reads.command<WearTitleValue>(command), onWorn: titleAnswered, refresh: refreshTitle, choose: openTitlePicker,
  } : undefined), [owner, reads, wornTitle, fixture, titleAnswered, refreshTitle, openTitlePicker]);

  // "A new patch is out — reload" (Patch A, "Patch numbers and the changelog"): when the server's newest patch is ahead of this build. It
  // waits while a scene or a modal dialog is open (the creation and change-look dialogs are named too, so it never shows for the moment
  // before they open), and Later hides it for this page's life for that number; a newer number shows it again. Visitors see it too.
  const modal = useModalOpen();
  const compact = useSyncExternalStore(subscribeCompact, readCompact, () => false);
  const returned = useAwaySummary({
    owner: viewer === 'player' && (!fixture || previewAway) ? owner : null,
    reads, clock, clockReady: clock.synced(), ownerForSummary: game.ownerForSummary, rules: game.rules, tick: nowMs,
    blocked: !!game.ownerError || modal || scene !== null || practising || practice.dialogOpen || joining.creating || lookOpen || titleOpen || game.sceneStatus === 'loading',
  });
  const summaryOpen = returned.summary !== null;
  usePresentOwnerLevel(!fixture && viewer === 'player' && viewingCamp && !modal && !summaryOpen ? owner : null);
  function closeAwaySummary(action: AwaySummaryAction) {
    const mark = returned.summary?.seenUpToMs, spend = returned.summary?.pointsToSpend === true;
    returned.dismiss();
    if (action === 'acknowledge' && mark && messaging) void messaging.seeNotifications(mark).catch(() => undefined);
    if (action === 'gladiator' || action === 'schedule') {
      // Open My gladiator: the Overview, or (Patch 1.9.2) Worn equipment at Plan a build when the Training line says points wait.
      if (action === 'gladiator' && spend) { setGladiatorSection(PLAN_SECTION); setPlanRequested(true); }
      else if (action === 'gladiator') setGladiatorSection(0);
      show(action);
    } else if (action === 'messages' || action === 'results') {
      send('escape');
      setMessagesRequest({ tab: action === 'results' ? 'notifications' : 'messages', n: ++messageRequests.current, account: requestAccount, owner: choiceKey });
    } else {
      const active = document.activeElement;
      if (!active || active === document.body || active.closest('[data-testid="away-summary"]')) focusCamp();
    }
  }
  // The pin and the edge are the pointer layout's (Settings); the touch layout always has its ☰ button.
  const [savedPrefs, setPrefs] = useMenuPrefs();
  const prefs = compact ? DEFAULT_MENU_PREFS : savedPrefs;
  // When the camp shows names and titles (Settings, Task 11): the same on phones, applied to the camp at once.
  const [labels, setLabels] = useLabelPrefs();
  // An NPC's speech bubble keeps clear of the pinned menu rail: its laid-out box (offsets leave out the slide transform) and
  // 8 px more, at the side or along the bottom it sits on; measured again when the window resizes (Task 11 review) or the rail's
  // box changes (Task 21).
  const [talkInsets, setTalkInsets] = useState<TalkInsets | undefined>(undefined);
  // 2.0.4 part 3: the edge rail is not rendered while a menu is open (the window's rail is not an edge), so the insets wait for it to come back.
  const menuOpen = open !== null;
  useEffect(() => {
    if (!prefs.pinned) { setTalkInsets(undefined); return; }
    if (menuOpen) return;
    const measure = () => {
      const shell = shellRef.current;
      const rail = shell?.querySelector<HTMLElement>('[data-testid="menu-rail"]');
      if (!shell || !rail) return;
      const next: TalkInsets = { left: 8, right: 8, bottom: 8 };
      if (prefs.place === 'left') next.left = rail.offsetLeft + rail.offsetWidth + 8;
      else if (prefs.place === 'right') next.right = shell.clientWidth - rail.offsetLeft + 8;
      else next.bottom = shell.clientHeight - rail.offsetTop + 8;
      setTalkInsets(current => (current && current.left === next.left && current.right === next.right && current.bottom === next.bottom ? current : next));
    };
    measure();
    window.addEventListener('resize', measure);
    // Task 21: the rail's width also changes with no window resize (its buttons shrink or grow as the notices over a right-hand rail
    // come and go), so it is measured again whenever its box changes.
    const rail = shellRef.current?.querySelector<HTMLElement>('[data-testid="menu-rail"]');
    const observer = rail && typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (rail) observer?.observe(rail);
    return () => { window.removeEventListener('resize', measure); observer?.disconnect(); };
  }, [prefs.pinned, prefs.place, menuOpen]);
  // 2.0.4 part 3: the chooser layout has no rail, so nothing waits for one there (the away pill hid under the old icon row).
  const railShown = !chooserLayout && railVisible(rail, prefs.pinned);
  const [patchLater, setPatchLater] = useState<string | null>(null);
  const patchNotice = noticeFor({ latest: game.latestPatch, build: PATCH, blocked: scene !== null || modal || summaryOpen || joining.creating || lookOpen || titleOpen,
    later: patchLater });
  // Patch 2.0.3 (SQL66, M58, idea 145): the newest live bug or fix notice this device has not dismissed and whose end has not passed on
  // the server clock, under the new-patch notice and by its rule (never over a scene, a modal dialog, the away summary, joining or the
  // look and title dialogs). The device's dismissals are read after the first render (the server render has no storage).
  const [dismissedNotices, setDismissedNotices] = useState<readonly string[]>([]);
  useEffect(() => { setDismissedNotices(readDismissedNotices()); }, []);
  const bugNotice = scene !== null || modal || summaryOpen || joining.creating || lookOpen || titleOpen ? null
    : noticeToShow(game.notices, dismissedNotices, nowMs);

  // Patch 1.9 Task 29: "Not enough stamina for your next Expedition (starts in 18 min)…". The player's own saved day, walked from the slot the
  // clock is in (`partVerdicts`, the Schedule's walk); shown when the NEXT slot's activity will not run, once per slot (a dismissal lasts for
  // that slot), never while a scene or a practice fight covers the camp. It clears itself when the slot starts or the plan is fixed.
  // Patch 1.9 Task 29 addition (Avi, 2026-11-13): the dismissals of both stamina notices are kept per gladiator and slot on this device
  // (`stamina-dismissals.ts`), so a reload in the same slot does not bring a dismissed one back; `dismissals` re-reads them after each dismissal.
  const [dismissals, setDismissals] = useState(0);
  const staminaOwner = viewer === 'player' ? owner?.gladiatorId ?? null : null;
  const confirmedStaminaSlot = fixture ? null : game.slotIndex;
  useEffect(() => {
    if (staminaOwner === null) return;
    const changed = (event: StorageEvent) => {
      if (event.key === STAMINA_DISMISSED_KEY || event.key === null) setDismissals(n => n + 1);
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [staminaOwner]);
  useEffect(() => {
    if (staminaOwner !== null && confirmedStaminaSlot !== null) pruneDismissedSlots(confirmedStaminaSlot);
  }, [confirmedStaminaSlot, staminaOwner]);
  const dismissedNext = useMemo(() => (staminaOwner ? readDismissedSlots(staminaOwner, 'next') : new Set<number>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [staminaOwner, dismissals]);
  const dismissedNow = useMemo(() => (staminaOwner ? readDismissedSlots(staminaOwner, 'now') : new Set<number>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [staminaOwner, dismissals]);
  const dismissStamina = useCallback((kind: NoticeKind, slot: number) => {
    if (!staminaOwner) return;
    dismissSlot(staminaOwner, kind, slot);
    setDismissals(n => n + 1);
  }, [staminaOwner]);
  const ownCosts = useMemo(() => (owner && viewer === 'player' ? activityCosts(owner, game.rules) : null), [owner, viewer, game.rules]);
  const staminaNotice = useMemo(() => {
    if (!owner || viewer !== 'player' || !ownCosts) return null;
    if (rotations.read?.available && rotations.read.unlocked) {
      const next = Math.floor(nowMs / SLOT_MS_SHELL) + 1;
      const entry = rotations.read.days.flatMap(day => day.slots).find(slot => slot.slotIndex === next && slot.status === 'future');
      if (!entry?.choice || entry.choice.kind === 'raid' || !calendarChoiceAvailable(entry, owner.progression.level, game.rules)) return null;
      const verdict = forecastCalendar(rotations.read, owner, ownCosts, nowMs, game.rules).get(next) ?? null;
      return nextSlotNotice({ verdicts: { morning: null, afternoon: null, evening: null, [entry.phase]: verdict },
        day: { ...owner.schedule, [entry.phase]: entry.choice }, nowMs, dismissed: dismissedNext, rules: game.rules });
    }
    if (!rotations.read && owner.rotationVersion) return null;
    const verdicts = partVerdicts({ nowMs, owner, day: owner.schedule, costs: ownCosts, rules: game.rules, tournamentOptIn: owner.tournamentOptIn,
      potions: autoPotionsOf(owner) });
    return nextSlotNotice({ verdicts, day: owner.schedule, nowMs, dismissed: dismissedNext, rules: game.rules });
  }, [owner, viewer, ownCosts, nowMs, dismissedNext, game.rules, rotations.read]);
  // The RUNNING slot rests instead of its plan (the Schedule's running-card condition, `useRunningRest`): a pop-up in the same column, once per
  // slot. The pre-slot notice belongs to the next slot, this one to the running slot; both stack when both hold.
  const runningSlot = Math.floor(nowMs / SLOT_MS_SHELL);
  const runningRest = useRunningRest(viewer === 'player' && reads ? reads : NO_OWNER_READS, viewer === 'player' && owner ? owner : NO_ACTIVITY, runningSlot);
  const restingPopup = owner && viewer === 'player' ? restingNowPopup({ rested: runningRest, name: owner.name, slot: runningSlot, had: owner.stamina.current,
    needed: runningRest && ownCosts ? ownCosts[runningRest.planned] ?? null : null, dismissed: dismissedNow }, game.rules) : null;
  // 2.0.3 Quicker buttons: `OwnerStaminaNotices` lays both out (Drink a stamina potion on the next slot's notice); they stay empty under a
  // scene, a practice fight or the away summary.
  const staminaHidden = scene !== null || practising || summaryOpen;

  const press = useRef<{ x: number; y: number } | null>(null);
  const sceneUnavailable = game.sceneStatus === 'unavailable';
  const cameraZoom = (direction: 'in' | 'out' | 'reset') => bridge.emit('camera-zoom', { direction });
  const openedSurface = open !== null || card !== null || (scene !== null && scene !== initialScene);
  const promo = usePromoWelcome(fixture || fixtureRefused ? null : promoSource, game.session,
    promoWelcomeBlocked({ openedSurface, sceneOpen: scene !== null, sceneStatus: game.sceneStatus, modal, patchNotice: patchNotice !== null, signInNotice: signInNotice !== null }),
    openedSurface);
  const visitorJoin = useRef<HTMLButtonElement>(null);
  const restoreVisitorFocus = useRef(false);
  const dismissWelcome = () => { restoreVisitorFocus.current = true; promo.dismiss(); };
  // Patch 2.0.3 (SQL64, M56; Avi, 2026-12-09): the Welcome gift, a player's own (never a visitor's or the fixture preview's). It waits
  // while anything else is in front (a menu, card or scene, a modal, the patch or sign-in notice, the away summary, practice, the
  // look and title dialogs), and comes back when that closes: the full bag's Open bag relies on it to return when the bag closes. It
  // waits for the camp to load, not for it to draw: a device without WebGL (the no-scene mode) gets it too (final review, Minor 3).
  const gift = useWelcomeGift({ gateway, ownerId: !fixture && !fixtureRefused && viewer === 'player' ? ownerId : null, refresh: refreshOwner });
  const giftShown = gift.visible && owner !== null && viewer === 'player' && !fixture && !promo.visible && !openedSurface && scene === null
    && game.sceneStatus !== 'loading' && !modal && patchNotice === null && signInNotice === null && !summaryOpen && !practising
    && !practice.dialogOpen && !joining.creating && !lookOpen && !titleOpen;
  const closeGift = () => { gift.hide(); focusCamp(); };
  // Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the reusable gift card, under the same conditions; the Welcome gift goes first.
  const crewGift = useGifts({ gateway, ownerId: !fixture && !fixtureRefused && viewer === 'player' ? ownerId : null, refresh: refreshOwner });
  const crewGiftShown = crewGift.visible && crewGift.gift !== null && !giftShown && gift.settled && !gift.visible && owner !== null && viewer === 'player' && !fixture && !promo.visible
    && !openedSurface && scene === null && game.sceneStatus !== 'loading' && !modal && patchNotice === null && signInNotice === null && !summaryOpen
    && !practising && !practice.dialogOpen && !joining.creating && !lookOpen && !titleOpen;
  const closeCrewGift = () => { crewGift.hide(); focusCamp(); };
  useEffect(() => {
    if (promo.visible || !restoreVisitorFocus.current) return;
    restoreVisitorFocus.current = false;
    const target = visitorJoin.current ?? shellRef.current?.querySelector<HTMLElement>('[data-camp-view]');
    target?.focus({ preventScroll: true });
  }, [promo.visible]);
  // `?perf=1` measures per phase: a new one when the camp gets ready and at each scene open or close (Task 24.1b).
  const perfPhase = perfPhaseOf(game.sceneStatus, scene);
  // The arrival banner (Patch A item 2): not while the viewer is still loading (the owner's own welcome would flash as an announcement),
  // not while a scene covers the camp. Find is the Gladiators list's Find: the camp view's centre, the menu closed, the camp keyboard.
  const arrivals = useArrivals(world, ownerId);
  const place = useBannerPlace(shellRef, game.viewer, open, prefs.place);
  // 2.0.4 part 3 fix round 1: the framed window's top holds while it is open (useBannerPlace). The banner showing when it opened has its
  // room above it (`roomFor`, kept while a scene hides it); any other banner, a new or merged one, waits for it to close, as one that would
  // cover a panel does.
  const arrivalKey = arrivals.banner ? `${arrivals.banner.kind}:${arrivals.banner.ids.join(',')}` : null;
  const windowOpen = open !== null && !chooserLayout;
  const [roomFor, setRoomFor] = useState<{ open: boolean; key: string | null }>({ open: false, key: null });
  if (roomFor.open !== windowOpen) setRoomFor({ open: windowOpen, key: windowOpen && place.bannerRoom ? arrivalKey : null });
  const bannerWaits = open !== null && (place.coversPanel || (windowOpen && (roomFor.key === null || roomFor.key !== arrivalKey)));
  const arrival = arrivals.banner !== null && scene === null && !promo.visible && !practising && !summaryOpen && game.viewer !== 'loading' && !bannerWaits ? arrivals.banner : null;
  const { dismiss: dismissArrival } = arrivals;
  const arrivalSlot = (
    <ArrivalSlot stacked={place.stacked}>
      {arrival && <ArrivalBannerView key={`${arrival.kind}:${arrival.ids.join(',')}`} banner={arrival} findReason={campViewReason(game.sceneStatus, roster !== null)}
        onFind={() => { bridge.emit('find-character', { gladiatorId: arrival.findId }); handBack(); }} onDismiss={dismissArrival} />}
    </ArrivalSlot>
  );
  // The owner's own words while its gladiator rests at home (Task 23.9 fix round 1): when it is back on its schedule once
  // that is known (a short time, Task 23.10), else only that it rests. Its own Gladiators row and profile card say this, never the public sentence.
  const ownPlace = owner && (owner.restingUntilSlot !== null || game.ownResting) ? ownRestingText(owner.restingUntilSlot, nowMs, clockMode) : null;
  // Where the owner's gladiator is in the world (`expedition:<id>` while away): the destination of a running expedition, for the XP bar.
  const ownActor = world?.actors.find(actor => actor.gladiatorId === ownerId);
  const ownLocation = ownActor?.location ?? null;
  const openLooks = () => {
    setCosmeticsRequest(request => request + 1);
    setGladiatorSection(COSMETICS_SECTION);
    show('gladiator');
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-looks-heading]')?.focus({ preventScroll: false }));
  };
  /**
   * 2.0.4 part 3: what Overview's Find my gladiator knows: drawn in the camp (the scene's roster), why the camera cannot find anyone yet, the
   * raid running now, and the place by name (the world actor's destination, else the booked raid's).
   */
  const findContext = (gladiatorId: string) => ({ inCamp: !!roster?.inCamp.includes(gladiatorId), cameraReason: campViewReason(game.sceneStatus, roster !== null),
    raidActivityId: livingRaid, place: actorDestination(world, gladiatorId) ?? (livingRaid && raids.read?.booking ? raidName(raids.read.booking.content) : null) });
  /**
   * In the camp it does what the camera's Find does and hands the view back (the menu closes and the camp view takes the keyboard), on every
   * layout as the Gladiators list's Find does: the desktop window covers the camp's middle, where the camera centres the gladiator (Task 7
   * fix round 1). Away it opens the live view.
   */
  const findGladiator = (target: FindTarget) => {
    if (target.kind === 'watch') openScene(target.view);
    else if (target.kind === 'find' && owner) {
      bridge.emit('find-character', { gladiatorId: owner.gladiatorId });
      handBack();
    }
  };
  // 2.0.6 Task 16: the camp bar's words (the same `findTarget` Overview's Find uses, so the two never disagree), and Open home (the camp's own home click).
  const barNext = owner && viewer === 'player' ? nextActivityLabel({ schedule: owner.schedule, nowMs, rotations: rotations.read }) : null;
  const campBarWords = owner && viewer === 'player' ? campBar({
    name: owner.name, current: settledActivity(owner)?.label ?? null, next: barNext, restingText: ownPlace ?? ownRestingText(null), compact,
    target: findTarget({ ...findContext(owner.gladiatorId), activity: owner.currentActivity, nowMs, resting: game.ownResting }),
  }) : null;
  const openOwnHome = () => { closeCard(false); show('home'); };
  // Nothing to open when the game has no Home menu for this player: the bar says where the gladiator is and offers nothing.
  const campBarShown = campBarWords && campBarWords.action === 'home' && !homeGateway ? { ...campBarWords, action: null } : campBarWords;
  // The "You" mark once per page load (the same mark Find shows): the first time the camp is in view with nothing over it and the own gladiator is drawn.
  const marked = useRef(false);
  const campClear = viewer === 'player' && game.sceneStatus === 'ready' && scene === null && open === null && card === null && !chooserShown && !modal && !promo.visible
    && !giftShown && !crewGiftShown && !gift.visible && !(crewGift.visible && crewGift.gift !== null) && patchNotice === null && bugNotice === null && signInNotice === null
    && !summaryOpen && !practising && !practice.dialogOpen && !joining.creating && !lookOpen && !titleOpen && !rolesOpen && !shownHomeRequest && !friends.replay
    && arrival === null && staminaNotice === null && restingPopup === null;
  // 2.0.6 Task 21: the party bar (an invite, else what changed in the party), above the other bars; not while the party window is open.
  const partyBarState = usePartyBar({ read: viewer === 'player' ? partyRead : null, ownId: viewer === 'player' ? ownerId : null, nowMs, clock: clockMode, compact, windowShows: partyShows,
    opens: { invite: openInvite, party: entry => { closeCard(false); show('schedule'); openParty(rosterEntry(entry)); }, schedule: () => { closeCard(false); show('schedule'); } } });
  const partyBarOut = scene === null && !practising && !summaryOpen && partyOpen === null;
  const partyBarShown = partyBarOut ? partyBarState.bar : null;
  const raidPlace = owner && livingRaid ? findContext(owner.gladiatorId).place : null;
  const upperBar = livingRaid ? <div className={styles.away}>
    <button type="button" className={styles.awayMain} data-away-main onClick={() => openFromAway({ kind: 'raid', activityId: livingRaid })}>
      <span className={styles.awayText}><span className={styles.awayTitle}><b>{owner?.name}</b>{raidPlace ? ` · ${raidPlace}` : ''}</span></span><span className={styles.awayGo}>Watch live</span></button>
  </div> : away.state ? <AwayButton state={away.state} onOpen={openFromAway} onClose={away.close} />
    : raidOwner && questLevel && raids.read !== null && raids.read.questStep !== 4 ? <div className={styles.away}>
      <button type="button" className={styles.awayMain} onClick={() => { setRaidRequest(request => request + 1); show('schedule'); }}>
        <span className={styles.awayText}>{QUEST_NAME}</span></button></div> : null;
  // Away on an expedition or a raid, only that bar shows; otherwise the camp bar sits at the bottom, under a finished trip, a bout or the invitation.
  const lowerBar = !livingRaid && away.state?.kind !== 'running' && campBarShown
    ? <CampBar bar={campBarShown} onFind={() => findGladiator({ kind: 'find' })} onHome={openOwnHome} /> : null;
  const markOwn = campClear && ownerId !== null && !!roster?.inCamp.includes(ownerId) ? ownerId : null;
  useEffect(() => {
    if (markOwn === null || marked.current) return;
    marked.current = true;
    bridge.emit('mark-character', { gladiatorId: markOwn });
  }, [markOwn, bridge]);
  const seasonShop = { pass: season.pass, failed: season.failed, focused: seasonShopFocus, refreshPass: season.refresh, onBack: openSeasonGift };
  const ownerMessaging = messaging && crossoverScope && gateway.crossovers ? { ...messaging, crossovers: {
    scope: crossoverScope, load: gateway.crossovers, clock, invalidation: crossoverInvalidation,
    shop: () => {
      openSupporter();
      window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-event-sale-heading]')?.focus({ preventScroll: false }));
    },
    schedule: () => show('schedule'),
    looks: openLooks, titles: openTitlePicker,
  } } : messaging;
  const crossoverShop = crossoverScope ? {
    read: crossovers.read, refresh: crossovers.refresh,
    onEvent: (eventMessageId: number) => {
      setMessagesRequest({ tab: 'messages', n: ++messageRequests.current, account: requestAccount, owner: choiceKey, eventMessageId });
    },
  } : undefined;
  const content = (id: MenuId) => {
    switch (id) {
      case 'gladiator': return <OwnShowoff actor={viewer === 'player' ? ownActor ?? null : null} reads={reads}>{openShowoff => <CharacterPanel viewer={viewer} session={game.session} owner={owner} ownerError={game.ownerError} slotIndex={game.slotIndex}
        clock={clock} gateway={gateway} fixture={fixture} previewAs={previewAs} previewFailed={previewError} refreshOwner={game.refreshOwner}
        openShop={(tab?: ShopTab) => openSupporter(false, tab)} openShowoff={openShowoff} refreshLooks={refreshLook}
        seasonPass={season.pass} looksOnSale={looksOnSale} openPass={openSeasonGift} cosmeticsRequest={cosmeticsRequest} onCosmeticsShown={() => setCosmeticsRequest(0)}
        onCreate={joining.offer} resting={game.ownResting} rules={game.rules} location={ownLocation} titles={owner ? { worn: wornTitle, status: shownTitleStatus, onOpen: openTitlePicker } : undefined}
        onOpenRoles={rolesOwner ? openRoles : undefined}
        onPractice={viewer === 'player' && owner ? () => practice.open() : undefined}
        onTryFight={viewer === 'player' && owner ? build => practice.open({ triedBuild: build }) : undefined} section={gladiatorSection} onSection={setGladiatorSection}
        actor={viewer === 'player' ? ownActor ?? null : null} findContext={owner && viewer === 'player' ? findContext(owner.gladiatorId) : undefined} onFind={findGladiator}
        battlePlanRequest={battlePlanRequest} planRequested={planRequested} onPlanShown={planShown}
        onFriends={socialGateway ? () => openFriends() : undefined}
        history={owner && reads ? { reads, nowMs, onWatch: (view, kind) => {
          // ▶ Watch in My gladiator's History: the scene's origin is the owner's own History, and Back comes back to this section.
          historyNames.current.set(owner.gladiatorId, owner.name);
          fromOwnHistory.current = owner.gladiatorId;
          openScene(withHistoryOrigin(view, { gladiatorId: owner.gladiatorId, kind }));
        } } : undefined} />}</OwnShowoff>;
      case 'schedule': return owner && !fixture ? <SchedulePanel key={owner.gladiatorId} owner={owner} gateway={gateway} refresh={game.refreshOwner} clock={clock} rules={game.rules}
        parties={partyRead ? { read: partyRead, open: openParty, refresh: refreshPartyAndCalendar } : undefined} onOpenRoles={rolesOwner ? openRoles : undefined} deepRequest={deepRequest}
        onOpenFriends={socialGateway ? () => openFriends() : undefined}
        onOpenBattlePlan={openBattlePlan}
        onOpenPotions={() => { setGladiatorSection(GLADIATOR_SECTIONS.findIndex(section => section.id === 'potions')); show('gladiator'); }}
        raids={raidOwner ? raids : undefined} raidRequest={raidRequest} onOpenHome={() => show('home')}
        onWatchRaid={activityId => openScene({ kind: 'raid', activityId, from: 'schedule' })}
        rotations={rotations} onTournaments={() => show('tournaments')}
        onWatchDeep={activityId => openScene({ kind: 'deep', activityId, from: 'schedule' })} goRequest={goRequest} />
        : <SchedulePreview owner={owner} />;
      case 'activities': return owner ? <ActivitiesPanel level={owner.progression.level} rules={game.rules} onGo={goTo} /> : <p role="status">Loading activities…</p>;
      case 'inventory': return owner ? <InventoryPanel key={owner.gladiatorId} owner={owner} gateway={fixture && reads ? reads : gateway} refresh={game.refreshOwner} clock={clock} preview={fixture} rules={game.rules}
        initialMerchant={shop?.merchant} merchantRequest={shop?.request} openBattlePlan={openBattlePlan}
        initialSection={inventorySection === 'supporter' && supporterMerchant === shop?.request ? 'supporter' : undefined} sectionRequest={inventoryRequest} onSectionRequestHandled={sectionRequestHandled}
        supporterTab={supporterTab}
        paymentReturn={shownPaymentReturn} onReturnHandled={returnHandled}
        openLooks={openLooks} refreshLooks={refreshLook} seasonPass={season.pass} seasonShop={seasonScope ? seasonShop : undefined} crossovers={crossoverShop} />
        : season.pass?.phase === 'sale' ? <VisitorSeasonShop season={seasonShop} /> : null;
      // Anyone browses; the command gateway is a player's only, so a visitor's or a new account's panel cannot send one.
      case 'market': return reads ? <MarketPanel key={ownerId ?? viewer} reads={reads} gateway={viewer === 'player' ? gateway : null} owner={owner} viewer={viewer}
        clock={clock} refreshOwner={game.refreshOwner} fixture={fixture} rules={game.rules} onProfile={(gladiatorId, name) => openRow(gladiatorId, null, name)} />
        : <p role="status">{previewError ? 'The fixture preview could not be loaded.' : 'Loading local preview…'}</p>;
      case 'arena': return <ArenaMenu bouts={bouts} onWatchBout={(bout, round) => openScene({ kind: 'replay', activityId: bout.activityId,
        ...(round ? { stageId: `${bout.activityId}:${round}` } : {}), from: 'arena' })}
        onAllBouts={() => { chooseResults({ view: 'mine', filter: 'all' }); show('results'); }} open={open === 'arena'} bridge={bridge} reads={reads} owner={owner} world={world} clock={clock} fixture={fixture}
        samples={samples.arena} fights={fights} sceneUnavailable={sceneUnavailable} revision={game.revision}
        onProfile={(row, season) => openRow(row.gladiatorId, { wins: row.humanWins, losses: row.humanLosses, season }, row.name)} rules={game.rules} />;
      case 'tournaments': return <TournamentPanel key={owner?.gladiatorId ?? 'none'} titles={worldTitles} reads={reads} owner={owner} clock={clock} fixture={fixture} samples={samples.tournaments}
        refresh={fixture ? undefined : game.refreshOwner} syncError={game.syncError} viewer={viewer} publishedSlotIndex={game.publishedSlotIndex} rules={game.rules}
        onWatchBout={(tournamentId, boutId) => openScene({ kind: 'bout', tournamentId, boutId, from: 'tournaments' })} />;
      case 'results': return <ResultsMenu fixture={fixture} samples={samples} previewFailed={previewError} reads={reads} viewerId={ownerId} clock={clock}
        onWatch={watchResult} onOpen={openScene} bouts={bouts} choice={results} onChoose={chooseResults} onWatchBout={watchBout} rules={game.rules}
        raidResults={raids.read?.results}
        soundSeenThroughMs={!fixture && viewingCamp && !modal && !summaryOpen ? owner?.inbox.notificationsSeenMs : undefined} />;
      case 'home': return homeGateway && <HomeOwnerPanel key={homeKey} gateway={homeGateway} titles={owner?.titles} ownerName={owner?.name ?? ''}
        sleeper={ownActor && homeOverflow?.slotIndex === game.slotIndex && homeOverflow.actorIds.includes(ownActor.gladiatorId) ? ownActor : undefined}
        onFriends={() => openFriends()} onPurchase={() => { void refreshOwner(); }} />;
      case 'settings': return <SettingsPanel prefs={savedPrefs} onChange={setPrefs} labels={labels} onLabels={setLabels} compact={compact} feedback={feedback}
        seasonal={{ enabled: seasonalEnabled, availability: seasonalTheme?.availability ?? NO_SEASONAL_THEME, onChange: setSeasonalDecorations }}
        onSeeMine={viewer === 'player' && owner?.inbox ? openMyFeedback : undefined} noGladiator={viewer === 'no-gladiator'} />;
      case 'gladiators': return <RosterPanel world={world} ownerId={ownerId} ownPlace={ownPlace} roster={roster} sceneStatus={game.sceneStatus}
        following={following} bridge={bridge} onDone={handBack}
        onProfile={gladiatorId => openRow(gladiatorId)} onFriends={socialGateway ? () => openFriends() : undefined} />;
    }
  };

  return (
    <div ref={shellRef} className={styles.shell} data-rail={railShown ? 'shown' : 'hidden'} data-menu-place={prefs.place} data-sheet={open || summaryOpen ? 'open' : undefined}
      data-chooser={chooserShown ? 'open' : undefined} data-arrival={arrival ? 'shown' : undefined}
      data-card={card ? 'open' : undefined} data-owner-menu={owner ? '' : undefined} data-pill={fixture || fixtureRefused ? 'shown' : undefined}
      style={{ '--chip-w': `${place.chipWidth}px`, '--chip-bottom': `${place.chipBottom}px`,
        '--panel-clear-left': `${place.panelClearLeft}px`, '--panel-clear-right': `${place.panelClearRight}px`, '--menu-clear-top': `${place.menuClearTop}px`, '--menu-window-top': `${place.windowTop}px`,
        // The pointer rail's buttons (its menus, a player's Shop, the three camera buttons), never fewer than the 12 it was sized for.
        '--rail-buttons': Math.max(12, menus.length + 3 + (viewer === 'player' ? 1 : 0)) } as CSSProperties}>
      <h1 className={styles.sr}>Cloudiator — Hearthstone Camp</h1>
      {/* 2.0.4 part 3: the edge rail only while no menu is open (the window has its own); in the chooser layout only its ☰. */}
      {(chooserLayout || open === null) && <MenuRail menus={menus} state={{ revealed: railShown, open }} place={prefs.place} send={send} onToggle={id => send({ toggle: id })}
        onShop={viewer === 'player' ? openShop : undefined}
        zoom={sceneUnavailable ? null : cameraZoom}
        chooser={chooserLayout ? { open: chooserShown, onOpen: openChooser } : undefined} />}
      <CornerChip viewer={viewer} session={game.session} owner={owner} fixture={fixture} previewAs={previewAs} clock={clock} messaging={ownerMessaging} daily={daily} messagesRequest={currentMessagesRequest}
        season={seasonScope && owner && viewer === 'player' ? { view: season, scope: seasonScope, gladiatorId: owner.gladiatorId, gateway,
          request: seasonGift, onShop: openSeasonShop, onLooks: openLooks, onTitle: openTitlePicker,
          wear: { owner, preview: fixture, send: command => saveLooks(command, next => gateway.command(next), refreshLook) } } : undefined}
        visitorSeason={seasonScope ? { view: season, request: seasonGift, onShop: openSeasonShop } : undefined}
        onOpenSeasonSheet={compact && season.pass?.season ? () => { send('escape'); setSeasonShopFocus(false); } : undefined}
        latestPatch={game.latestPatch} onChangeLook={openLook} onOpenMenu={show} onCreate={joining.offer} titles={noticeTitles} rules={game.rules} location={ownLocation}
        hideVisitorJoin={promo.visible} visitorJoinRef={visitorJoin} onOpenGameInfo={game.session.status === 'signed-in' ? undefined : promo.dismiss} />
      {promo.visible && <PromoWelcome onDismiss={dismissWelcome} />}
      {giftShown && owner && <WelcomeGiftCard name={owner.name} state={gift.view} failed={gift.failed} stillBusy={gift.stillBusy}
        onClaim={() => void gift.claim().then(outcome => { if (outcome === 'gone') focusCamp(); })}
        onLater={closeGift} onClose={closeGift}
        onOpenBag={() => { if (gift.view === 'claimed') gift.hide(); else gift.reopen(); show('inventory'); }} />}
      {crewGiftShown && crewGift.gift && <GiftCard gift={crewGift.gift} state={crewGift.view} failed={crewGift.failed} stillBusy={crewGift.stillBusy}
        onClaim={() => void crewGift.claim()}
        onLater={closeCrewGift} onClose={closeCrewGift}
        onOpenBag={() => { if (crewGift.view === 'claimed') crewGift.hide(); else crewGift.reopen(); show('inventory'); }} />}
      {fixture && <p className={styles.pill} role="status">Fixture mode — progress is not saved online</p>}
      {fixtureRefused && <p className={styles.pill} role="status">Fixture preview is unavailable in this build.</p>}
      <div className={styles.notices} data-notices="" data-stacked={place.stacked ? 'true' : undefined}>
        {arrivalSlot}
        <div className={styles.noticeList}>
          <PatchNotice number={patchNotice} compact={compact} onReload={reloadPage} onLater={() => setPatchLater(patchNotice)} />
          <BugNotice notice={bugNotice} onDismiss={id => setDismissedNotices(dismissNotice(id))} />
          {owner && viewer === 'player'
            ? <OwnerStaminaNotices key={owner.gladiatorId} owner={owner} gateway={gateway} refreshOwner={game.refreshOwner} preview={fixture} nowMs={nowMs}
              hidden={staminaHidden} next={staminaNotice} now={restingPopup} dismissedNext={dismissedNext} onOpen={() => show('schedule')}
              onDismiss={dismissStamina} />
            : <><StaminaNotice kind="now" text={null} onOpen={() => {}} onDismiss={() => {}} />
              <StaminaNotice kind="next" text={null} onOpen={() => {}} onDismiss={() => {}} /></>}
          {/* A rejected stored session (`unauthenticated`) is signed out locally, not a lost connection (13.5 review); a
              signed-out visitor has no session to sign out, so for them a refusal is a lost connection (final review Minor 2). */}
          {!fixture && (game.syncError === 'unavailable' || (game.syncError === 'unauthenticated' && game.session.status === 'signed-out'))
            && <p className={styles.notice} role="status">Connection lost — showing the last known camp</p>}
          {/* The saved look's status line. The live region is always there (hidden while empty), so the text, when it arrives, is announced. */}
          <div className={savedLook ? styles.signInNotice : styles.sr}>
            <p role="status" data-testid="look-saved">{savedLook ?? ''}</p>
            {savedLook && <button type="button" className={styles.dismiss} aria-label="Dismiss" data-sound="close" onClick={() => setLookSaved(null)}>×</button>}
          </div>
          <div className={skinRefunded ? styles.signInNotice : styles.sr}>
            <p role="status">{skinRefunded ? 'Skin refunded. Your normal look is back.' : ''}</p>
            {skinRefunded && <button type="button" className={styles.dismiss} aria-label="Dismiss" data-sound="close" onClick={() => setSkinRefundNotice(null)}>×</button>}
          </div>
          {signInNotice && <div className={styles.signInNotice} role="status">
            <p>{SIGN_IN_MESSAGES[signInNotice]}</p>
            <button type="button" className={styles.dismiss} aria-label="Dismiss" data-sound="close" onClick={() => setSignInNotice(null)}>×</button>
          </div>}
        </div>
      </div>
      <PartyBarSaid bar={partyBarState.bar} shown={partyBarOut} />
      {scene === null && !practising && !summaryOpen && (partyBarShown || upperBar || lowerBar) && <div className={styles.awayStack} data-testid="away-stack">
        {partyBarShown && <PartyBar bar={partyBarShown} onAct={partyBarState.act} onClose={partyBarState.close} />}{upperBar}{lowerBar}</div>}
      {/* 2.0.4 part 3 (Decision 1): the veil over the camp while a menu window is open; a click on it closes the menu, as a camp click does. */}
      {open !== null && !chooserLayout && <div className={styles.veil} data-menu-veil="" onClick={() => { send('camp-click'); closeCard(false); }} />}
      <div className={styles.window} data-menu-window="" data-place={prefs.place} data-menu-width={prefs.width} hidden={open === null}>
        {open !== null && !chooserLayout && <WindowRail menus={menus} open={open} place={prefs.place} onOpen={show} onShop={viewer === 'player' ? openShop : undefined} />}
        {menus.map(menu => (menu.id === open || menu.id === 'arena' || (menu.id === 'inventory' && rail.inventoryBehindSettings)) && (
          <MenuSurface key={menu.id} menu={menu} open={menu.id === open} covered={menu.id === open && (covering || (friendsOpen && (compact || friendsCover)) || (partyOpen !== null && (compact || partyCovers)))}
            paged={PAGED_MENUS.has(menu.id) || menu.id === 'home'} tall={menu.id === 'activities'} facts={headerFacts(menu.id, viewer === 'player' ? owner : null)}
            onMenu={chooserLayout ? openChooser : undefined}
            onClose={() => {
              if (menu.id === 'schedule') { setDeepRequest(0); setRaidRequest(0); }
              if (menu.id === 'inventory' && seasonShopFocus) openSeasonGift();
              else close(menu.id);
            }}>{content(menu.id)}</MenuSurface>
        ))}
      </div>
      {chooserShown && <MenuChooser menus={menus} open={open} onChoose={id => { show(id); }} onShop={viewer === 'player' ? openShop : undefined}
        zoom={sceneUnavailable ? null : cameraZoom} onClose={closeChooser} />}
      {shownHomeRequest && homeGateway && <HomeGuestDialog key={shownHomeRequest.notice.id} notice={shownHomeRequest.notice}
        gateway={homeGateway} visitor={ownActor} onClose={closeHomeVisit} />}
      {friendsOpen && friends.view && socialGateway && <FriendsPanel key={friends.view.serial} view={friends.view} gateway={socialGateway} compact={compact}
        menuPlace={prefs.place} covered={!!card} onCover={setFriendsCover} onClose={closeFriends} onWatch={friends.watch}
        step={friends.step} resumeReplayId={friends.resumeReplayId} onNavigate={friends.navigate} onPanel={friends.toPanel} />}
        {partyOpen && partyRead && owner && hasV2Economy(game.rules) && <DungeonPartyPanel key={partyOpen.serial} entry={partyOpen.entry} data={partyRead} owner={owner} gateway={gateway}
          baseStamina={game.rules.activityStamina.dungeon} clock={clock} compact={compact} menuPlace={prefs.place} onCover={setPartyCovers} onShows={setPartyShows} onClose={closeParty}
          refresh={refreshPartyAndCalendar} onOpenRoles={rolesOwner ? openRoles : undefined}
          onWatch={(activityId, site) => openScene({ kind: raidSite(site) ? 'raid' : 'dungeon', activityId, from: 'schedule' })} />}
      {card && <ProfileLayer key={card.n} target={card} world={world} reads={reads} ownerId={ownerId} ownPlace={ownPlace} roster={roster} sceneStatus={game.sceneStatus}
        nowMs={nowMs}
        following={following} menuPlace={prefs.place} onClose={() => closeCard(true)} onCover={setCardCovers} onOpenMenu={id => { closeCard(false); show(id); }}
        onFollow={id => { bridge.emit('follow-character', { gladiatorId: following === id ? null : id }); closeCard(false); handBack(); }}
        onWatch={(activityId, gladiatorId) => { closeCard(false); bridge.emit('open-arena', { activityId, gladiatorId }); }}
        onSpar={viewer === 'player' && owner ? practice.spar : undefined} compare={compare} rules={game.rules}
        // Patch 2.0.2: Add friend on every card, wherever it was opened (the camp, the Arena, the Marketplace, the Gladiators list).
        friends={socialGateway ? {
          gateway: socialGateway,
          openBlocked: () => openFriends('blocked', undefined, false, () => {
            requestAnimationFrame(() => {
              card.returnTo?.focus({ preventScroll: true });
              openRow(card.gladiatorId, card.record, card.name);
            });
          }),
          restoreRequestFocus: profileRequestFocus.current?.gladiatorId === card.gladiatorId ? profileRequestFocus.current.requestId : undefined,
          onRestoredFocus: () => { profileRequestFocus.current = null; },
          openRequests: id => openFriends('requests', id, false, () => {
            requestAnimationFrame(() => {
              card.returnTo?.focus({ preventScroll: true });
              profileRequestFocus.current = { gladiatorId: card.gladiatorId, requestId: id };
              openRow(card.gladiatorId, card.record, card.name);
            });
          }),
        } : undefined}
        onWatchHistory={(view, name) => { if (view.kind !== 'bout' && view.card) historyNames.current.set(view.card.gladiatorId, name); openScene(view); }} />}
      <main id="main" className={styles.camp} data-camp-view="" tabIndex={-1}
        onPointerDown={event => { press.current = { x: event.clientX, y: event.clientY }; }}
        onPointerUp={event => {
          const start = press.current;
          press.current = null;
          // A click on the camp closes the menus and the card; a gladiator's click opens its card just after (Phaser
          // hears the mouseup that follows this pointerup). The scene tells a click from a drag by the same travel.
          if (start && isClick(event.clientX - start.x, event.clientY - start.y)) { send('camp-click'); closeCard(false); }
        }}>
        <GameViewport chrome="none" world={world} bridge={bridge} focusGladiatorId={ownerId} clock={clock} timelines={reads} tournaments={reads}
          compact={compact} seasonalTheme={seasonalEnabled ? seasonalTheme?.id ?? null : null} ambientBlocked={open !== null || !!card || modal || summaryOpen}
          onStatus={game.setSceneStatus} paused={!viewingCamp} labels={labels} talkInsets={talkInsets}
          petWords={reads ? petWordsFor(reads) : null} canReport={viewer === 'player' || viewer === 'no-gladiator'} onReportPet={reportPet}
          onFindFox={viewer === 'player' ? findFox : undefined} />
      </main>
      {scene && <SceneOverlay view={scene} gateway={reads} state={game} fixture={fixture} bouts={bouts} tournamentSamples={samples.tournaments} onReplace={replaceScene}
        onClose={() => bridge.emit('return-camp', {})} onWatch={openScene} historyName={historyName}
        onRaidResults={raidOwner ? () => { cameFrom.current = 'results'; chooseResults({ view: 'rewards' }); show('results'); closeScene(); void raids.refresh(); } : undefined}
        onBackToDeep={owner ? () => { cameFrom.current = 'schedule'; setDeepRequest(request => request + 1); show('schedule'); closeScene(); } : undefined} />}
      {joining.creating && (
        <CreateCharacter key={account ?? 'none'} gateway={gateway} onCreated={joining.created} onDismiss={joining.dismiss} onFocusLost={focusOffer} rules={game.rules} />
      )}
      {lookOpen && owner && reads && (
        <ChangeLookDialog key={owner.gladiatorId} owner={owner} gateway={reads} refresh={refreshLook} preview={fixture} onClose={closeLook} />
      )}
      <PracticeLayer practice={practice} owner={viewer === 'player' ? owner : null} rules={game.rules} looks={practiceLookReader} />
      {friends.replay && <FriendSparScene replay={friends.replay} readLooks={reads?.looks} onClose={closeFriends} />}
      {titleOpen && pickerOwner && reads && (
        <TitlePicker key={pickerOwner.gladiatorId} owner={pickerOwner} gateway={reads} refresh={refreshTitle} preview={fixture} onWorn={titleAnswered}
          crossoverEvent={crossovers.read?.event ?? null}
          onClose={closeTitle} />
      )}
      {rolesOpen && owner && <RolePicker key={owner.gladiatorId} owner={owner} rules={game.rules} gateway={gateway} onClose={closeRoles}
        onSaved={() => { if (open === 'schedule') void refreshParties(); }} />}
      {crater && <CraterDialog onClose={closeCrater} />}
      {returned.summary && owner && <AwaySummaryDialog key={owner.gladiatorId} summary={returned.summary}
        owner={owner} actor={ownActor} compact={compact} onClose={closeAwaySummary} />}
      {perf && <PerfOverlay phase={perfPhase.label} phaseKey={perfPhase.key} />}
    </div>
  );
}
