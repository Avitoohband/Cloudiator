'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClaimGiftCommand, CommandResult, GiftValue } from '@contracts/commands';
import type { OpenGift } from '@contracts/reads';
import { keepsAttempt } from '@/lib/api/command-attempt';
import type { GameGateway } from '@/lib/api/gateway';
import { sendUntilReady } from '@/lib/api/send-until-ready';

/** The card's look: the offer, a claim on its way, a claim waiting for a new slot to start, the gift in the bag, a bag with no room for it, or a refused gift (claimed already, or ended). */
export type GiftView = 'ready' | 'busy' | 'waiting' | 'claimed' | 'full' | 'redeemed' | 'ended';
/** How a claim ended: `refused` when the server said the gift is claimed already or has ended (the card says why; Close closes it for good). */
export type GiftOutcome = 'claimed' | 'full' | 'refused' | 'failed';

/**
 * Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the signed-in player's open gifts, the reusable card built from the Welcome gift's. `ownerId`
 * is the player's gladiator (null for a visitor, a player without a gladiator or the fixture preview: no read). The gifts are read once
 * per gladiator and page load; a failed read is none (no card). The first open gift shows. `hide` lasts until the next load. The claim is
 * the server's decision, as the Welcome gift's: claimed, a full bag (the gift keeps waiting), `redeemed` ("You already claimed this gift.") or `expired`, `disabled`
 * and `not-found` ("This gift has ended."): the card says so with only Close, and closing it drops that gift for the load (the next open one, if any, shows), a busy server (a retry with the same operation after `retryAfterMs`, then the
 * card waits and sends it again every 10 s for up to 2 minutes while a new slot starts: `sendUntilReady`, Patch 2.0.6; Later, ×, Escape, leaving the page or a
 * change of gladiator stop the tries), or any other refusal (an alert, Claim stays). After an answer that decided nothing (`keepsAttempt`) the next Claim sends the same
 * operation, so a claim whose answer was lost replays the server's stored answer.
 */
export function useGifts({ gateway, ownerId, refresh }: { gateway: GameGateway; ownerId: string | null; refresh(): Promise<void> }) {
  const [read, setRead] = useState<{ ownerId: string; gifts: OpenGift[] } | null>(null);
  const [dropped, setDropped] = useState<{ ownerId: string; ids: string[] }>({ ownerId: '', ids: [] });
  const [card, setCard] = useState<{ ownerId: string | null; giftId: string | null; view: GiftView; failed: boolean; stillBusy: boolean }>(
    { ownerId: null, giftId: null, view: 'ready', failed: false, stillBusy: false });
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const asked = useRef<string | null>(null);
  const claiming = useRef(false);
  /** The tries of the claim on its way; set when the card is closed, the page left or the gladiator changed. */
  const run = useRef({ stopped: false });
  /** The operation the next Claim sends again, after an answer that decided nothing; null for a fresh one. */
  const attempt = useRef<{ ownerId: string; command: ClaimGiftCommand } | null>(null);

  useEffect(() => () => { run.current.stopped = true; }, [ownerId]);

  useEffect(() => {
    if (!ownerId || !gateway.openGifts || asked.current === ownerId) return;
    asked.current = ownerId;
    gateway.openGifts().catch((): OpenGift[] => []).then(gifts => setRead({ ownerId, gifts }));
  }, [gateway, ownerId]);

  const droppedIds = dropped.ownerId === ownerId ? dropped.ids : [];
  const gifts = read && read.ownerId === ownerId ? read.gifts.filter(g => !droppedIds.includes(g.giftId)) : [];
  // A claimed gift stays on the card (the bag view) until it is closed, though the read, made once per load, still lists it.
  const shown = gifts[0] ?? null;
  const view = card.ownerId === ownerId && card.giftId === (shown?.giftId ?? null) ? card.view : 'ready';
  const failed = card.ownerId === ownerId && card.giftId === (shown?.giftId ?? null) && card.failed;
  const stillBusy = failed && card.stillBusy;
  const hidden = ownerId !== null && hiddenFor === ownerId;

  const hide = useCallback(() => {
    // Closing a claimed or refused card drops that gift: the next open one, if any, may show on the next load.
    if (card.ownerId === ownerId && (card.view === 'claimed' || card.view === 'redeemed' || card.view === 'ended') && card.giftId) {
      const id = card.giftId;
      setDropped(d => ({ ownerId: ownerId ?? '', ids: [...(d.ownerId === ownerId ? d.ids : []), id] }));
    }
    run.current.stopped = true;
    setHiddenFor(ownerId);
  }, [ownerId, card]);
  /** From the full-bag card's Open bag: the offer again, for when the bag closes. */
  const reopen = useCallback(() => setCard({ ownerId, giftId: shown?.giftId ?? null, view: 'ready', failed: false, stillBusy: false }), [ownerId, shown]);

  const claim = useCallback(async (): Promise<GiftOutcome> => {
    const target = shown;
    if (!ownerId || !target || claiming.current) return 'failed';
    claiming.current = true;
    const kept = attempt.current?.ownerId === ownerId && attempt.current.command.giftId === target.giftId ? attempt.current.command : null;
    const command: ClaimGiftCommand = kept ?? { kind: 'claim-gift', operationId: crypto.randomUUID(), giftId: target.giftId };
    attempt.current = { ownerId, command };
    const send = () => gateway.command<GiftValue>(command)
      .catch((): CommandResult<GiftValue> => ({ ok: false, code: 'unavailable' }));
    const giftId = target.giftId;
    const mine = run.current = { stopped: false };
    setCard({ ownerId, giftId, view: 'busy', failed: false, stillBusy: false });
    try {
      const result = await sendUntilReady(send, {
        onWaiting: () => { if (!mine.stopped) setCard({ ownerId, giftId, view: 'waiting', failed: false, stillBusy: false }); },
        stopped: () => mine.stopped,
      });
      if (result === null) {
        // Stopped by Later, ×, Escape, leaving or a new gladiator: the card is the offer again (Claim sends the same operation).
        setCard({ ownerId, giftId, view: 'ready', failed: false, stillBusy: false });
        return 'failed';
      }
      if (result.ok || !keepsAttempt(result.code)) attempt.current = null;
      if (result.ok) {
        setCard({ ownerId, giftId, view: 'claimed', failed: false, stillBusy: false });
        void refresh().catch(() => undefined);
        return 'claimed';
      }
      if (result.code === 'redeemed' || result.code === 'expired' || result.code === 'disabled' || result.code === 'not-found') {
        setCard({ ownerId, giftId, view: result.code === 'redeemed' ? 'redeemed' : 'ended', failed: false, stillBusy: false });
        if (result.code === 'redeemed') void refresh().catch(() => undefined);
        return 'refused';
      }
      if (result.code === 'inventory-full') {
        setCard({ ownerId, giftId, view: 'full', failed: false, stillBusy: false });
        return 'full';
      }
      setCard({ ownerId, giftId, view: 'ready', failed: true, stillBusy: result.code === 'processing' });
      return 'failed';
    } finally {
      claiming.current = false;
    }
  }, [gateway, ownerId, refresh, shown]);

  return { gift: shown, view, failed, stillBusy, visible: !hidden && shown !== null, hide, reopen, claim };
}
