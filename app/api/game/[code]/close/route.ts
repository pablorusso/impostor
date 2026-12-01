import { closeGame } from '../../../../../lib/redis-store';
import { emit } from '../../../../../lib/events';

export async function POST(_: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const ok = await closeGame(code);
  if (ok) emit(code, 'game-close');
  return new Response(JSON.stringify({ ok }), { status: ok ? 200 : 404 });
}
