'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FriendPlayer, FriendSparReplay } from '@contracts/friends';

export type FriendTab = 'friends' | 'requests' | 'spars' | 'blocked';
export type FriendView = { tab: FriendTab; id?: string; watch?: boolean; serial: number };
export type FriendStep = { kind: 'blocked' } | { kind: 'invite' | 'manage' | 'remove' | 'block'; player: FriendPlayer };
type Entry = { step: FriendStep | { kind: 'replay'; id: string }; focus: string };
type Shown = {
  owner: string; token: string; view: FriendView; entries: readonly Entry[]; depth: number;
  replay: FriendSparReplay | null; onReturn(): void;
};
const MARK = 'cloudiatorFriends';
const marker = () => window.history.state?.[MARK] as { token: string; depth: number } | undefined;

function focusAfterBack(id: string) {
  requestAnimationFrame(() => {
    const target = document.getElementById(id) ?? document.querySelector<HTMLElement>('[data-friends-heading]');
    target?.focus({ preventScroll: true });
  });
}

/** Private navigation state stays in memory. The browser's entries contain only a per-opening marker. */
export function useFriendsLayer(owner: string | null, onReturn: () => void) {
  const [shown, setShown] = useState<Shown | null>(null);
  const active = useRef<Shown | null>(null);
  const serial = useRef(0);
  const leaving = useRef<'restore' | 'quiet' | null>(null);
  const nextPanel = useRef<FriendStep | null>(null);
  const put = useCallback((next: Shown | null) => { active.current = next; setShown(next); }, []);
  const ownerRef = useRef(owner);
  ownerRef.current = owner;

  const open = useCallback((tab: FriendTab = 'friends', id?: string, watch?: boolean, restore = onReturn) => {
    if (!owner || leaving.current) return;
    const view: FriendView = { tab, id, watch, serial: ++serial.current };
    const prev = active.current;
    if (prev?.owner === owner && marker()?.token === prev.token) {
      put({ ...prev, view, onReturn: restore });
      if (prev.depth) {
        leaving.current = 'quiet';
        window.history.go(-prev.depth);
      }
      return;
    }
    const token = crypto.randomUUID();
    window.history.pushState({ ...window.history.state, [MARK]: { token, depth: 0 } }, '');
    put({ owner, token, view, entries: [], depth: 0, replay: null, onReturn: restore });
  }, [owner, onReturn, put]);

  const push = useCallback((entry: Entry, replay: FriendSparReplay | null = null) => {
    const prev = active.current;
    if (!prev || prev.replay || leaving.current || prev.owner !== ownerRef.current || marker()?.token !== prev.token) return;
    const depth = prev.depth + 1;
    window.history.pushState({ ...window.history.state, [MARK]: { token: prev.token, depth } }, '');
    put({ ...prev, entries: [...prev.entries.slice(0, prev.depth), entry], depth, replay });
  }, [put]);
  const step = useCallback((next: FriendStep, focus: string) => push({ step: next, focus }), [push]);
  const watch = useCallback((result: FriendSparReplay, fromView: number, resuming: boolean) => {
    const prev = active.current;
    if (!prev || prev.view.serial !== fromView || prev.replay || leaving.current || prev.owner !== ownerRef.current || marker()?.token !== prev.token) return;
    const current = prev.entries[prev.depth - 1]?.step;
    if (current?.kind === 'replay' && current.id === result.id) { put({ ...prev, replay: result }); return; }
    if (current || resuming) return;
    push({ step: { kind: 'replay', id: result.id }, focus: `spar-watch-${result.id}` }, result);
  }, [push, put]);

  const back = useCallback((destination: 'previous' | 'panel' | 'dismiss') => {
    const prev = active.current;
    if (!prev || leaving.current) return;
    if (destination === 'panel' && prev.depth === 0) return;
    if (marker()?.token === prev.token) {
      leaving.current = destination === 'previous' ? 'restore' : 'quiet';
      const steps = destination === 'previous' ? 1 : destination === 'panel' ? prev.depth : prev.depth + 1;
      window.history.go(-steps);
      return;
    }
    put(null);
    if (destination === 'previous') prev.onReturn();
  }, [put]);
  const close = useCallback(() => back('previous'), [back]);
  const toPanel = useCallback((step?: FriendStep) => {
    nextPanel.current = step ?? null;
    back('panel');
  }, [back]);
  const dismiss = useCallback(() => back('dismiss'), [back]);

  useEffect(() => {
    const onPop = () => {
      const restore = leaving.current !== 'quiet';
      leaving.current = null;
      const nextStep = nextPanel.current;
      nextPanel.current = null;
      const prev = active.current;
      if (!prev) return;
      const nextMark = marker();
      if (nextMark?.token !== prev.token) {
        put(null);
        if (restore && prev.owner === ownerRef.current) prev.onReturn();
      } else {
        put({ ...prev, depth: nextMark.depth, replay: null });
        if (nextStep && nextMark.depth === 0) {
          push({ step: nextStep, focus: 'friends-blocked' });
          return;
        }
        const focus = prev.entries[nextMark.depth]?.focus;
        if (restore && nextMark.depth < prev.depth && focus) focusAfterBack(focus);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [push, put]);

  useEffect(() => {
    const prev = active.current;
    if (prev && prev.owner !== owner) {
      // An old account's entries carry no loadable data after sign-out.
      if (marker()?.token === prev.token) window.history.replaceState({ ...window.history.state, [MARK]: undefined }, '');
      put(null);
    }
  }, [owner, put]);

  const own = shown?.owner === owner ? shown : null;
  const current = own?.entries[own.depth - 1]?.step;
  return {
    view: own?.view ?? null, replay: own?.replay ?? null,
    step: current?.kind === 'replay' ? null : current ?? null,
    resumeReplayId: current?.kind === 'replay' && !own?.replay ? current.id : null,
    open, close, toPanel, dismiss, navigate: step, watch,
  };
}
