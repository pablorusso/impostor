import { badRequest, errorResponse, failureResponse, gameNotFound, json, leavePreviousGame, readBody, route } from '../../../../../lib/api';
import { emit } from '../../../../../lib/events';
import { getPlayerGameCode, joinGame } from '../../../../../lib/game-store';
import { isRateLimited } from '../../../../../lib/rate-limit';
import { attachSession, ensureSession } from '../../../../../lib/session';
import { parseCode, parseName } from '../../../../../lib/validation';

export const POST = route<{ code: string }>(async (req, params) => {
  // A whole table joins from the same network within a minute, so the limit leaves room for that.
  if (await isRateLimited(req, 'join', 60, 60)) {
    return errorResponse(429, 'rate_limited', 'Demasiados intentos, espera un momento');
  }

  const code = parseCode(params.code);
  if (!code) return gameNotFound();

  const name = parseName((await readBody(req)).name);
  if (!name) return badRequest('Nombre inválido');

  const session = ensureSession(req);
  const previousCode = await getPlayerGameCode(session.playerId);

  const result = await joinGame(code, session.playerId, name);
  if (!result.ok) return failureResponse(result.error);

  await leavePreviousGame(session.playerId, previousCode, code);
  await emit(code, 'player-join', { playerId: session.playerId });
  return attachSession(json({ ok: true, playerId: session.playerId }), session);
});
