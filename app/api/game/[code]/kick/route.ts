import { badRequest, failureResponse, json, playerRoute, readBody } from '../../../../../lib/api';
import { emit } from '../../../../../lib/events';
import { kickPlayer } from '../../../../../lib/game-store';

export const POST = playerRoute(async ({ req, code, playerId }) => {
  const { targetPlayerId } = await readBody(req);
  if (typeof targetPlayerId !== 'string' || !targetPlayerId) return badRequest('Datos incompletos');

  const result = await kickPlayer(code, playerId, targetPlayerId);
  if (!result.ok) return failureResponse(result.error);

  await emit(code, 'player-leave', { playerId: targetPlayerId });
  return json({ ok: true });
});
