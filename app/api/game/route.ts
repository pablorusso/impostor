import { badRequest, errorResponse, failureResponse, json, leavePreviousGame, readBody, route } from '../../../lib/api';
import { createGame, getPlayerGameCode } from '../../../lib/game-store';
import { isRateLimited } from '../../../lib/rate-limit';
import { attachSession, ensureSession } from '../../../lib/session';
import { parseCategories, parseCustomWords, parseImpostorRange, parseName } from '../../../lib/validation';

export const POST = route(async (req) => {
  if (await isRateLimited(req, 'create', 10, 60)) {
    return errorResponse(429, 'rate_limited', 'Demasiadas partidas creadas, espera un momento');
  }

  const body = await readBody(req);
  const hostName = parseName(body.hostName);
  if (!hostName) return badRequest('Nombre inválido');

  const categories = parseCategories(body.categories);
  const customWords = parseCustomWords(body.words);
  if (!categories || !customWords) return badRequest('Palabras inválidas');
  if (categories.length === 0 && customWords.length === 0) {
    return badRequest('Debe seleccionar al menos una categoría o escribir palabras');
  }

  const impostors = parseImpostorRange(body.impostorCountMin, body.impostorCountMax);
  if (!impostors) return badRequest('Impostores inválidos');

  const session = ensureSession(req);
  const previousCode = await getPlayerGameCode(session.playerId);

  const result = await createGame({
    hostId: session.playerId,
    hostName,
    categories,
    customWords,
    shareCategories: body.shareCategories === true,
    allowAllKick: body.allowAllKick !== false,
    isPublic: body.isPublic === true,
    impostorCountMin: impostors.min,
    impostorCountMax: impostors.max,
  });
  if (!result.ok) return failureResponse(result.error);

  await leavePreviousGame(session.playerId, previousCode, result.code);
  return attachSession(json({ code: result.code }, 201), session);
});
