'use client';

// Task 13.7: what the shell does with clicks in the camp world. A click on a gladiator (`select-character`) opens their
// profile card beside them, and a list row opens the same card with the focus (which goes back to that row when the
// card closes). One surface at a time: a menu that opens, closes or changes closes the card, so an Arena entrant's click
// shows its Arena card. A click on a merchant's stall (`open-merchant`) opens Inventory and shops at that merchant for a
// player, counted so every click opens the shops there again, and My gladiator's sign-in prompt for anyone else. Since
// Patch 1.9 (Task 11) a click on Brutus or Livia themselves talks, as every camp NPC does; only their stalls open the shops.
// Since 2.0.9 a click on the camp prop behind a clock (`open-crater`) asks in its own dialog.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HistoryKind, PublicActor, WorldSnapshot } from '@contracts/reads';
import type { Merchant } from '@domain/inventory';
import type { SceneBridge } from '../../game/bridge';
import type { ProfileTarget } from '../character/ProfileCard';
import type { Viewer } from '../character/useGameState';
import type { MenuId } from './menus';

/** The open profile card: whose, how it was opened, and where the focus goes back when it closes. */
export type OpenCard = ProfileTarget & { n: number; returnTo: HTMLElement | null };

/** An Arena entrant, whose camp click the scene answers with `open-arena` (the camp scene's own test). */
const isArenaEntrant = (actor: PublicActor) => actor.location === 'arena' && !!actor.activityId;

export function useCampClicks({ bridge, open, viewer, world, show, focusCamp }: {
  bridge: SceneBridge;
  /** The open menu, or null. */
  open: MenuId | null;
  viewer: Viewer;
  world: WorldSnapshot | null;
  show(id: MenuId): void;
  /** Gives the keyboard to the camp view (a closed card that had no row to go back to). */
  focusCamp(): void;
}) {
  const [card, setCard] = useState<OpenCard | null>(null);
  const [shop, setShop] = useState<{ merchant: Merchant; request: number } | null>(null);
  const cards = useRef(0);
  const cardRef = useRef(card), viewerRef = useRef(viewer), worldRef = useRef(world);
  useEffect(() => { cardRef.current = card; viewerRef.current = viewer; worldRef.current = world; });

  const openCard = useCallback((target: ProfileTarget) => {
    const active = document.activeElement;
    setCard({ ...target, n: ++cards.current, returnTo: target.focus && active instanceof HTMLElement ? active : null });
  }, []);
  /** A row to give the focus back to once the closed card has rendered away (its panel was inert under the card). */
  const focusBack = useRef<HTMLElement | null>(null);
  const closeCard = useCallback((giveFocusBack: boolean) => {
    const current = cardRef.current;
    setCard(null);
    if (!giveFocusBack || !current) return;
    const back = current.returnTo;
    if (!back?.isConnected) { focusCamp(); return; }
    // A card that replaced its panel (Task 21 fix round 1) leaves the panel inert until this close renders: the row takes the
    // focus once it has (below). Otherwise it takes it at once, as before.
    if (back.closest('[inert]')) focusBack.current = back;
    else back.focus({ preventScroll: true });
  }, [focusCamp]);
  useEffect(() => {
    const back = focusBack.current;
    if (card || !back) return;
    focusBack.current = null;
    if (back.isConnected && !back.closest('[inert]')) back.focus({ preventScroll: true });
    else focusCamp();
  }, [card, focusCamp]);
  /** A list row's card: the gladiator's world name until the card resolves them. */
  const openRow = useCallback((gladiatorId: string, record: ProfileTarget['record'] = null, name?: string) => openCard({
    gladiatorId, name: name ?? worldRef.current?.actors.find(a => a.gladiatorId === gladiatorId)?.name ?? '', screen: null, record, focus: true,
  }), [openCard]);
  /** Patch 1.9 Task 27 fix round 1: a gladiator's card opened on its History at a chip (Back from a scene a History row opened). */
  const openHistory = useCallback((gladiatorId: string, kind: HistoryKind, name?: string) => openCard({
    gladiatorId, name: name ?? worldRef.current?.actors.find(a => a.gladiatorId === gladiatorId)?.name ?? '', screen: null, record: null, focus: true, history: kind,
  }), [openCard]);

  useEffect(() => { setCard(null); }, [open]);
  useEffect(() => { if (open !== 'inventory') setShop(null); }, [open]);

  // A gladiator's click: the card beside them, and the camp keeps the focus. An Arena entrant's click opens its Arena
  // card instead (the scene's `open-arena`, the 13.7 ruling), so no profile card mounts and no profile is read for it
  // (13.7 review); its profile card opens from the Gladiators list and the standings.
  useEffect(() => bridge.on('select-character', ({ gladiatorId, screen }) => {
    const actor = worldRef.current?.actors.find(a => a.gladiatorId === gladiatorId);
    if (actor && isArenaEntrant(actor)) return;
    openCard({ gladiatorId, name: actor?.name ?? '', screen, record: null, focus: false });
  }), [bridge, openCard]);
  // 2.0.9: the camp prop behind a clock asks in its own small dialog; the card closes under it.
  const [crater, setCrater] = useState(false);
  const closeCrater = useCallback(() => setCrater(false), []);
  useEffect(() => bridge.on('open-crater', () => { closeCard(false); setCrater(true); }), [bridge, closeCard]);
  useEffect(() => bridge.on('open-merchant', ({ merchant }) => {
    if (viewerRef.current !== 'player') { show('gladiator'); return; }
    setShop(current => ({ merchant: merchant === 'weapons' ? 'weaponsmith' : merchant === 'healer' ? 'healer' : 'armorer', request: (current?.request ?? 0) + 1 }));
    show('inventory');
  }), [bridge, show]);

  return { card, cardRef, openRow, openHistory, closeCard, shop, crater, closeCrater };
}
