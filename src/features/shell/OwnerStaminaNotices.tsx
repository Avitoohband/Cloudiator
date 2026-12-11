'use client';

// 2.0.3 Quicker buttons (approved mockup 2026-12-11, docs/superpowers/specs/2026-12-11-quicker-buttons-design.md; idea 152): the player's
// two stamina notices (the running slot's pop-up, then the next slot's notice, as before) with Drink a stamina potion. The drink is the
// existing command through the shared `useStaminaDrink` (the same receipt on Retry, the owner reread before the outcome). After a drink the
// notice it was pressed on confirms it until closed; a next-slot warning that one potion did not lift keeps warning, with the drink said under.
import { useState } from 'react';
import type { OwnerState } from '@contracts/reads';
import { RULES_V1 } from '@domain/rules-v1';
import type { GameGateway } from '../../lib/api/gateway';
import { useStaminaDrink } from '../inventory/useStaminaDrink';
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
  const [drank, setDrank] = useState<Drank | null>(null), [pressed, setPressed] = useState<NoticeKind | null>(null);
  const offer = preview ? null : drinkOffer(owner, nowMs);
  const nextView = hidden ? null : nextNoticeView({ notice: next, drank, offer, nextSlot: Math.floor(nowMs / SLOT_MS) + 1, dismissed: dismissedNext,
    name: owner.name });
  const nowView = hidden ? null : nowNoticeView({ popup: now, drank, offer, name: owner.name });

  async function drink(kind: NoticeKind, view: NoticeView) {
    setPressed(kind);
    const words = await drinking.drink();
    if (words !== null) setDrank({ kind, slot: view.slot, message: words, activity: kind === 'next' ? next?.activity ?? null : null });
  }
  const notice = (kind: NoticeKind, view: NoticeView | null) => (
    <StaminaNotice kind={kind} heading={view?.heading ?? 'Stamina'} text={view?.text ?? null} onOpen={onOpen}
      onDismiss={() => {
        if (!view) return;
        onDismiss(kind, view.slot);
        if (drank?.kind === kind) setDrank(null);
      }}
      offer={view?.offer ?? null} onDrink={view ? () => void drink(kind, view) : undefined} busy={drinking.busy && pressed === kind}
      note={view?.note ?? null} error={pressed === kind && drinking.error ? drinking.error : null} actions={!view?.drank} />
  );
  return <>{notice('now', nowView)}{notice('next', nextView)}</>;
}
