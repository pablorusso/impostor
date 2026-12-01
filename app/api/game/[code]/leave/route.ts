import { leaveGame } from '../../../../../lib/redis-store';
import { emit } from '../../../../../lib/events';

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { playerId } = await request.json();
  
  if (!playerId) {
    return new Response(JSON.stringify({ ok: false, error: 'Player ID required' }), { status: 400 });
  }

  const success = await leaveGame(code, playerId);
  if (success) {
    emit(code, 'player-leave');
  }
  
  return new Response(JSON.stringify({ ok: success }), { status: success ? 200 : 400 });
}