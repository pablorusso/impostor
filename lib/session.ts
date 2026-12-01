import { createHash, randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

// A player is whoever holds a session token. The token lives in an HttpOnly cookie, so page
// scripts cannot read it and it never appears in a URL or a response body. The id that the
// other players get to see is a hash of the token: knowing someone's id is not enough to act
// as them, and nothing has to be stored to map one to the other.

const SESSION_COOKIE = 'impostor_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
/** 32 random bytes in base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface Session {
  playerId: string;
  /** Set when the token was created for this request and still has to reach the browser. */
  newToken?: string;
}

export function playerIdFromToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url').slice(0, 22);
}

/** The id of the player making the request, or null when the request carries no session. */
export function getSessionPlayerId(req: NextRequest): string | null {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  return playerIdFromToken(token);
}

/** The caller's session, creating one for a browser that does not have it yet. */
export function ensureSession(req: NextRequest): Session {
  const playerId = getSessionPlayerId(req);
  if (playerId) return { playerId };

  const newToken = randomBytes(32).toString('base64url');
  return { playerId: playerIdFromToken(newToken), newToken };
}

/** Sends a newly created token to the browser. Does nothing for a session that already existed. */
export function attachSession<T extends NextResponse>(response: T, session: Session): T {
  if (session.newToken) {
    response.cookies.set(SESSION_COOKIE, session.newToken, {
      httpOnly: true,
      // Lax keeps other sites from making this browser act on a game, while a link to a game
      // opened from a chat app still arrives with the session.
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  }
  return response;
}
