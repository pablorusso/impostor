import { gameNotFound, json, route } from '../../../../../lib/api';
import { getState } from '../../../../../lib/game-store';
import { getSessionPlayerId } from '../../../../../lib/session';
import { parseCode } from '../../../../../lib/validation';

export const dynamic = 'force-dynamic';

// Anyone holding the code may look at the lobby: that is how the join screen knows the game
// exists. The word and the category only go to the session of a player in the game.
export const GET = route<{ code: string }>(async (req, params) => {
  const code = parseCode(params.code);
  if (!code) return gameNotFound();

  const state = await getState(code, getSessionPlayerId(req) ?? undefined);
  return state ? json(state) : gameNotFound();
});
