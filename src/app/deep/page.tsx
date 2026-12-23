'use client';

import { Suspense, useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SoundSpeaker } from '../../features/audio/SoundControls';
import { ExpeditionUnavailable, ExpeditionView } from '../../features/character/ExpeditionView';
import { expeditionQuery } from '../../features/character/expedition-query';
import { useGameState } from '../../features/character/useGameState';
import { createLiveGateway } from '../../lib/api/gateway';

function DeepShell() {
  const search = useSearchParams();
  const { activityId, play } = expeditionQuery(search, false);
  const gateway = useMemo(() => activityId ? createLiveGateway() : null, [activityId]);
  const game = useGameState(gateway, { fixture: false });
  function recordPlay(value: 'trip' | null) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('play', value); else url.searchParams.delete('play');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
  }
  return <div className="game-shell">
    <header className="topbar">
      <Link className="brand" href="/">CLOUDIATOR <span>CHRONICLES OF THE ARENA</span></Link>
      <div className="scene-top-actions"><Link className="back-link" href="/game/">Back to camp</Link><SoundSpeaker /></div>
    </header>
    <main id="main" className="replay-page" tabIndex={-1}>
      {!activityId ? <ExpeditionUnavailable fixture={false} reason="not-found" deep />
        : gateway && game.viewer !== 'loading' && game.session.status !== 'loading'
          ? <ExpeditionView key={activityId} reads={gateway} activityId={activityId} fixture={false} deep play={play}
              onPlay={recordPlay} revision={game.revision} world={game.world} owner={game.viewer === 'player' ? game.owner : null}
              worldFailed={!game.world && game.syncError !== null} canReport={game.viewer === 'player' || game.viewer === 'no-gladiator'} />
          : <p role="status">The Deep</p>}
    </main>
  </div>;
}

export default function DeepPage() {
  return <Suspense fallback={<main id="main" className="loading" role="status" tabIndex={-1}>The Deep</main>}><DeepShell /></Suspense>;
}
