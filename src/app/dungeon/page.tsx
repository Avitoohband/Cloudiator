'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { SoundSpeaker } from '../../features/audio/SoundControls';
import { useSearchParams } from 'next/navigation';
import { createLiveGateway, type GameGateway } from '../../lib/api/gateway';
import { useGameState } from '../../features/character/useGameState';
import { expeditionQuery } from '../../features/character/expedition-query';
import { DungeonUnavailable, DungeonView } from '../../features/dungeon/DungeonView';

function DungeonShell() {
  const search = useSearchParams();
  const { requested, fixture, activityId, minute, play } = expeditionQuery(search, process.env.NEXT_PUBLIC_FIXTURE_ENABLED === 'true');
  const visitor = fixture && search.get('as') === 'visitor';
  // 2.0: `?rules=v3` previews the run under rules v3 (Troll Hall's advice).
  const rules = fixture && search.get('rules') === 'v3' ? 'v3' : undefined;
  const valid = activityId !== null;
  const [loaded, setLoaded] = useState<{ fixture: boolean; visitor: boolean; rules?: 'v3'; reads: GameGateway } | null>(null);

  useEffect(() => {
    if (!valid) return;
    let active = true;
    (async () => {
      const reads = process.env.NEXT_PUBLIC_FIXTURE_ENABLED === 'true' && fixture
        ? (await import('../../lib/api/fixture-gateway')).createFixtureGateway({ rules })
        : createLiveGateway();
      if (active) setLoaded({ fixture, visitor, rules, reads });
    })().catch(() => { if (active) setLoaded({ fixture, visitor, reads: createLiveGateway() }); });
    return () => { active = false; };
  }, [fixture, visitor, valid, rules]);

  const reads = valid && loaded?.fixture === fixture && loaded.visitor === visitor && loaded.rules === rules ? loaded.reads : null;
  const game = useGameState(reads, { fixture, previewAs: visitor ? 'visitor' : undefined });
  const recordPlay = useCallback((next: 'trip' | null) => {
    const url = new URL(window.location.href);
    if (next) url.searchParams.set('play', next); else url.searchParams.delete('play');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return <div className="game-shell">
    <header className="topbar">
      <Link className="brand" href="/">CLOUDIATOR <span>CHRONICLES OF THE ARENA</span></Link>
      <div className="scene-top-actions">
        <Link className="back-link" data-sound="cancel" href={fixture ? '/game/?mode=fixture' : '/game/'} data-sound-click="">Back to camp</Link>
        <SoundSpeaker />
      </div>
    </header>
    {fixture && <p className="fixture-banner" role="status">Fixture mode — sample dungeons from the local preview</p>}
    {requested && !fixture && <p className="notice" role="status">Fixture preview is unavailable in this build.</p>}
    <main id="main" className="replay-page" tabIndex={-1}>
      {!activityId ? <DungeonUnavailable />
        : reads && game.viewer !== 'loading' && game.session.status !== 'loading'
          ? <DungeonView key={`${fixture}|${activityId}|${minute}|${game.session.userId ?? 'visitor'}`} reads={reads} activityId={activityId}
              fixture={fixture} startMinute={minute} play={play} onPlay={recordPlay} revision={game.revision} world={game.world} rules={game.rules}
              owner={game.viewer === 'player' ? game.owner : null} canReport={game.viewer === 'player' || game.viewer === 'no-gladiator'} />
          : <p role="status">Loading the dungeon…</p>}
    </main>
    <footer className="game-footer">CLOUDIATOR <span>Dungeon replays show recorded fights.</span></footer>
  </div>;
}

export default function DungeonPage() {
  return <Suspense fallback={<main id="main" className="loading" role="status" tabIndex={-1}>Loading the dungeon…</main>}><DungeonShell /></Suspense>;
}
