import { failureResponse, json, playerRoute } from '../../../../../lib/api';
import { emit } from '../../../../../lib/events';
import { closeGame } from '../../../../../lib/game-store';

export const POST = playerRoute(async ({ code, playerId }) => {
  const result = await closeGame(code, playerId);
  if (!result.ok) return failureResponse(result.error);

  await emit(code, 'game-close');
  return json({ ok: true });
});
