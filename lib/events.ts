import { pusher } from './pusher';

export type GameEventType =
  | 'player-join'
  | 'player-leave'
  | 'round-start'
  | 'round-next'
  | 'next-turn'
  | 'impostor-found'
  | 'game-close';

export interface GameEvent {
  type: GameEventType;
  code: string;
  timestamp: number;
  playerId?: string;
  allFound?: boolean;
}

/**
 * Tells everyone in a game that its state changed. The event carries no game data: each
 * client answers it by fetching its own view of the state.
 *
 * Callers must await this before responding. A serverless function can be frozen as soon as
 * its response is sent, and an event still in flight at that point may never be delivered.
 * A failed delivery is logged and swallowed: the change itself is already saved, and clients
 * also re-fetch on their own.
 */
export async function emit(
  code: string,
  type: GameEventType,
  extra?: Pick<GameEvent, 'playerId' | 'allFound'>
): Promise<void> {
  const channelName = `private-game-${code}`;
  const payload: GameEvent = { type, code, timestamp: Date.now(), ...extra };

  try {
    await pusher.trigger(channelName, 'game-update', payload);
  } catch (error) {
    console.error(`[pusher] could not emit '${type}' on '${channelName}':`, error);
  }
}
