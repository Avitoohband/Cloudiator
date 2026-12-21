'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClaimWelcomeGiftCommand, CommandResult, WelcomeGiftValue } from '@contracts/commands';
import type { WelcomeGiftStatus } from '@contracts/reads';
import { keepsAttempt } from '@/lib/api/command-attempt';
import type { GameGateway } from '@/lib/api/gateway';

/** The card's look: the offer, a claim on its way, the gift in the bag, or a bag with no room for it. */
export type WelcomeGiftView = 'ready' | 'busy' | 'claimed' | 'full';
/** How a claim ended, for the shell's focus: `gone` when the card closed for good (the server says the gift was already claimed). */
export type WelcomeGiftOutcome = 'claimed' | 'full' | 'gone' | 'failed';

/** A busy server's wait before the one retry is capped, so the card never hangs on a long `retryAfterMs`. */
const RETRY_CAP_MS = 5_000;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Patch 2.0.3 (SQL64, M56; Avi, 2026-12-09): the signed-in player's Welcome gift. `ownerId` is the player's gladiator (null for a visitor,
 * a player without a gladiator or the fixture preview: no read). The state is read once per gladiator and page load; a failed read is
 * `none` (no card). `hide` lasts until the next load (Later, ×, Escape, Close). The claim is the server's decision: claimed, a full bag
 * (the gift keeps waiting), already claimed (the card closes for good, and the wallet is read again: another tab or an earlier send
 * changed it), a busy server (one retry with the same operation after `retryAfterMs`), or any other refusal (an alert, Claim stays).
 * After an answer that decided nothing (`keepsAttempt`: busy, unavailable, rate-limited) the next Claim sends the same operation, so a
 * claim whose answer was lost replays the server's stored answer and shows the gift (final review, Important 1).
 */
export function useWelcomeGift({ gateway, ownerId, refresh }: { gateway: GameGateway; ownerId: string | null; refresh(): Promise<void> }) {
  const [read, setRead] = useState<{ ownerId: string; status: WelcomeGiftStatus } | null>(null);
  const [card, setCard] = useState<{ ownerId: string | null; view: WelcomeGiftView; failed: boolean }>({ ownerId: null, view: 'ready', failed: false });
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const asked = useRef<string | null>(null);
  const claiming = useRef(false);
  /** The operation the next Claim sends again, after an answer that decided nothing; null for a fresh one. */
  const attempt = useRef<{ ownerId: string; command: ClaimWelcomeGiftCommand } | null>(null);

  useEffect(() => {
    if (!ownerId || !gateway.welcomeGift || asked.current === ownerId) return;
    asked.current = ownerId;
    gateway.welcomeGift().catch(() => 'none' as const).then(status => setRead({ ownerId, status }));
  }, [gateway, ownerId]);

  const status: WelcomeGiftStatus = read && read.ownerId === ownerId ? read.status : 'none';
  const view = card.ownerId === ownerId ? card.view : 'ready';
  const failed = card.ownerId === ownerId && card.failed;
  const hidden = ownerId !== null && hiddenFor === ownerId;

  const hide = useCallback(() => setHiddenFor(ownerId), [ownerId]);
  /** From the full-bag card's Open bag: the offer again, for when the bag closes. */
  const reopen = useCallback(() => setCard({ ownerId, view: 'ready', failed: false }), [ownerId]);

  const claim = useCallback(async (): Promise<WelcomeGiftOutcome> => {
    if (!ownerId || claiming.current) return 'failed';
    claiming.current = true;
    const kept = attempt.current?.ownerId === ownerId ? attempt.current.command : null;
    const command: ClaimWelcomeGiftCommand = kept ?? { kind: 'claim-welcome-gift', operationId: crypto.randomUUID() };
    attempt.current = { ownerId, command };
    const send = () => gateway.command<WelcomeGiftValue>(command)
      .catch((): CommandResult<WelcomeGiftValue> => ({ ok: false, code: 'unavailable' }));
    setCard({ ownerId, view: 'busy', failed: false });
    try {
      let result = await send();
      if (!result.ok && result.code === 'processing') {
        await wait(Math.min(Math.max(result.retryAfterMs ?? 1_000, 0), RETRY_CAP_MS));
        result = await send();
      }
      if (result.ok || !keepsAttempt(result.code)) attempt.current = null;
      if (result.ok) {
        setRead({ ownerId, status: 'claimed' });
        setCard({ ownerId, view: 'claimed', failed: false });
        void refresh().catch(() => undefined);
        return 'claimed';
      }
      if (result.code === 'redeemed') {
        setRead({ ownerId, status: 'claimed' });
        setHiddenFor(ownerId);
        setCard({ ownerId, view: 'ready', failed: false });
        void refresh().catch(() => undefined);
        return 'gone';
      }
      if (result.code === 'inventory-full') {
        setCard({ ownerId, view: 'full', failed: false });
        return 'full';
      }
      setCard({ ownerId, view: 'ready', failed: true });
      return 'failed';
    } finally {
      claiming.current = false;
    }
  }, [gateway, ownerId, refresh]);

  /** True once the read has answered, or when none will be made: the gift card waits for it so it never shows and is then replaced. */
  const settled = !ownerId || !gateway.welcomeGift || (read !== null && read.ownerId === ownerId);

  return { status, view, failed, hidden, settled, visible: !hidden && (view === 'claimed' || status === 'ready'), hide, reopen, claim };
}
