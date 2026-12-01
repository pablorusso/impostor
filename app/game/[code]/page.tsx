"use client";
import { use, useEffect, useState, useCallback, useRef } from 'react';
import Pusher from 'pusher-js';
import { PlayerState } from '../../../lib/types';
import { Box, Button, Card, Typography, TextField, Chip, Stack, Divider, List, ListItem, ListItemText, IconButton } from '@mui/material';
import { Visibility, VisibilityOff, ContentCopy, Check } from '@mui/icons-material';
import { CATEGORY_DISPLAY_INFO } from '../../../lib/words';
import { PlayerSession } from '../../../lib/player-session';

// How often the state is re-fetched while the tab is visible. With Pusher this only covers
// lost events, so it can be slow; without Pusher it is the only source of updates.
const FALLBACK_REFRESH_MS = process.env.NEXT_PUBLIC_PUSHER_KEY ? 15000 : 3000;
// Long enough to outlast the countdown that hides the word when a round starts.
const IMPOSTOR_NOTICE_MS = 6000;

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  return typeof data?.error === 'string' ? data.error : fallback;
}

function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

export default function GameLobby({ params }: { params: Promise<{ code: string }> }) {
  const code = use(params).code.toUpperCase();
  // This player's id as the other players see it. It is set once the server confirms the
  // browser's session belongs to the game, so "has a playerId" means "is in the game".
  const [playerId, setPlayerId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [state, setState] = useState<PlayerState | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wordRevealing, setWordRevealing] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [lastRoundId, setLastRoundId] = useState<string | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [gameMissing, setGameMissing] = useState(false);
  // Set when the player opens this game while still being in another one.
  const [otherGameCode, setOtherGameCode] = useState<string | null>(null);
  const [hasVibratedForWord, setHasVibratedForWord] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<string | null>(null);
  const [isKicking, setIsKicking] = useState(false);
  const [impostorNotice, setImpostorNotice] = useState<{ text: string; tone: 'info' | 'success' } | null>(null);
  const [wordHidden, setWordHidden] = useState(false);
  const [copied, setCopied] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const isSubmittingRef = useRef(false);
  const refreshAbortControllerRef = useRef<AbortController | null>(null);
  const refreshTokenRef = useRef(0);
  const impostorNoticeTimeoutRef = useRef<number | null>(null);
  // Only the turn-change effect reads this, so it is a ref: updating it must not re-render.
  const wasMyTurnRef = useRef(false);
  // Delayed retries go through this ref because a callback cannot refer to itself.
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  // The round and found-impostor count of the previous render, to notice when it goes up.
  const lastFoundRef = useRef<{ roundId?: string; count: number }>({ count: 0 });

  const handleCopy = useCallback(() => {
    const url = window.location.origin + window.location.pathname;
    
    const copyToClipboard = async () => {
      // Intentar usar la API moderna
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        // Fallback para contextos no seguros o navegadores antiguos
        const textArea = document.createElement("textarea");
        textArea.value = url;
        textArea.style.position = "fixed";
        textArea.style.left = "-9999px";
        textArea.style.top = "0";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        try {
          document.execCommand('copy');
        } finally {
          document.body.removeChild(textArea);
        }
      }
    };

    copyToClipboard().then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {
      alert('No se pudo copiar el link automáticamente. URL: ' + url);
    });
  }, []);

  const playHapticFallback = useCallback(() => {
    try {
      const AudioContextClass = typeof window !== 'undefined'
        ? (window.AudioContext || (window as any).webkitAudioContext)
        : null;
      if (!AudioContextClass) {
        console.warn('[Vibration] AudioContext not available for fallback');
        return false;
      }

      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContextClass();
      }

      const ctx = audioContextRef.current;
      if (!ctx) return false;

      if (ctx.state === 'suspended') {
        ctx.resume();
      }

      // Breve pulso de baja frecuencia para simular la vibracion
      const duration = 0.12;
      const oscillator = ctx.createOscillator();
      const gainNode = ctx.createGain();

      oscillator.type = 'square';
      oscillator.frequency.setValueAtTime(120, ctx.currentTime);

      gainNode.gain.setValueAtTime(0.0001, ctx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);

      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);

      oscillator.start();
      oscillator.stop(ctx.currentTime + duration);

      console.log('[Vibration] Played audio fallback haptic');
      return true;
    } catch (error) {
      console.warn('[Vibration] Fallback haptic failed:', error);
      return false;
    }
  }, []);

  // Función para vibración en móviles
  const vibrateOnTurn = useCallback(() => {
    console.log('[Vibration] Attempting to vibrate for turn notification');

    if (typeof navigator === 'undefined') {
      console.warn('[Vibration] navigator is undefined');
      return;
    }

    // Verificar si el navegador soporta vibración
    if ('vibrate' in navigator && typeof navigator.vibrate === 'function') {
      try {
        // Verificar si estamos en HTTPS o localhost (requerido para vibración en algunos navegadores)
        const isSecure = window.location.protocol === 'https:' || window.location.hostname === 'localhost';
        if (!isSecure) {
          console.warn('[Vibration] May not work on non-HTTPS sites in some browsers');
        }

        // Patrón de vibración: vibrar 200ms, pausa 100ms, vibrar 200ms
        const success = navigator.vibrate([200, 100, 200]);
        console.log('[Vibration] Vibration result:', success);

        // Fallback: si el patrón no funciona, intentar vibración simple
        if (!success) {
          console.log('[Vibration] Pattern failed, trying simple vibration');
          navigator.vibrate(300);
        }
      } catch (error) {
        console.warn('[Vibration] Failed to vibrate:', error);
      }
      return;
    } else {
      console.log('[Vibration] API not supported on this device/browser');
      if (isIOSDevice()) {
        const fallbackResult = playHapticFallback();
        console.log('[Vibration] Used iOS audio fallback:', fallbackResult);
      }
      console.log('[Vibration] User agent:', (navigator as any).userAgent);
    }
  }, [playHapticFallback]);

  useEffect(() => {
    const unlockAudio = () => {
      try {
        const AudioContextClass = typeof window !== 'undefined'
          ? (window.AudioContext || (window as any).webkitAudioContext)
          : null;
        if (!AudioContextClass) return;

        if (!audioContextRef.current) {
          audioContextRef.current = new AudioContextClass();
        } else if (audioContextRef.current.state === 'suspended') {
          audioContextRef.current.resume();
        }
      } catch (error) {
        console.warn('[Vibration] Unable to unlock audio context:', error);
      }
    };

    window.addEventListener('touchstart', unlockAudio, { once: true });
    window.addEventListener('click', unlockAudio, { once: true });

    return () => {
      window.removeEventListener('touchstart', unlockAudio);
      window.removeEventListener('click', unlockAudio);
    };
  }, []);

  // Fetches this player's view of the game. Only for a player already in the game: finding
  // out they no longer are sends them home.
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

  const showImpostorNotice = useCallback((text: string, tone: 'info' | 'success') => {
    setImpostorNotice({ text, tone });
    if (impostorNoticeTimeoutRef.current) {
      window.clearTimeout(impostorNoticeTimeoutRef.current);
    }
    impostorNoticeTimeoutRef.current = window.setTimeout(() => {
      setImpostorNotice(null);
      impostorNoticeTimeoutRef.current = null;
    }, IMPOSTOR_NOTICE_MS);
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
    const PusherClient = new Pusher(process.env.NEXT_PUBLIC_PUSHER_KEY, {
      cluster: process.env.NEXT_PUBLIC_PUSHER_CLUSTER!,
      authEndpoint: `/api/pusher/auth`,
    });

    const channelName = `private-game-${code}`;
    const channel = PusherClient.subscribe(channelName);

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

    const handleGameUpdate = (data: any) => {
      // Finding the last impostor starts a new round, and a new round looks the same in the
      // state whatever caused it. The event is the only place that says why.
      if (data?.type === 'impostor-found' && data?.allFound === true) {
        showImpostorNotice('Se encontraron todos los impostores. Comienza una nueva ronda.', 'success');
      }
      // The event only says that something changed. What this player may see comes from
      // the server.
      refresh();
    };

    channel.bind('game-update', handleGameUpdate);

    PusherClient.connection.bind('error', (err: any) => {
      console.error('[Pusher] Connection error:', err);
    });

    return () => {
      channel.unbind('game-update', handleGameUpdate);
      PusherClient.disconnect();
    };
  }, [code, playerId, refresh, showImpostorNotice]);

  // Pusher is the fast path, not the only one: an event sent while the phone sleeps or the
  // socket reconnects is lost. The state is fetched again when the tab comes back, when the
  // network returns, and on a timer while the tab is visible.
  useEffect(() => {
    if (!playerId) return;

    const refreshIfVisible = () => {
      // A refresh that lands in the middle of an action would briefly put back the state
      // the action just changed on screen.
      if (document.visibilityState === 'visible' && !isSubmittingRef.current) refresh();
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

  // A found impostor is announced from the state, so the announcement does not depend on
  // receiving the event.
  const roundId = state?.round?.id;
  const foundImpostorCount = state?.round?.foundImpostorCount ?? 0;
  useEffect(() => {
    const last = lastFoundRef.current;
    lastFoundRef.current = { roundId, count: foundImpostorCount };
    if (roundId && last.roundId === roundId && foundImpostorCount > last.count) {
      showImpostorNotice('Se encontró un impostor. Aún quedan impostores.', 'info');
    }
  }, [roundId, foundImpostorCount, showImpostorNotice]);

  useEffect(() => {
    return () => {
      if (impostorNoticeTimeoutRef.current) window.clearTimeout(impostorNoticeTimeoutRef.current);
    };
  }, []);

  // Detectar nueva ronda e iniciar animación
  useEffect(() => {
    if (state?.round && state.round.id !== lastRoundId) {
      // A new round id from the server is the event that restarts all per-round UI state.
      /* eslint-disable react-hooks/set-state-in-effect */
      setLastRoundId(state.round.id);
      setWordRevealing(true);
      setCountdown(3);
      setShowControls(false);
      setHasVibratedForWord(false);
      setIsSubmitting(false); // Reset submitting state when new round is confirmed
      setSubmittingAction(null);
      setWordHidden(false);
      /* eslint-enable react-hooks/set-state-in-effect */

      // Mostrar controles después de 4.8 segundos
      setTimeout(() => {
        setShowControls(true);
      }, 1000);
    }
  }, [state?.round, lastRoundId]);

  // Detectar cambio de turno y vibrar en móviles
  useEffect(() => {
    // Solo activar si hay una ronda activa y el estado está completo
    if (state?.round && state.isMyTurn !== undefined) {
      // Si ahora es mi turno pero antes no lo era, vibrar
      if (state.isMyTurn && !wasMyTurnRef.current) {
        console.log('[Turn] It is now my turn, triggering vibration');
        vibrateOnTurn();
      }

      // Actualizar el estado anterior
      wasMyTurnRef.current = state.isMyTurn;
    }
  }, [state?.isMyTurn, state?.round, vibrateOnTurn]);

  // Contador regresivo para revelado
  useEffect(() => {
    if (countdown > 0) {
      const timer = setTimeout(() => {
        setCountdown(countdown - 1);
      }, 1000);
      return () => clearTimeout(timer);
    } else if (wordRevealing && countdown === 0) {
      setTimeout(() => {
        setWordRevealing(false);
      }, 500); // Pequeño delay para la animación final
    }
  }, [countdown, wordRevealing]);

  // Starts the first round or the next one. On success the buttons stay disabled until the
  // new round shows up in the state: the effect that detects a new round re-enables them.
  async function requestRound(action: 'start' | 'next-round') {
    if (isSubmitting || isKicking) return;
    setIsSubmitting(true);
    setSubmittingAction(action);
    try {
      const path = action === 'start' ? 'start-round' : 'next-round';
      const res = await fetch(`/api/game/${code}/${path}`, { method: 'POST' });
      if (!res.ok) throw new Error(await errorMessage(res, 'No se pudo iniciar la ronda'));
      // Fetched here instead of waiting for the event, so the host's screen moves on even
      // when the event is lost.
      await refresh();
    } catch (error) {
      console.error('Failed to start the round:', error);
      // A refused request never produces a new round, so nothing else would re-enable the
      // buttons.
      setIsSubmitting(false);
      setSubmittingAction(null);
      alert(error instanceof Error ? error.message : 'No se pudo iniciar la ronda');
      refresh();
    }
  }
  const startRound = () => requestRound('start');
  const nextRound = () => requestRound('next-round');
  async function nextTurn() {
    if (!state || !state.isHost || !state.currentTurnPlayer || isSubmitting || isSubmittingRef.current) return;

    if (refreshAbortControllerRef.current) {
      refreshAbortControllerRef.current.abort();
      refreshAbortControllerRef.current = null;
    }
    refreshTokenRef.current += 1;

    const originalState = state;
    setIsSubmitting(true);
    isSubmittingRef.current = true;
    setSubmittingAction('next-turn');

    // Optimistic update: Set the new turn immediately on the client using turnOrder
    setState(currentState => {
      if (!currentState || !currentState.currentTurnPlayer || !currentState.game.turnOrder) {
        return currentState;
      }

      const turnOrder = currentState.game.turnOrder;
      // Obtenemos el índice actual basado en el currentTurnIndex del estado, 
      // o buscamos el jugador actual en el array de turnos como fallback
      let currentTurnIndex = currentState.game.currentTurnIndex;

      if (currentTurnIndex === undefined) {
        currentTurnIndex = turnOrder.findIndex(id => id === currentState.currentTurnPlayer!.id);
      }

      if (currentTurnIndex === -1) {
        return currentState;
      }

      const nextTurnIndex = (currentTurnIndex + 1) % turnOrder.length;
      const nextPlayerId = turnOrder[nextTurnIndex];
      const nextPlayer = currentState.game.players.find(p => p.id === nextPlayerId);

      if (!nextPlayer) {
        return currentState;
      }

      const newState = {
        ...currentState,
        currentTurnPlayer: nextPlayer,
        isMyTurn: nextPlayer.id === playerId,
        game: {
          ...currentState.game,
          currentTurnIndex: nextTurnIndex
        }
      };
      console.log('[Optimistic] New turn for:', nextPlayer.name);
      return newState;
    });

    try {
      const res = await fetch(`/api/game/${code}/next-turn`, { method: 'POST' });
      if (!res.ok) {
        console.warn('[Optimistic] Next turn failed on server, reverting state.');
        setState(originalState); // Revert to pre-optimistic state on failure
      } else {
        // Replaces the optimistic state with the server's.
        refresh();
      }
    } catch (error) {
      console.error('Error during next turn:', error);
      setState(originalState); // Revert on network error
    } finally {
      // The submitting state can be safely turned off.
      setIsSubmitting(false);
      isSubmittingRef.current = false;
      setSubmittingAction(null);
    }
  }
  async function reportImpostorFound() {
    if (!state || !state.isHost || isSubmitting) return;
    setIsSubmitting(true);
    setSubmittingAction('impostor-found');
    try {
      const res = await fetch(`/api/game/${code}/impostor-found`, { method: 'POST' });
      if (!res.ok) console.warn('Failed to report impostor found');
      refresh();
    } catch (error) {
      console.error('Failed to report impostor found:', error);
      refresh();
    } finally {
      setIsSubmitting(false);
      setSubmittingAction(null);
    }
  }
  async function closeGame() {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setSubmittingAction('close');
    try {
      const res = await fetch(`/api/game/${code}/close`, { method: 'POST' });
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || 'No se pudo cerrar la partida');
      }
      window.location.href = '/';
    } catch (error) {
      console.error('Failed to close game:', error);
      alert('No se pudo cerrar la partida. Intenta nuevamente.');
      setIsSubmitting(false);
      setSubmittingAction(null);
    }
  }

  async function leaveGame() {
    setIsSubmitting(true); // Indicate that an action is in progress
    setSubmittingAction('leave');

    try {
      const res = await fetch(`/api/game/${code}/leave`, { method: 'POST' });

      if (res.ok) {
        window.location.href = '/';
      } else {
        const errorData = await res.json();
        console.error('Failed to leave game:', errorData.error);
        alert(`Error al abandonar partida: ${errorData.error}`);
        // Re-fetch state to reflect actual server state
        refresh();
      }
    } catch (error) {
      console.error('Network error leaving game:', error);
      alert('Error de red al abandonar partida');
      // Re-fetch state to reflect actual server state
      refresh();
    } finally {
      setIsSubmitting(false); // Reset submitting state
      setSubmittingAction(null);
    }
  }

  async function kickPlayer(targetPlayerId: string, playerName: string) {
    if (isKicking) return;
    if (!playerId || !state) return;
    if (!allowAllKick && !state.isHost) return;
    if (targetPlayerId === playerId) return;

    if (!confirm(`¿Estás seguro de que quieres expulsar a ${playerName}?`)) {
      return;
    }

    if (refreshAbortControllerRef.current) {
      refreshAbortControllerRef.current.abort();
      refreshAbortControllerRef.current = null;
    }
    refreshTokenRef.current += 1;

    const originalState = state;
    setIsKicking(true);

    // Optimistic update
    setState(currentState => {
      if (!currentState) return null;
      const newPlayers = currentState.game.players.filter(p => p.id !== targetPlayerId);
      const newState = {
        ...currentState,
        game: {
          ...currentState.game,
          players: newPlayers
        }
      };
      console.log('[Optimistic] Kicked player:', playerName);
      return newState;
    });

    try {
      const res = await fetch(`/api/game/${code}/kick`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ targetPlayerId })
      });

      if (!res.ok) {
        const errorData = await res.json();
        console.error('Error kicking player:', errorData.error);
        alert(`Error al expulsar jugador: ${errorData.error}`);
        // Revert on failure
        setState(originalState);
      } else {
        // Replaces the optimistic state with the server's.
        refresh();
      }
    } catch (error) {
      console.error('Network error kicking player:', error);
      alert('Error de red al expulsar jugador');
      // Revert on failure
      setState(originalState);
    } finally {
      setIsKicking(false);
    }
  }

  const isRoundActive = !!state?.round;
  const wordVisible = isRoundActive ? (state?.wordForPlayer === null ? 'Eres el IMPOSTOR' : state?.wordForPlayer) : null;

  // Mostrar categoría si está disponible
  const categoryVisible = state?.categoryForPlayer;
  const categoryInfo = categoryVisible ? CATEGORY_DISPLAY_INFO[categoryVisible as keyof typeof CATEGORY_DISPLAY_INFO] : null;
  const showLobby = !!(playerId && state && !isRoundActive);
  const showActiveRound = !!(playerId && state && isRoundActive);
  const showJoinForm = !playerId && !otherGameCode;
  const showRecoveringState = !!(playerId && !state && !initializing);
  const allowAllKick = !!state?.game.allowAllKick;
  const minPlayersToStart = (state?.game.impostorCountMax ?? 1) + 2;
  // With a fixed number of impostors everyone knows how many are left; the button only
  // matters when the game draws the number from a range.
  const showImpostorButton = !!state && state.game.impostorCountMin !== state.game.impostorCountMax;
  useEffect(() => {
    const wordIsVisible = isRoundActive && !wordRevealing && countdown === 0 && !!wordVisible;
    if (wordIsVisible && !hasVibratedForWord) {
      console.log('[Vibration] Word visible, triggering feedback');
      vibrateOnTurn();
      // Records that feedback already fired for this word, so later renders with the
      // word still visible stay silent.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHasVibratedForWord(true);
    }
  }, [isRoundActive, wordVisible, wordRevealing, countdown, hasVibratedForWord, vibrateOnTurn]);


  // Show loading while initializing to avoid premature join form display
  if (initializing) {
    return (
      <Box sx={{ minHeight: '100vh', bgcolor: '#fbe9e7', p: 2, pt: 8, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start' }}>
        <Card sx={{ p: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
          <Typography variant="h5" sx={{ color: '#e64a19', mb: 2 }}>
            🎪 Partida {code}
          </Typography>
          <Typography variant="body1" sx={{ color: '#1976d2' }}>
            ⏳ Cargando...
          </Typography>
        </Card>
      </Box>
    );
  }

  if (gameMissing) {
    return (
      <Box sx={{ minHeight: '100vh', bgcolor: '#fbe9e7', p: 2, pt: 8, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start' }}>
        <Card sx={{ p: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
          <Typography variant="h5" sx={{ color: '#e64a19', mb: 2 }}>
            🎪 Partida {code}
          </Typography>
          <Typography variant="body1" sx={{ mb: 2 }}>
            Esta partida no existe o ya terminó.
          </Typography>
          <Button variant="contained" color="primary" size="large" sx={{ borderRadius: 3 }} onClick={() => { window.location.href = '/'; }}>
            🏠 Ir al inicio
          </Button>
        </Card>
      </Box>
    );
  }

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#fbe9e7', p: { xs: 1, sm: 2 }, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <Card sx={{ maxWidth: 430, width: '100%', mb: 2, p: { xs: 2, sm: 3 }, boxShadow: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
          <Typography variant="h4" sx={{ fontWeight: 700, color: '#e64a19' }}>
            {code}
          </Typography>
          <IconButton 
            onClick={handleCopy}
            size="small"
            sx={{ color: '#e64a19' }}
            disabled={isSubmitting}
          >
            {copied ? <Check fontSize="small" /> : <ContentCopy fontSize="small" />}
          </IconButton>
        </Box>
        <Typography sx={{ color: '#9e9e9e', mt: 0.5, fontSize: 14, textAlign: 'center' }}>
          Comparte este código con los demás para que se unan.
        </Typography>
      </Card>

      {showJoinForm && (
        <Card sx={{ maxWidth: 430, width: '100%', mb: 2, p: { xs: 2, sm: 3 }, boxShadow: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
          <Box sx={{ mt: 2 }}>
            <Typography variant="h6" sx={{ color: '#1976d2', mb: 1 }}>
              👋 Unirte
            </Typography>
            <Stack direction="row" spacing={2} justifyContent="center" alignItems="center" sx={{ mb: 2 }}>
              <TextField
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Tu nombre"
                label="Tu nombre"
                inputProps={{ maxLength: 30 }}
                size="medium"
                sx={{ flex: 1 }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && name.trim() && !joining) {
                    join(name.trim());
                  }
                }}
              />
              <Button variant="contained" color="primary" size="large" sx={{ fontSize: 18, px: 3, py: 1.2, borderRadius: 3 }} disabled={!name.trim() || joining} onClick={() => join(name.trim())}>
                {joining ? '⏳ Uniendo...' : '✅ Unirse'}
              </Button>
            </Stack>
            {error && <Typography color="error" sx={{ fontSize: 16 }}>{error}</Typography>}
          </Box>
        </Card>
      )}

      {otherGameCode && !playerId && (
        <Card sx={{ maxWidth: 430, width: '100%', mb: 2, p: { xs: 2, sm: 3 }, boxShadow: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
          <Typography variant="h6" sx={{ color: '#1976d2', mb: 1 }}>
            Ya estás en la partida {otherGameCode}
          </Typography>
          <Typography sx={{ mb: 2 }}>
            Si te unes a esta, sales de la otra.
          </Typography>
          <Stack spacing={1.5}>
            <Button variant="contained" color="success" size="large" sx={{ borderRadius: 3 }} onClick={() => { window.location.href = `/game/${otherGameCode}`; }}>
              🚀 Volver a {otherGameCode}
            </Button>
            <Button
              variant="outlined"
              color="primary"
              size="large"
              sx={{ borderRadius: 3 }}
              disabled={joining}
              onClick={() => {
                // Without a saved name, clearing this shows the form that asks for one.
                setOtherGameCode(null);
                if (name) join(name);
              }}
            >
              Unirme a {code}
            </Button>
          </Stack>
        </Card>
      )}

      {showRecoveringState && (
        <Card sx={{ maxWidth: 430, width: '100%', mb: 2, p: { xs: 2, sm: 3 }, boxShadow: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
          <Typography variant="h6" sx={{ color: '#1976d2' }}>
            🔄 Recuperando tu partida...
          </Typography>
        </Card>
      )}

      {showLobby && (
        <Stack spacing={2} alignItems="center" sx={{ width: '100%', maxWidth: 430, mb: 2 }}>

          <Card sx={{ maxWidth: 430, width: '100%', p: { xs: 2, sm: 3 }, boxShadow: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
            <Stack spacing={2}>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                  gap: 1,
                  width: '100%',
                  alignItems: 'center'
                }}
              >
                {state.game.players.map(p => (
                  <Box key={p.id} sx={{ position: 'relative', display: 'flex', justifyContent: 'center', width: '100%' }}>
                    <Chip
                      label={p.name}
                      color={p.id === playerId ? 'primary' : 'default'}
                      sx={{ fontSize: 14, px: 1.25, width: '100%', justifyContent: 'center' }}
                    />
                    {p.id === playerId && !state.isHost ? (
                      <Button
                        size="small"
                        onClick={() => {
                          if (!confirm('¿Está seguro que deseas abandonar la partida?')) return;
                          leaveGame();
                        }}
                        disabled={isSubmitting}
                        sx={{
                          position: 'absolute',
                          top: -8,
                          right: -8,
                          minWidth: 20,
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          bgcolor: '#f44336',
                          color: 'white',
                          fontSize: 16,
                          fontWeight: 'bold',
                          p: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          '&:hover': {
                            bgcolor: '#d32f2f'
                          },
                          zIndex: 1
                        }}
                      >
                        ×
                      </Button>
                    ) : ((allowAllKick && p.id !== playerId) || (!allowAllKick && state.isHost && p.id !== playerId)) && (
                      <Button
                        size="small"
                        onClick={() => kickPlayer(p.id, p.name)}
                        disabled={isSubmitting || isKicking}
                        sx={{
                          position: 'absolute',
                          top: -8,
                          right: -4,
                          minWidth: 20,
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          bgcolor: '#f44336',
                          color: 'white',
                          fontSize: 16,
                          fontWeight: 'bold',
                          p: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          '&:hover': {
                            bgcolor: '#d32f2f'
                          },
                          zIndex: 1
                        }}
                      >
                        ×
                      </Button>
                    )}
                  </Box>
                ))}
              </Box>

              <Divider />

              {/* Start Round Button / Waiting Message / Close Game */}
              {state.isHost ? (
                <Stack spacing={1.5}>
                  <Button
                    variant="contained"
                    color="primary"
                    size="large"
                    sx={{ fontSize: 20, px: 4, py: 1.5, borderRadius: 3 }}
                    onClick={startRound}
                    disabled={state.game.players.length < minPlayersToStart || isSubmitting || isKicking}
                  >
                    {submittingAction === 'start' ? '⏳ Iniciando...' : '🎯 Iniciar Partida'}
                  </Button>

                  <Button
                    variant="contained"
                    color="error"
                    size="large"
                    sx={{ fontSize: 18, px: 3, py: 1.5, borderRadius: 3, width: '100%' }}
                    onClick={closeGame}
                    disabled={isSubmitting}
                  >
                    {submittingAction === 'close' ? '⏳ Finalizando...' : '🏁 Finalizar Partida'}
                  </Button>

                  {state.game.players.length < minPlayersToStart && (
                    <Typography variant="caption" sx={{ color: '#e64a19', mt: 1 }}>
                      Se necesitan al menos {minPlayersToStart} jugadores para iniciar la partida.
                    </Typography>
                  )}
                </Stack>
              ) : (
                <Typography sx={{ color: '#616161' }}>Esperando que el host inicie la ronda...</Typography>
              )}
            </Stack>
          </Card>
        </Stack>
      )}

      {showActiveRound && (
        <>
          {/* Card 1: Ronda Actual */}
          <Card sx={{ maxWidth: 430, width: '100%', mb: 2, p: { xs: 2, sm: 3 }, boxShadow: 4, textAlign: 'left', bgcolor: '#ffccbc' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, color: '#e64a19', mb: 2 }}>
              🎮 Ronda Actual
            </Typography>

            {/* Turn Indicator & Next Player Button */}
            {isRoundActive && state.currentTurnPlayer && (
              <Box sx={{ mb: 2 }}>
                <Box sx={{
                  p: 2,
                  bgcolor: '#e8f5e8',
                  borderRadius: 2,
                  border: '2px solid #4caf50',
                  animation: 'slideInFromTop 0.8s ease-out both',
                  '@keyframes slideInFromTop': {
                    '0%': {
                      opacity: 0,
                      transform: 'translateY(-30px)',
                      maxHeight: '0px',
                      padding: '0 16px',
                      marginBottom: '0px'
                    },
                    '100%': {
                      opacity: 1,
                      transform: 'translateY(0)',
                      maxHeight: '200px',
                      padding: '16px',
                      marginBottom: '0px'
                    }
                  }
                }}>
                  <Typography variant="h6" sx={{ color: '#2e7d32', textAlign: 'center' }}>
                    {state.isMyTurn ? (<span>🫵 <strong>¡Es tu turno!</strong></span>) : (<span>👉 Turno de: <strong>{state.currentTurnPlayer.name}</strong></span>)}
                  </Typography>
                </Box>

                {state.isHost && (
                  <Button
                    variant="contained"
                    color="success"
                    size="large"
                    sx={{ fontSize: 18, px: 3, py: 1.5, borderRadius: 3, width: '100%', mt: 0.5 }}
                    onClick={nextTurn}
                    disabled={isSubmitting}
                  >
                    {submittingAction === 'next-turn' && isSubmitting ? '⏳...' : 'Siguiente jugador'}
                  </Button>
                )}
              </Box>
            )}

            {/* Word Display */}
            <Box>
              {isRoundActive && (
                <Box sx={{
                  position: 'relative',
                  p: 2,
                  border: '2px dashed',
                  borderColor: '#1976d2',
                  borderRadius: 2,
                  bgcolor: '#e3f2fd',
                  fontSize: 22,
                  fontWeight: 'bold',
                  letterSpacing: 1,
                  textTransform: 'uppercase',
                  minHeight: 60,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden'
                }}>
                  {categoryInfo && !wordRevealing && (
                    <Box sx={{
                      position: 'absolute',
                      bottom: 4,
                      right: 4,
                      fontSize: 14,
                      fontWeight: 500,
                      color: '#e65100',
                      bgcolor: '#fff3e0',
                      px: 1,
                      py: 0.25,
                      borderRadius: 1,
                      border: '1px solid #ffb74d',
                      textTransform: 'none',
                      letterSpacing: 0
                    }}>
                      {categoryInfo.name}
                    </Box>
                  )}

                  {!wordRevealing && (
                    <IconButton
                      onClick={() => setWordHidden(!wordHidden)}
                      size="small"
                      sx={{
                        position: 'absolute',
                        top: 4,
                        right: 4,
                        color: '#1976d2',
                        bgcolor: 'rgba(255, 255, 255, 0.5)',
                        '&:hover': { bgcolor: 'rgba(255, 255, 255, 0.8)' }
                      }}
                    >
                      {wordHidden ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                    </IconButton>
                  )}

                  {wordRevealing ? (
                    <Box sx={{
                      position: 'relative',
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}>
                      {countdown > 0 ? (
                        <Typography sx={{
                          fontSize: 28,
                          fontWeight: 'bold',
                          color: '#1976d2',
                          animation: 'pulse 1s infinite'
                        }}>
                          {countdown}
                        </Typography>
                      ) : (
                        <Box sx={{
                          position: 'relative',
                          width: '100%',
                          textAlign: 'center',
                          animation: 'slideDown 0.5s ease-out',
                          '@keyframes slideDown': {
                            '0%': {
                              transform: 'translateY(-100%)',
                              opacity: 0
                            },
                            '100%': {
                              transform: 'translateY(0)',
                              opacity: 1
                            }
                          },
                          '@keyframes pulse': {
                            '0%, 100%': {
                              transform: 'scale(1)',
                              opacity: 1
                            },
                            '50%': {
                              transform: 'scale(1.1)',
                              opacity: 0.8
                            }
                          }
                        }}>
                          {wordHidden ? '••••••••' : (wordVisible === 'Eres el IMPOSTOR' ? '🎭 Eres el IMPOSTOR' : wordVisible ?? '...')}
                        </Box>
                      )}
                    </Box>
                  ) : (
                    <Box sx={{ width: '100%', textAlign: 'center' }}>
                      {wordHidden ? '••••••••' : (wordVisible === 'Eres el IMPOSTOR' ? '🎭 Eres el IMPOSTOR' : wordVisible ?? '...')}
                    </Box>
                  )}
                </Box>
              )}

              {/* For every player, not only the host: the host is the one who pressed the
                  button, the rest of the table is who needs to be told. */}
              {impostorNotice && (
                <Box
                  sx={{
                    mt: 2,
                    mb: 1,
                    p: 1.5,
                    borderRadius: 2,
                    border: '1px solid',
                    borderColor: impostorNotice.tone === 'success' ? '#4caf50' : '#90caf9',
                    bgcolor: impostorNotice.tone === 'success' ? '#e8f5e8' : '#e3f2fd',
                    animation: 'fadeIn 0.5s ease-out',
                    '@keyframes fadeIn': {
                      '0%': { opacity: 0, transform: 'translateY(-10px)' },
                      '100%': { opacity: 1, transform: 'translateY(0)' }
                    }
                  }}
                >
                  <Typography sx={{ color: impostorNotice.tone === 'success' ? '#2e7d32' : '#1565c0', fontSize: 14, textAlign: 'center', fontWeight: 'bold' }}>
                    {impostorNotice.text}
                  </Typography>
                </Box>
              )}
              {isRoundActive && foundImpostorCount > 0 && (
                <Typography sx={{ mt: 1, fontSize: 14, textAlign: 'center', color: '#1565c0' }}>
                  Impostores encontrados en esta ronda: {foundImpostorCount}
                </Typography>
              )}

              {/* Next word button */}
              {state.isHost && isRoundActive && !wordRevealing && showControls && (
                <>
                  <Stack direction="row" spacing={1} sx={{ mt: 0.5, width: '100%' }}>
                    {showImpostorButton && (
                      <Button
                        variant="contained"
                        color="warning"
                        size="large"
                        sx={{ fontSize: 16, px: 2, py: 1.5, borderRadius: 3, flex: 1, lineHeight: 1.2 }}
                        onClick={reportImpostorFound}
                        disabled={isSubmitting}
                      >
                        {submittingAction === 'impostor-found' && isSubmitting ? '⏳...' : '¡Impostor!'}
                      </Button>
                    )}
                    <Button
                      variant="contained"
                      color="primary"
                      size="large"
                      sx={{ fontSize: 16, px: 2, py: 1.5, borderRadius: 3, flex: 1, lineHeight: 1.2 }}
                      onClick={nextRound}
                      disabled={isSubmitting}
                    >
                      {isSubmitting ? '⏳...' : 'Siguiente palabra'}
                    </Button>
                  </Stack>
                </>
              )}
            </Box>
          </Card>

          {/* Card 2: Jugadores */}
          <Card sx={{ maxWidth: 430, width: '100%', mb: 2, p: { xs: 2, sm: 3 }, boxShadow: 4, textAlign: 'left', bgcolor: '#ffccbc' }}>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 700, color: '#e64a19', mb: 2 }}>
                🧑‍🤝‍🧑 Jugadores
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, 1fr)',
                  columnGap: 1.5,
                  gap: 1,
                  width: '100%',
                  alignItems: 'center'
                }}
              >
                {state.game.players.map(p => (
                  <Box key={p.id} sx={{ position: 'relative', display: 'flex', justifyContent: 'center', width: '100%' }}>
                    <Chip
                      label={p.name}
                      color={p.id === playerId ? 'primary' : 'default'}
                      sx={{ fontSize: 14, px: 1.25, width: '100%', justifyContent: 'center' }}
                    />
                    {p.id === playerId ? (
                      <Button
                        size="small"
                        onClick={() => {
                          if (!confirm('¿Está seguro que deseas abandonar la partida?')) return;
                          leaveGame();
                        }}
                        disabled={isSubmitting}
                        sx={{
                          position: 'absolute',
                          top: -8,
                          right: -8,
                          minWidth: 20,
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          bgcolor: '#f44336',
                          color: 'white',
                          fontSize: 16,
                          fontWeight: 'bold',
                          p: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          '&:hover': {
                            bgcolor: '#d32f2f'
                          },
                          zIndex: 1
                        }}
                      >
                        ×
                      </Button>
                    ) : ((allowAllKick && p.id !== playerId) || (!allowAllKick && state.isHost && p.id !== playerId)) && (
                      <Button
                        size="small"
                        onClick={() => kickPlayer(p.id, p.name)}
                        disabled={isSubmitting || isKicking}
                        sx={{
                          position: 'absolute',
                          top: -8,
                          right: -8,
                          minWidth: 20,
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          bgcolor: '#f44336',
                          color: 'white',
                          fontSize: 16,
                          fontWeight: 'bold',
                          p: 0,
                          '&:hover': {
                            bgcolor: '#d32f2f'
                          },
                          zIndex: 1
                        }}
                      >
                        ×
                      </Button>
                    )}
                  </Box>
                ))}
              </Box>

              {state.isHost && (
                <Button
                  variant="contained"
                  color="error"
                  size="large"
                  sx={{ fontSize: 18, px: 3, py: 1.5, borderRadius: 3, width: '100%', mt: 2 }}
                  onClick={closeGame}
                  disabled={isSubmitting}
                >
                  {submittingAction === 'close' ? '⏳ Finalizando...' : '🏁 Finalizar Partida'}
                </Button>
              )}
            </Box>
          </Card>
        </>
      )}
      {!isRoundActive && !showRecoveringState && (
        <Card sx={{ maxWidth: 430, width: '100%', p: { xs: 2, sm: 3 }, boxShadow: 2, textAlign: 'left', bgcolor: '#fff', mb: 2 }}>
          <Typography variant="h6" sx={{ color: '#e64a19', mb: 1 }}>
            Reglas rápidas
          </Typography>
          <List>
            <ListItem>
              <ListItemText primary="El host inicia rondas. Cada ronda: palabra para todos menos el impostor." />
            </ListItem>
            <ListItem>
              <ListItemText primary="Cada palabra rota el orden: quien empezaba pasa al final." />
            </ListItem>
            <ListItem>
              <ListItemText primary="Solo el host puede pasar al siguiente turno." />
            </ListItem>
            <ListItem>
              <ListItemText primary="Conversen y traten de descubrir al impostor." />
            </ListItem>
          </List>
        </Card>
      )}
    </Box>
  );
}
