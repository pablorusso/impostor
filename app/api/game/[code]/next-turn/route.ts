import { failureResponse, json, playerRoute } from '../../../../../lib/api';
import { emit } from '../../../../../lib/events';
import { nextTurn } from '../../../../../lib/game-store';

export const POST = playerRoute(async ({ code, playerId }) => {
  const result = await nextTurn(code, playerId);
  if (!result.ok) return failureResponse(result.error);

  await emit(code, 'next-turn');
  return json({ ok: true });
});
