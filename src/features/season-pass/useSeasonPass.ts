import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameGateway } from '@/lib/api/gateway';
import type { SeasonPass, SeasonRewardSku } from '@/lib/api/season-pass';
import { keepsAttempt } from '@/lib/api/command-attempt';

const dayMs = 86_400_000;
type Read = { scope: string; pass: SeasonPass | null; failed: boolean };

/** Only the current account can publish a read, including a read started before a claim or an account change. */
export function useSeasonPass(scope: string | null, load: GameGateway['seasonPass'], nowMs: number, ownershipKey: string) {
  const [snapshot, setSnapshot] = useState<Read | null>(null);
  const current = useRef({ scope, load, serial: 0 });
  if (current.current.scope !== scope || current.current.load !== load) current.current = { scope, load, serial: 0 };
  const refresh = useCallback(async () => {
    const key = current.current;
    if (!scope || !load || key.scope !== scope || key.load !== load) return null;
    const ticket = ++key.serial;
    try {
      const pass = await load();
      if (current.current !== key || ticket !== key.serial) return null;
      setSnapshot({ scope, pass, failed: false });
      return pass;
    } catch {
      if (current.current === key && ticket === key.serial) {
        setSnapshot(previous => ({ scope, pass: previous?.scope === scope ? previous.pass : null, failed: true }));
      }
      return null;
    }
  }, [load, scope]);
  const currentDay = Math.floor(nowMs / dayMs);
  useEffect(() => { void refresh(); }, [refresh, currentDay, ownershipKey]);
  useEffect(() => {
    if (!scope || !load) return;
    const resume = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => { window.removeEventListener('pageshow', resume); document.removeEventListener('visibilitychange', resume); };
  }, [load, scope, refresh]);
  const active = snapshot?.scope === scope ? snapshot : null;
  return { pass: active?.pass ?? null, failed: active?.failed ?? false, refresh };
}

export type ClaimTarget = 'day' | SeasonRewardSku;
export type SeasonPassView = ReturnType<typeof useSeasonPass>;
export type SeasonClaim = ReturnType<typeof useSeasonClaim>;

/** Preserve an ambiguous operation across panel changes and retries of the same reward or the same UTC day. */
export function useSeasonClaim(pass: SeasonPass | null, player: { scope: string; gladiatorId: string; send: GameGateway['command']; refreshOwner(): Promise<void> } | null,
  refreshPass: SeasonPassView['refresh']) {
  const attempts = useRef(new Map<string, string>());
  const inFlight = useRef<object | null>(null);
  const [pending, setPending] = useState<{ scope: string; target: ClaimTarget } | null>(null);
  const [outcome, setOutcome] = useState<{ scope: string; target: ClaimTarget; failed: boolean; seasonId: string; utcDay: string } | null>(null);
  const scope = player ? `${player.scope}:${player.gladiatorId}` : null;
  const currentScope = useRef(scope);
  const currentSeason = useRef(pass?.season?.id);
  if (currentScope.current !== scope) {
    currentScope.current = scope; attempts.current.clear(); inFlight.current = null;
  }
  if (pass?.season?.id && currentSeason.current !== pass.season.id) {
    currentSeason.current = pass.season.id; attempts.current.clear();
  }
  useEffect(() => () => { inFlight.current = null; }, []);

  async function claim(target: ClaimTarget) {
    if (!pass?.season || !pass.progress || !player || !scope || inFlight.current) return;
    const available = target === 'day' ? pass.progress.dayClaimable : pass.progress.rewards.some(reward => reward.sku === target && reward.claimable);
    if (!available) return;
    const { id: seasonId } = pass.season;
    const { utcDay } = pass;
    const key = `${seasonId}:${target === 'day' ? utcDay : target}`;
    const operationId = attempts.current.get(key) ?? crypto.randomUUID();
    attempts.current.set(key, operationId);
    const { gladiatorId } = player;
    const send = {};
    inFlight.current = send; setPending({ scope, target }); setOutcome(null);
    try {
      const result = await player.send(target === 'day' ? { kind: 'claim-season-day', seasonId, operationId, gladiatorId }
        : { kind: 'claim-season-reward', seasonId, operationId, gladiatorId, milestoneId: target })
        .catch(() => ({ ok: false, code: 'unavailable' } as const));
      if (inFlight.current !== send) return;
      if (!result.ok && !keepsAttempt(result.code)) attempts.current.delete(key);
      const latest = await refreshPass();
      if (inFlight.current !== send) return;
      const confirmed = latest?.season?.id === seasonId && (target === 'day'
        ? latest.progress?.claimedToday === true && latest.utcDay === utcDay
        : latest.progress?.rewards.some(reward => reward.sku === target && reward.claimed) === true);
      // A receipt is historical. The current read determines eligibility even after a refund or rollover.
      if (confirmed || (result.ok && latest)) attempts.current.delete(key);
      if (target !== 'day' && (result.ok || confirmed)) await player.refreshOwner().catch(() => undefined);
      if (inFlight.current === send) setOutcome({ scope, target, failed: !confirmed, seasonId, utcDay });
    } finally {
      if (inFlight.current === send) { inFlight.current = null; setPending(null); }
    }
  }
  const shownOutcome = outcome?.scope === scope && outcome.seasonId === pass?.season?.id && outcome.utcDay === pass?.utcDay ? outcome : null;
  return { claim, pending: pending?.scope === scope ? pending.target : null, outcome: shownOutcome };
}
