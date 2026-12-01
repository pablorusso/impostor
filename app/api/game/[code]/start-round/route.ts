import { failureResponse, json, playerRoute } from '../../../../../lib/api';
import { emit } from '../../../../../lib/events';
import { startRound } from '../../../../../lib/game-store';

export const POST = playerRoute(async ({ code, playerId }) => {
  const result = await startRound(code, playerId);
  if (!result.ok) return failureResponse(result.error);

  await emit(code, 'round-start');
  return json({ ok: true });
});
