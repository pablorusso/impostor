import { json, route } from '../../../../lib/api';
import { getPlayerGameCode } from '../../../../lib/game-store';
import { getSessionPlayerId } from '../../../../lib/session';

export const dynamic = 'force-dynamic';

/** Whether the browser making the request is in a game, and which one. */
export const GET = route(async (req) => {
  const playerId = getSessionPlayerId(req);
  const currentGameCode = playerId ? await getPlayerGameCode(playerId) : null;
  return json(currentGameCode ? { inGame: true, currentGameCode } : { inGame: false });
});
