'use client';

import { useEffect, useState } from 'react';
import { GameSession } from './useGameSession';

export type SubmittingAction = 'start' | 'next-round' | 'next-turn' | 'impostor-found' | 'close' | 'leave';

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  return typeof data?.error === 'string' ? data.error : fallback;
}

/**
 * The things a player can do in a game, and whether one of them is being sent. Each action
 * asks the server for the state once it succeeds, so the screen never depends on the action's
 * own Pusher event making it back.
 */
export function useGameActions(code: string, session: GameSession) {
  const { state, setState, playerId, refresh, discardPendingRefresh, actionInFlightRef } = session;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<SubmittingAction | null>(null);
  const [isKicking, setIsKicking] = useState(false);

  // A new round is what a round request was waiting for: its buttons can be used again.
  const roundId = state?.round?.id;
  useEffect(() => {
    if (!roundId) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setIsSubmitting(false);
    setSubmittingAction(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [roundId]);

  // Starts the first round or the next one. On success the buttons stay disabled until the
  // new round shows up in the state: the effect above re-enables them.
  async function requestRound(action: 'start' | 'next-round') {
    if (isSubmitting || isKicking) return;
    setIsSubmitting(true);
    setSubmittingAction(action);
    try {
      const path = action === 'start' ? 'start-round' : 'next-round';
      const res = await fetch(`/api/game/${code}/${path}`, { method: 'POST' });
      if (!res.ok) throw new Error(await errorMessage(res, 'No se pudo iniciar la ronda'));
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

  async function nextTurn() {
    if (!state || !state.isHost || !state.currentTurnPlayer || isSubmitting || actionInFlightRef.current) return;

    discardPendingRefresh();

    const originalState = state;
    setIsSubmitting(true);
    actionInFlightRef.current = true;
    setSubmittingAction('next-turn');

    // Optimistic update: the next player in the order gets the turn right away.
    setState(currentState => {
      if (!currentState || !currentState.currentTurnPlayer || !currentState.game.turnOrder) {
        return currentState;
      }

      const turnOrder = currentState.game.turnOrder;
      let currentTurnIndex = currentState.game.currentTurnIndex;
      if (currentTurnIndex === undefined) {
        currentTurnIndex = turnOrder.findIndex(id => id === currentState.currentTurnPlayer!.id);
      }
      if (currentTurnIndex === -1) {
        return currentState;
      }

      const nextTurnIndex = (currentTurnIndex + 1) % turnOrder.length;
      const nextPlayer = currentState.game.players.find(p => p.id === turnOrder[nextTurnIndex]);
      if (!nextPlayer) {
        return currentState;
      }

      return {
        ...currentState,
        currentTurnPlayer: nextPlayer,
        isMyTurn: nextPlayer.id === playerId,
        game: {
          ...currentState.game,
          currentTurnIndex: nextTurnIndex
        }
      };
    });

    try {
      const res = await fetch(`/api/game/${code}/next-turn`, { method: 'POST' });
      if (!res.ok) {
        console.warn('[Optimistic] Next turn failed on server, reverting state.');
        setState(originalState);
      } else {
        // Replaces the optimistic state with the server's.
        refresh();
      }
    } catch (error) {
      console.error('Error during next turn:', error);
      setState(originalState);
    } finally {
      setIsSubmitting(false);
      actionInFlightRef.current = false;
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
      if (!res.ok) throw new Error(await errorMessage(res, 'No se pudo cerrar la partida'));
      window.location.href = '/';
    } catch (error) {
      console.error('Failed to close game:', error);
      alert('No se pudo cerrar la partida. Intenta nuevamente.');
      setIsSubmitting(false);
      setSubmittingAction(null);
    }
  }

  async function leaveGame() {
    if (!confirm('¿Está seguro que deseas abandonar la partida?')) return;

    setIsSubmitting(true);
    setSubmittingAction('leave');
    try {
      const res = await fetch(`/api/game/${code}/leave`, { method: 'POST' });

      if (res.ok) {
        window.location.href = '/';
      } else {
        const message = await errorMessage(res, 'No se pudo abandonar la partida');
        console.error('Failed to leave game:', message);
        alert(`Error al abandonar partida: ${message}`);
        refresh();
      }
    } catch (error) {
      console.error('Network error leaving game:', error);
      alert('Error de red al abandonar partida');
      refresh();
    } finally {
      setIsSubmitting(false);
      setSubmittingAction(null);
    }
  }

  async function kickPlayer(targetPlayerId: string, playerName: string) {
    if (isKicking) return;
    if (!playerId || !state) return;
    if (!state.game.allowAllKick && !state.isHost) return;
    if (targetPlayerId === playerId) return;

    if (!confirm(`¿Estás seguro de que quieres expulsar a ${playerName}?`)) {
      return;
    }

    discardPendingRefresh();

    const originalState = state;
    setIsKicking(true);

    // Optimistic update: the player disappears from the list right away.
    setState(currentState => {
      if (!currentState) return null;
      return {
        ...currentState,
        game: {
          ...currentState.game,
          players: currentState.game.players.filter(p => p.id !== targetPlayerId)
        }
      };
    });

    try {
      const res = await fetch(`/api/game/${code}/kick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPlayerId })
      });

      if (!res.ok) {
        const message = await errorMessage(res, 'No se pudo expulsar al jugador');
        console.error('Error kicking player:', message);
        alert(`Error al expulsar jugador: ${message}`);
        setState(originalState);
      } else {
        // Replaces the optimistic state with the server's.
        refresh();
      }
    } catch (error) {
      console.error('Network error kicking player:', error);
      alert('Error de red al expulsar jugador');
      setState(originalState);
    } finally {
      setIsKicking(false);
    }
  }

  return {
    isSubmitting,
    submittingAction,
    isKicking,
    startRound: () => requestRound('start'),
    nextRound: () => requestRound('next-round'),
    nextTurn,
    reportImpostorFound,
    closeGame,
    leaveGame,
    kickPlayer,
  };
}

export type GameActions = ReturnType<typeof useGameActions>;
