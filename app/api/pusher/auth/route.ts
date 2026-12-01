import { NextResponse } from 'next/server';
import { route } from '../../../../lib/api';
import { isPlayerInGame } from '../../../../lib/game-store';
import { pusher } from '../../../../lib/pusher';
import { getSessionPlayerId } from '../../../../lib/session';

const forbidden = () => new Response('Forbidden', { status: 403 });

// Pusher calls this before letting a browser listen to a game's private channel. Only the
// session of a player in that game gets through.
export const POST = route(async (req) => {
  const playerId = getSessionPlayerId(req);
  if (!playerId) return forbidden();

  const form = await req.formData().catch(() => null);
  const socketId = form?.get('socket_id');
  const channel = form?.get('channel_name');
  if (typeof socketId !== 'string' || typeof channel !== 'string') {
    return new Response('Bad request', { status: 400 });
  }

  const code = /^private-game-([A-Z0-9]{5})$/.exec(channel)?.[1];
  if (!code || !(await isPlayerInGame(code, playerId))) return forbidden();

  return NextResponse.json(pusher.authorizeChannel(socketId, channel));
});
