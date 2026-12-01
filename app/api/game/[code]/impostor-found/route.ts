import { failureResponse, json, playerRoute } from '../../../../../lib/api';
import { emit } from '../../../../../lib/events';
import { reportImpostorFound } from '../../../../../lib/game-store';

export const POST = playerRoute(async ({ code, playerId }) => {
  const result = await reportImpostorFound(code, playerId);
  if (!result.ok) return failureResponse(result.error);

  await emit(code, 'impostor-found', { allFound: result.allFound });
  return json({ ok: true, allFound: result.allFound });
});
