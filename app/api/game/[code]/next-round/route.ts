import { nextRound } from '../../../../../lib/redis-store';
import { emit } from '../../../../../lib/events';

export async function POST(_: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const ok = await nextRound(code);
  if (ok) emit(code, 'round-next');
  return new Response(JSON.stringify({ ok }), { status: ok ? 200 : 400 });
}
