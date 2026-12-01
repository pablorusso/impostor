import { failureResponse, json, playerRoute } from '../../../../../lib/api';
import { emit } from '../../../../../lib/events';
import { nextRound } from '../../../../../lib/game-store';

export const POST = playerRoute(async ({ code, playerId }) => {
  const result = await nextRound(code, playerId);
  if (!result.ok) return failureResponse(result.error);

  await emit(code, 'round-next');
  return json({ ok: true });
});
