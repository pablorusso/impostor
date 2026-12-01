import { failureResponse, json, playerRoute } from '../../../../../lib/api';
import { emit } from '../../../../../lib/events';
import { leaveGame } from '../../../../../lib/game-store';

export const POST = playerRoute(async ({ code, playerId }) => {
  const result = await leaveGame(code, playerId);
  if (!result.ok) return failureResponse(result.error);

  if (!result.closed) await emit(code, 'player-leave', { playerId });
  return json({ ok: true });
});
