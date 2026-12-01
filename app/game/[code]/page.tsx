"use client";
import { use, useEffect, useState, useCallback, useRef } from 'react';
import Pusher from 'pusher-js';
import { PlayerState } from '../../../lib/types';
import { Box, Button, Card, Typography, TextField, Chip, Stack, Divider, List, ListItem, ListItemText, IconButton } from '@mui/material';
import { Visibility, VisibilityOff, ContentCopy, Check } from '@mui/icons-material';
import { useConnection } from '../../contexts/ConnectionContext';
import { CATEGORY_DISPLAY_INFO } from '../../../lib/words';
import { PlayerSession } from '../../../lib/player-session';
// Detectar Safari
function isSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  return /Safari/.test(ua) && !/Chrome/.test(ua) && !/Chromium/.test(ua);
}

function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

// Leer playerId sólo en cliente tras el montaje para evitar discrepancias SSR/CSR y errores de hidratación.
function readPlayerIdClient(): string | undefined {
  const pidParam = new URLSearchParams(window.location.search).get('pid');
  const stored = sessionStorage.getItem('playerId');
  return pidParam || stored || undefined;
}

// Función para detectar si perdimos la sesión del juego
function detectSessionLoss(data: any, playerId: string): boolean {
  if (!data || !data.game || !data.player) {
    console.warn('[Session] Missing game or player data');
    return true;
  }

  // Verificar que nuestro player ID existe en la lista de jugadores
  const playerExists = data.game.players.some((p: any) => p.id === playerId);
  if (!playerExists) {
    console.warn('[Session] Player ID not found in game players');
    return true;
  }

  return false;
}

// Función de recuperación automática para Safari
async function safariRecovery(code: string, currentPlayerId: string): Promise<string | null> {
  if (!isSafari()) return null;

  try {
    console.log('[Safari] Attempting session recovery');

    // Intentar obtener información del juego sin playerId
    const gameRes = await fetch(`/api/game/${code}/state`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache'
      }
    });

    if (!gameRes.ok) return null;

    const gameData = await gameRes.json();
    if (!gameData || !gameData.game) return null;

    // Buscar si hay un jugador con el mismo nombre que tenemos guardado
    const savedName = sessionStorage.getItem('playerName');
    if (!savedName) return null;

    const existingPlayer = gameData.game.players.find((p: any) =>
      p.name.toLowerCase() === savedName.toLowerCase()
    );

    if (existingPlayer) {
      console.log('[Safari] Found existing player, recovering session');
      sessionStorage.setItem('playerId', existingPlayer.id);
      return existingPlayer.id;
    }

  } catch (error) {
    console.warn('[Safari] Recovery failed:', error);
  }

  return null;
}

export default function GameLobby({ params }: { params: Promise<{ code: string }> }) {
  const code = use(params).code.toUpperCase();
  const [playerId, setPlayerId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [state, setState] = useState<PlayerState | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wordRevealing, setWordRevealing] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [lastRoundId, setLastRoundId] = useState<string | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [defaultName, setDefaultName] = useState('');
  const [autoJoinAttempted, setAutoJoinAttempted] = useState(false);
  const [autoJoining, setAutoJoining] = useState(false);
  const [initializing, setInitializing] = useState(true);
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
  const hasInitializedNameRef = useRef(false);
  const impostorNoticeTimeoutRef = useRef<number | null>(null);
  // Only the turn-change effect reads this, so it is a ref: updating it must not re-render.
  const wasMyTurnRef = useRef(false);
  // Delayed retries go through this ref so they run the refresh built for the current
  // playerId, not the one captured when the retry was scheduled.
  const refreshRef = useRef<(pIdToUse?: string) => Promise<void>>(async () => {});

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

  // Inicializar nombre por defecto una sola vez al montar
  useEffect(() => {
    if (hasInitializedNameRef.current) return;
    hasInitializedNameRef.current = true;

    const savedName = PlayerSession.getLastPlayerName();
    if (savedName) {
      // The saved name lives in localStorage, which does not exist while this component
      // renders on the server, so it can only be applied after mount.
      /* eslint-disable react-hooks/set-state-in-effect */
      setDefaultName(savedName);
      setName(savedName);
      /* eslint-enable react-hooks/set-state-in-effect */
    } else if (!playerId) {
      // Sin nombre cargado, volver al home para completarlo
      if (typeof window !== 'undefined') {
        window.location.href = '/';
      }
    }
  }, [playerId]);

  const refresh = useCallback(async (pIdToUse?: string) => {
    const finalPlayerId = pIdToUse || playerId;
    if (!finalPlayerId) return;
    const refreshToken = ++refreshTokenRef.current;

    try {
      // Abort previous request if exists
      if (refreshAbortControllerRef.current) {
        refreshAbortControllerRef.current.abort();
      }

      const controller = new AbortController();
      refreshAbortControllerRef.current = controller;

      // Timeout más conservador para Vercel con headers específicos
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      console.log(`[Refresh] Fetching state for player: ${finalPlayerId}`);

      const res = await fetch(`/api/game/${code}/state?pid=${finalPlayerId}&_t=${Date.now()}`, {
        signal: controller.signal,
        cache: 'no-store', // Evitar cache en Vercel
        headers: {
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache'
        }
      });

      clearTimeout(timeoutId);
      // If we are here, the request finished. Clear the ref if it's still us.
      if (refreshAbortControllerRef.current === controller) {
        refreshAbortControllerRef.current = null;
      }

      if (res.status === 404) {
        console.log('[Refresh] Game not found (404), redirecting to home');
        // Sala cerrada o no existe: limpiar completamente y redirigir
        sessionStorage.clear();
        setState(null);
        setPlayerId(undefined);
        setName('');
        if (typeof window !== 'undefined') {
          window.location.href = '/';
        }
        return;
      }

      if (res.ok) {
        const data = await res.json();
        console.log('[Refresh] Received data:', {
          hasGame: !!data?.game,
          hasPlayer: !!data?.player,
          playerName: data?.player?.name
        });

        // Detectar pérdida de sesión
        if (detectSessionLoss(data, finalPlayerId)) {
          console.warn('[Refresh] Session loss detected');

          // Intentar recuperación automática para Safari
          if (isSafari()) {
            const recoveredId = await safariRecovery(code, finalPlayerId);
            if (recoveredId) {
              console.log('[Safari] Session recovered successfully');
              setPlayerId(recoveredId);
              // Reintentar con el ID recuperado
              setTimeout(() => refreshRef.current(), 1000);
              return;
            }
          }

          // Si no se puede recuperar, limpiar y redirigir
          console.log('[Refresh] Cannot recover session, redirecting to home');
          sessionStorage.clear();
          setState(null);
          setPlayerId(undefined);
          // Solo limpiar nombre si ya estaba conectado
          if (finalPlayerId) {
            setName('');
          }
          if (typeof window !== 'undefined') {
            window.location.href = '/';
          }
          return;
        }

        // Verificar integridad completa de los datos
        if (data && data.game && data.player && data.player.name) {
          // Guardar nombre del jugador para posible recuperación
          sessionStorage.setItem('playerName', data.player.name);
          if (refreshToken !== refreshTokenRef.current) {
            return;
          }
          setState(data);
        } else {
          console.warn('[Refresh] Incomplete data received, structure check failed');
          // Intentar una vez más después de un delay
          setTimeout(() => {
            if (finalPlayerId) {
              console.log('[Refresh] Retrying after invalid data...');
              refreshRef.current();
            }
          }, 3000);
        }
      } else {
        console.warn(`[Refresh] Server returned status ${res.status}, retrying...`);
        // Reintentar después de un delay
        setTimeout(() => {
          if (finalPlayerId) refreshRef.current();
        }, 3000);
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        console.log('[Refresh] Request aborted/cancelled (new request started or timeout)');
        return; // Do not retry aborted requests
      } else {
        console.warn('[Refresh] Network error:', error);
      }
      // Reintentar después de un delay más largo
      setTimeout(() => {
        if (finalPlayerId) {
          console.log('[Refresh] Retrying after error...');
          refreshRef.current();
        }
      }, 5000);
    }
  }, [playerId, code]);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  // Inicializar playerId tras montaje.
  useEffect(() => {
    if (playerId === undefined) {
      // Check URL parameter first, then fall back to persistent system
      const urlPid = readPlayerIdClient();
      const pid = urlPid || PlayerSession.getPlayerId();

      // Check if player has an active game first
      const checkActiveGame = async () => {
        try {
          const res = await fetch(`/api/player/${pid}/status`);
          if (res.ok) {
            const status = await res.json();
            if (status.inGame && status.currentGameCode) {
              // If player has an active game but it's not this one, redirect
              if (status.currentGameCode !== code) {
                window.location.href = `/game/${status.currentGameCode}?pid=${pid}`;
                return;
              }
              // If it's this game, try to auto-join
              setPlayerId(pid);
              return;
            }
          }
        } catch (error) {
          console.error('Error checking player status:', error);
        }

        // Continue with normal validation if no active game
        try {
          const res = await fetch(`/api/game/${code}/state?pid=${pid}`);
          if (res.ok) {
            const data = await res.json();
            // Verificar que el jugador tenga nombre y esté correctamente registrado
            if (data && data.player && data.player.name && !detectSessionLoss(data, pid)) {
              sessionStorage.setItem('playerId', pid);
              sessionStorage.setItem('playerName', data.player.name);
              setPlayerId(pid);
            } else {
              console.warn('[Init] Session validation failed, attempting recovery');

              // Intentar recuperación para Safari
              if (isSafari()) {
                const recoveredId = await safariRecovery(code, pid);
                if (recoveredId) {
                  console.log('[Init] Safari recovery successful');
                  sessionStorage.setItem('playerId', recoveredId);
                  setPlayerId(recoveredId);
                  return;
                }
              }

              // Si no se puede recuperar, limpiar sesión y dejar que auto-join actúe si hay nombre
              console.log('[Init] Cannot recover, clearing session and retrying auto-join if name exists');
              sessionStorage.clear();
              setPlayerId(undefined);
              setAutoJoinAttempted(false);
              setAutoJoining(false);
            }
          } else {
            console.warn('[Init] Invalid playerId, attempting recovery');

            // Intentar recuperación para Safari
            if (isSafari()) {
              const recoveredId = await safariRecovery(code, pid);
              if (recoveredId) {
                console.log('[Init] Safari recovery successful');
                sessionStorage.setItem('playerId', recoveredId);
                setPlayerId(recoveredId);
                return;
              }
            }

            // Si no se puede recuperar, limpiar session y permitir auto-join
            sessionStorage.clear();
            setPlayerId(undefined);
            setAutoJoinAttempted(false);
            setAutoJoining(false);
          }
        } catch (error) {
          console.warn('[Init] Network error, attempting recovery');

          // Intentar recuperación para Safari
          if (isSafari()) {
            const recoveredId = await safariRecovery(code, pid);
            if (recoveredId) {
              console.log('[Init] Safari recovery successful');
              sessionStorage.setItem('playerId', recoveredId);
              setPlayerId(recoveredId);
              return;
            }
          }

          // En caso de error de red, limpiar session y reintentar auto-join si hay nombre
          sessionStorage.clear();
          setPlayerId(undefined);
          setAutoJoinAttempted(false);
          setAutoJoining(false);
        }
      };

      checkActiveGame().finally(() => {
        setInitializing(false);
      });
    } else {
      // A player id is already known, so there is no lookup to wait for.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setInitializing(false);
    }
  }, [playerId, code]);

  const { setConnectionStatus, setRetryCount } = useConnection();
  const lastStateRef = useRef<string | null>(null);

  // Reemplazo de Polling por Pusher
  useEffect(() => {
    if (!playerId || !process.env.NEXT_PUBLIC_PUSHER_KEY) return;

    console.log('[Pusher] Initializing connection...');
    setConnectionStatus('connecting');

    const PusherClient = new Pusher(process.env.NEXT_PUBLIC_PUSHER_KEY, {
      cluster: process.env.NEXT_PUBLIC_PUSHER_CLUSTER!,
      authEndpoint: `/api/pusher/auth`,
      auth: {
        headers: {
          'x-player-id': playerId,
        },
      },
    });

    const channelName = `private-game-${code.toUpperCase()}`;
    const channel = PusherClient.subscribe(channelName);

    channel.bind('pusher:subscription_succeeded', () => {
      console.log(`[Pusher] Successfully subscribed to channel ${channelName}`);
      setConnectionStatus('connected');
      setRetryCount(0);
      // Realizar una actualización inicial al conectar para asegurar sincronización
      refresh();
    });

    channel.bind('pusher:subscription_error', (status: number) => {
      console.error(`[Pusher] Subscription failed with status ${status}`);
      setConnectionStatus('error');
      // Si el error es de autorización, podría ser un problema de sesión
      if (status === 403) {
        console.error('[Pusher] Auth error, session might be invalid. Redirecting...');
        sessionStorage.clear();
        window.location.href = '/';
      }
    });

    const handleGameUpdate = (data: any) => {
      console.log('[Pusher] Received "game-update" event:', data);
      if (data?.type === 'impostor-found') {
        const allFound = data?.allFound === true;
        setImpostorNotice({
          text: allFound
            ? 'Se encontraron todos los impostores. Comienza una nueva ronda.'
            : 'Se encontro un impostor. Aun quedan impostores.',
          tone: allFound ? 'success' : 'info'
        });
        if (impostorNoticeTimeoutRef.current) {
          window.clearTimeout(impostorNoticeTimeoutRef.current);
        }
        impostorNoticeTimeoutRef.current = window.setTimeout(() => {
          setImpostorNotice(null);
          impostorNoticeTimeoutRef.current = null;
        }, 4000);
      }
      // En lugar de actualizar el estado directamente con el payload,
      // refrescamos desde el servidor para obtener la vista de estado
      // personalizada y segura para este jugador.
      refresh();
    };

    channel.bind('game-update', handleGameUpdate);

    // Manejo de la conexión general
    PusherClient.connection.bind('connected', () => {
      console.log('[Pusher] Connection established');
      setConnectionStatus('connected');
    });

    PusherClient.connection.bind('error', (err: any) => {
      console.error('[Pusher] Connection error:', err);
      setConnectionStatus('error');
      setRetryCount(prev => prev + 1);
    });

    return () => {
      console.log('[Pusher] Disconnecting...');
      channel.unbind('game-update', handleGameUpdate);
      if (impostorNoticeTimeoutRef.current) {
        window.clearTimeout(impostorNoticeTimeoutRef.current);
        impostorNoticeTimeoutRef.current = null;
      }
      PusherClient.disconnect();
    };
  }, [code, playerId, refresh, setConnectionStatus, setRetryCount]);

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

  const join = useCallback(async () => {
    setJoining(true); setError(null);
    try {
      const currentPlayerId = PlayerSession.getPlayerId();

      // Save player name for future sessions
      PlayerSession.savePlayerName(name);

      const res = await fetch(`/api/game/${code}/join`, {
        method: 'POST',
        body: JSON.stringify({
          playerId: currentPlayerId,
          name
        })
      });
      if (!res.ok) throw new Error('No se pudo unir');
      const data = await res.json();

      // Verificar que la respuesta tenga los datos esperados
      if (data && data.playerId) {
        sessionStorage.setItem('playerId', data.playerId);
        sessionStorage.setItem('playerName', name);
        setPlayerId(data.playerId);
        setName('');
        await refresh(data.playerId);
      } else {
        throw new Error('Respuesta inválida del servidor');
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setJoining(false);
      setAutoJoining(false);
    }
  }, [code, name, refresh]);

  // Auto-unirse si hay nombre guardado y no existe playerId aún
  useEffect(() => {
    if (!playerId && name && !initializing && !joining && !autoJoinAttempted) {
      // Auto-join fires once, when initialization settles; the attempted flag is what
      // keeps this effect from firing it again.
      /* eslint-disable react-hooks/set-state-in-effect */
      setAutoJoinAttempted(true);
      setAutoJoining(true);
      /* eslint-enable react-hooks/set-state-in-effect */
      join();
    }
  }, [playerId, name, initializing, joining, autoJoinAttempted, join]);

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

  async function startRound() {
    if (isSubmitting || isKicking) return;
    setIsSubmitting(true);
    setSubmittingAction('start');
    try {
      await fetch(`/api/game/${code}/start-round`, { method: 'POST' });
      // On success, Pusher will trigger a refresh. The useEffect that detects 
      // a new round will be responsible for setting isSubmitting to false.
    } catch (error) {
      console.error('Failed to start round:', error);
      setIsSubmitting(false); // Reset on error
      setSubmittingAction(null);
      refresh(); // Fetch true state on error
    }
  }
  async function nextRound() {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setSubmittingAction('next-round');
    try {
      await fetch(`/api/game/${code}/next-round`, { method: 'POST' });
      // On success, Pusher will trigger a refresh.
    } catch (error) {
      console.error('Failed to go to next round:', error);
      setIsSubmitting(false); // Reset on error
      setSubmittingAction(null);
      refresh();
    }
  }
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
      const res = await fetch(`/api/game/${code}/next-turn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId })
      });
      if (!res.ok) {
        console.warn('[Optimistic] Next turn failed on server, reverting state.');
        setState(originalState); // Revert to pre-optimistic state on failure
      }
      // On success, the Pusher event will arrive with the canonical state,
      // overwriting the optimistic one.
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
      const res = await fetch(`/api/game/${code}/impostor-found`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId })
      });
      if (!res.ok) {
        console.warn('Failed to report impostor found');
        refresh();
      }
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
      // Solo limpiar sesión y redirigir cuando el servidor confirma
      sessionStorage.clear();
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
      const res = await fetch(`/api/game/${code}/leave`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ playerId })
      });

      if (res.ok) {
        // Only clear session and redirect on success
        sessionStorage.clear();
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
        body: JSON.stringify({
          playerId,
          targetPlayerId
        })
      });

      if (!res.ok) {
        const errorData = await res.json();
        console.error('Error kicking player:', errorData.error);
        alert(`Error al expulsar jugador: ${errorData.error}`);
        // Revert on failure
        setState(originalState);
      }
      // On success, Pusher will trigger a full refresh anyway, which is fine.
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
  const showJoinForm = !playerId && !joining && !autoJoining;
  const showRecoveringState = !!(playerId && !state && !initializing);
  const allowAllKick = state?.game?.allowAllKick !== false;
  const rawImpostorMin = Number(state?.game?.impostorCountMin);
  const rawImpostorMax = Number(state?.game?.impostorCountMax);
  const safeImpostorMin = Number.isFinite(rawImpostorMin) ? Math.max(1, Math.floor(rawImpostorMin)) : 1;
  const safeImpostorMax = Number.isFinite(rawImpostorMax) ? Math.max(1, Math.floor(rawImpostorMax)) : safeImpostorMin;
  const maxImpostors = Math.max(safeImpostorMin, safeImpostorMax);
  const minPlayersToStart = maxImpostors + 2;
  const showImpostorButton = safeImpostorMin !== safeImpostorMax;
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
                onKeyPress={(e) => {
                  if (e.key === 'Enter' && name && !joining) {
                    join();
                  }
                }}
              />
              <Button variant="contained" color="primary" size="large" sx={{ fontSize: 18, px: 3, py: 1.2, borderRadius: 3 }} disabled={!name || joining} onClick={join}>
                {joining ? '⏳ Uniendo...' : '✅ Unirse'}
              </Button>
            </Stack>
            {error && <Typography color="error" sx={{ fontSize: 16 }}>{error}</Typography>}
          </Box>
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

              {/* Next word button */}
              {state.isHost && isRoundActive && !wordRevealing && showControls && (
                <>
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
