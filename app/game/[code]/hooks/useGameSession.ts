'use client';

import { Dispatch, RefObject, SetStateAction, useCallback, useEffect, useRef, useState } from 'react';
import Pusher from 'pusher-js';
import type { GameEvent } from '../../../../lib/events';
import { PlayerSession } from '../../../../lib/player-session';
import { PlayerState } from '../../../../lib/types';

// How often the state is re-fetched while the tab is visible. With Pusher this only covers
// lost events, so it can be slow; without Pusher it is the only source of updates.
const FALLBACK_REFRESH_MS = process.env.NEXT_PUBLIC_PUSHER_KEY ? 15000 : 3000;

export interface GameSession {
  /** This player's view of the game, once they are in it. */
  state: PlayerState | null;
  setState: Dispatch<SetStateAction<PlayerState | null>>;
  /**
   * This player's id as the other players see it. It is set once the server confirms the
   * browser's session belongs to the game, so "has a playerId" means "is in the game".
   */
  playerId: string | undefined;
  name: string;
  setName: (name: string) => void;
  initializing: boolean;
  gameMissing: boolean;
  /** Set when the player opens this game while still being in another one. */
  otherGameCode: string | null;
  dismissOtherGame: () => void;
  joining: boolean;
  error: string | null;
  join: (name: string) => Promise<void>;
  /** Fetches the state again. Only for a player already in the game. */
  refresh: () => Promise<void>;
  /** Drops a state request in flight, so its answer cannot overwrite an optimistic update. */
  discardPendingRefresh: () => void;
  /** True while an action is being sent; periodic refreshes hold off meanwhile. */
  actionInFlightRef: RefObject<boolean>;
}

/**
 * Everything about being in a game from this browser: finding out whether the visitor is in
 * it, joining, and keeping the state current through Pusher events and periodic refreshes.
 */
export function useGameSession(code: string, onGameEvent: (event: GameEvent) => void): GameSession {
  const [playerId, setPlayerId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [state, setState] = useState<PlayerState | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [gameMissing, setGameMissing] = useState(false);
  const [otherGameCode, setOtherGameCode] = useState<string | null>(null);
  const refreshAbortControllerRef = useRef<AbortController | null>(null);
  const refreshTokenRef = useRef(0);
  const actionInFlightRef = useRef(false);
  // Delayed retries go through this ref because a callback cannot refer to itself.
  const refreshRef = useRef<() => Promise<void>>(async () => {});

  const refresh = useCallback(async () => {
    const refreshToken = ++refreshTokenRef.current;

    try {
      // A newer request makes the one in flight pointless.
      if (refreshAbortControllerRef.current) {
        refreshAbortControllerRef.current.abort();
      }

      const controller = new AbortController();
      refreshAbortControllerRef.current = controller;
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      const res = await fetch(`/api/game/${code}/state`, {
        signal: controller.signal,
        cache: 'no-store'
      });

      clearTimeout(timeoutId);
      if (refreshAbortControllerRef.current === controller) {
        refreshAbortControllerRef.current = null;
      }

      if (res.status === 404) {
        // The host closed the game, or it expired.
        window.location.href = '/';
        return;
      }

      if (!res.ok) {
        // Anything else is a server hiccup: the game is still there, so try again.
        console.warn(`[Refresh] Server returned status ${res.status}, retrying...`);
        setTimeout(() => refreshRef.current(), 3000);
        return;
      }

      const data: PlayerState = await res.json();
      // An action taken while this request was in flight has already updated the screen.
      if (refreshToken !== refreshTokenRef.current) return;

      if (!data.player) {
        // The game exists but this player is not in it any more: kicked, or left from
        // another tab.
        window.location.href = '/';
        return;
      }

      setPlayerId(data.player.id);
      setState(data);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      console.warn('[Refresh] Network error:', error);
      setTimeout(() => refreshRef.current(), 5000);
    }
  }, [code]);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  const discardPendingRefresh = useCallback(() => {
    if (refreshAbortControllerRef.current) {
      refreshAbortControllerRef.current.abort();
      refreshAbortControllerRef.current = null;
    }
    refreshTokenRef.current += 1;
  }, []);

  const join = useCallback(async (nameToUse: string) => {
    setJoining(true);
    setError(null);
    try {
      const res = await fetch(`/api/game/${code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nameToUse })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.playerId) throw new Error(data.error || 'No se pudo unir');

      PlayerSession.savePlayerName(nameToUse);
      setPlayerId(data.playerId);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo unir');
    } finally {
      setJoining(false);
    }
  }, [code, refresh]);

  // Decides what a visitor to this URL sees: the game they are already in, a prompt to
  // switch games, an automatic join with their saved name, or the form asking for a name.
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      try {
        const res = await fetch(`/api/game/${code}/state`, { cache: 'no-store' });
        if (cancelled) return;
        if (res.status === 404) {
          setGameMissing(true);
          return;
        }
        if (!res.ok) throw new Error(`State request failed with status ${res.status}`);

        const data: PlayerState = await res.json();
        if (cancelled) return;

        const savedName = PlayerSession.getLastPlayerName()?.trim() ?? '';
        setName(savedName);

        if (data.player) {
          setPlayerId(data.player.id);
          setState(data);
          return;
        }

        const statusRes = await fetch('/api/player/status', { cache: 'no-store' });
        const status = statusRes.ok ? await statusRes.json() : null;
        if (cancelled) return;
        if (status?.inGame && status.currentGameCode !== code) {
          // Joining here would pull them out of the other game, so they get to choose.
          setOtherGameCode(status.currentGameCode);
          return;
        }

        if (savedName) await join(savedName);
      } catch (error) {
        console.warn('[Init] Could not load the game:', error);
        if (!cancelled) setError('No se pudo cargar la partida. Revisa tu conexión e intenta de nuevo.');
      } finally {
        if (!cancelled) setInitializing(false);
      }
    };

    init();
    return () => {
      cancelled = true;
    };
  }, [code, join]);

  useEffect(() => {
    if (!playerId || !process.env.NEXT_PUBLIC_PUSHER_KEY) return;

    // The auth endpoint identifies the player by the session cookie, which the browser
    // sends on its own with a same-origin request.
    const pusher = new Pusher(process.env.NEXT_PUBLIC_PUSHER_KEY, {
      cluster: process.env.NEXT_PUBLIC_PUSHER_CLUSTER!,
      authEndpoint: `/api/pusher/auth`,
    });

    const channelName = `private-game-${code}`;
    const channel = pusher.subscribe(channelName);

    channel.bind('pusher:subscription_succeeded', () => {
      // Events sent while the socket was down are not replayed, so every (re)subscription
      // starts from the server's current state.
      refresh();
    });

    channel.bind('pusher:subscription_error', (status: number) => {
      console.error(`[Pusher] Subscription failed with status ${status}`);
      // A refused subscription usually means the player is no longer in the game; the
      // refresh finds out and acts on it.
      refresh();
    });

    const handleGameUpdate = (event: GameEvent) => {
      onGameEvent(event);
      // The event only says that something changed. What this player may see comes from
      // the server.
      refresh();
    };

    channel.bind('game-update', handleGameUpdate);

    pusher.connection.bind('error', (err: unknown) => {
      console.error('[Pusher] Connection error:', err);
    });

    return () => {
      channel.unbind('game-update', handleGameUpdate);
      pusher.disconnect();
    };
  }, [code, playerId, refresh, onGameEvent]);

  // Pusher is the fast path, not the only one: an event sent while the phone sleeps or the
  // socket reconnects is lost. The state is fetched again when the tab comes back, when the
  // network returns, and on a timer while the tab is visible.
  useEffect(() => {
    if (!playerId) return;

    const refreshIfVisible = () => {
      // A refresh that lands in the middle of an action would briefly put back the state
      // the action just changed on screen.
      if (document.visibilityState === 'visible' && !actionInFlightRef.current) refresh();
    };

    document.addEventListener('visibilitychange', refreshIfVisible);
    window.addEventListener('online', refreshIfVisible);
    const id = setInterval(refreshIfVisible, FALLBACK_REFRESH_MS);

    return () => {
      document.removeEventListener('visibilitychange', refreshIfVisible);
      window.removeEventListener('online', refreshIfVisible);
      clearInterval(id);
    };
  }, [playerId, refresh]);

  const dismissOtherGame = useCallback(() => setOtherGameCode(null), []);

  return {
    state,
    setState,
    playerId,
    name,
    setName,
    initializing,
    gameMissing,
    otherGameCode,
    dismissOtherGame,
    joining,
    error,
    join,
    refresh,
    discardPendingRefresh,
    actionInFlightRef,
  };
}
