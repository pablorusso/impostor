import { json, route } from '../../../../lib/api';
import { listPublicGames } from '../../../../lib/game-store';

export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  return json({ games: await listPublicGames() });
});
