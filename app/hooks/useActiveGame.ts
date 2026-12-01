'use client';

import { useEffect, useState } from 'react';

const POLL_INTERVAL_MS = 5000;

/**
 * The code of the game this browser is currently in, if any. It is polled, and re-checked
 * when the tab becomes visible, because the game can end or the player can be removed from
 * another tab or by another player while this page is open.
 */
export function useActiveGame(): { checking: boolean; activeGameCode: string | null } {
  const [checking, setChecking] = useState(true);
  const [activeGameCode, setActiveGameCode] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      try {
        const res = await fetch('/api/player/status', { cache: 'no-store' });
        // A failed check says nothing about the game, so the last known answer stays.
        if (!res.ok) return;
        const status = await res.json();
        if (!cancelled) setActiveGameCode(status.inGame ? status.currentGameCode : null);
      } catch (error) {
        console.warn('[ActiveGame] Could not check the active game:', error);
      } finally {
        if (!cancelled) setChecking(false);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') check();
    };

    check();
    document.addEventListener('visibilitychange', handleVisibility);
    const id = setInterval(check, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(id);
    };
  }, []);

  return { checking, activeGameCode };
}
