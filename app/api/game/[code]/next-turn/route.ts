import { nextTurn } from '../../../../../lib/redis-store';
import { emit } from '../../../../../lib/events';

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let data: any = {};
  try {
    data = await req.json();
  } catch {}
  const playerId = typeof data?.playerId === 'string' ? data.playerId : '';
  const ok = await nextTurn(code, playerId);
  if (ok) {
    emit(code, 'next-turn');
  }
  return new Response(JSON.stringify({ ok }), { status: ok ? 200 : 400 });
}
