'use client';

// 2.0.3 Quicker buttons (approved mockup 2026-12-11, docs/superpowers/specs/2026-12-11-quicker-buttons-design.md; idea 152): the player's
// two stamina notices (the running slot's pop-up, then the next slot's notice, as before). The next slot's notice offers Drink a stamina
// potion: the existing command through the shared `useStaminaDrink` (the same receipt on Retry, the owner reread before the outcome). After
// a drink the notice confirms it until closed; a warning that one potion did not lift keeps warning, with the drink said under. Final
// review C1 (Avi 2026-12-11): the resting pop-up never offers a drink; it says the rest refills stamina when it ends.
import { useEffect, useRef, useState } from 'react';
import type { OwnerState } from '@contracts/reads';
import { RULES_V1 } from '@domain/rules-v1';
import type { GameGateway } from '../../lib/api/gateway';
import { useStaminaDrink } from '../inventory/useStaminaDrink';
import { restingGain, restingGainText } from '../schedule/rest-stamina';
import type { nextSlotNotice, restingNowPopup } from '../schedule/stamina-text';
import { drinkOffer, nextNoticeView, nowNoticeView, type Drank, type NoticeView } from './notice-drink';
import type { NoticeKind } from './stamina-dismissals';
import { StaminaNotice } from './StaminaNotice';

const SLOT_MS = RULES_V1.clock.slotMs;

export function OwnerStaminaNotices({ owner, gateway, refreshOwner, preview, nowMs, hidden, next, now, dismissedNext, onOpen, onDismiss }: {
  owner: OwnerState; gateway: GameGateway; refreshOwner(): Promise<void>;
  /** The fixture preview: no drink is offered there. */
  preview: boolean;
  nowMs: number;
  /** A scene, a practice fight or the away summary covers the camp: both notices stay empty (their regions stay in the page). */
  hidden: boolean;
  next: ReturnType<typeof nextSlotNotice>;
  now: ReturnType<typeof restingNowPopup>;
  dismissedNext: ReadonlySet<number>;
  onOpen(): void;
  onDismiss(kind: NoticeKind, slot: number): void;
}) {
  const drinking = useStaminaDrink(owner, gateway, refreshOwner, preview);
  const { reset } = drinking;
  // Final review I3: the slot the drink was pressed for. Its error shows only on that slot's notice, and closing the notice or reaching
  // the next slot forgets the error and any kept attempt, so a later notice starts clean and its drink is a new one.
  const [drank, setDrank] = useState<Drank | null>(null), [pressed, setPressed] = useState<number | null>(null);
  // Final review I2: a drink sent by keyboard (its button showed the focus ring) marks the notice's words as its outcome, so the shell's focus
  // rescue (`useFocusRescue`, which runs as soon as the button leaves) gives them the focus instead of the next control.
  const [keyboard, setKeyboard] = useState(false);
  const offer = preview ? null : drinkOffer(owner, nowMs);
  const nextSlot = Math.floor(nowMs / SLOT_MS) + 1;
  const nextView = hidden ? null : nextNoticeView({ notice: next, drank, offer, nextSlot, dismissed: dismissedNext, maximum: owner.stamina.maximum });
  const nowView = hidden ? null : nowNoticeView({ popup: now, refill: restingGainText(restingGain(owner)) });

  useEffect(() => { reset(); setPressed(null); setKeyboard(false); }, [nextSlot, reset]);

  async function drink(view: NoticeView) {
    setPressed(view.slot);
    const active = document.activeElement;
    setKeyboard(!!active && active !== document.body && active.matches(':focus-visible'));
    const words = await drinking.drink();
    if (words !== null) setDrank({ slot: view.slot, message: words, activity: next?.activity ?? null });
  }
  const close = (kind: NoticeKind, view: NoticeView | null) => {
    if (!view) return;
    onDismiss(kind, view.slot);
    if (kind === 'next') { setDrank(null); setPressed(null); setKeyboard(false); reset(); }
  };
  return <>
    <StaminaNotice kind="now" heading={nowView?.heading ?? 'Stamina'} text={nowView?.text ?? null} onOpen={onOpen}
      onDismiss={() => close('now', nowView)} note={nowView?.note ?? null} />
    <StaminaNotice kind="next" heading={nextView?.heading ?? 'Stamina'} text={nextView?.text ?? null} onOpen={onOpen}
      onDismiss={() => close('next', nextView)} offer={nextView?.offer ?? null}
      onDrink={nextView ? () => void drink(nextView) : undefined} busy={drinking.busy && pressed === nextView?.slot}
      note={nextView?.note ?? null} error={nextView && pressed === nextView.slot && drinking.error ? drinking.error : null}
      actions={!nextView?.drank} focusTarget={keyboard && nextView !== null} />
  </>;
}
