import { NextRequest, NextResponse } from 'next/server';
import { emit } from './events';
import { Failure, leaveGame } from './game-store';
import { StoreUnavailableError } from './kv';
import { getSessionPlayerId } from './session';
import { parseCode } from './validation';

// Shared plumbing for the route handlers: one response shape, one place that turns a failed
// operation into an HTTP status, one place that catches a store outage.

const NO_STORE = { 'Cache-Control': 'no-store' };

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

/** An error response. `reason` is a stable identifier for clients; `error` is text for people. */
export function errorResponse(status: number, reason: string, message: string): NextResponse {
  return json({ ok: false, reason, error: message }, status);
}

const FAILURES: Record<Failure, { status: number; message: string }> = {
  not_found: { status: 404, message: 'La partida no existe' },
  forbidden: { status: 403, message: 'No tienes permiso para hacer esto' },
  not_in_game: { status: 403, message: 'El jugador no está en la partida' },
  name_taken: { status: 409, message: 'Ya hay alguien con ese nombre en la sala' },
  game_full: { status: 409, message: 'La sala está llena' },
  round_active: { status: 409, message: 'Ya hay una ronda en curso' },
  no_round: { status: 409, message: 'No hay una ronda en curso' },
  not_enough_players: { status: 409, message: 'No hay suficientes jugadores' },
  busy: { status: 503, message: 'La partida está ocupada, intenta de nuevo' },
};

export function failureResponse(failure: Failure): NextResponse {
  const { status, message } = FAILURES[failure];
  return errorResponse(status, failure, message);
}

export const unauthenticated = () => errorResponse(401, 'no_session', 'No estás en esta partida');
export const badRequest = (message: string) => errorResponse(400, 'invalid', message);
export const gameNotFound = () => failureResponse('not_found');

/** The JSON object in the request body, or an empty object when there is none. */
export async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await req.json();
    return data !== null && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Wraps a route handler so a store outage answers 503 instead of looking like "the game does
 * not exist": clients treat a 404 as the end of the game and a 503 as something to retry.
 */
export function route<P = Record<string, never>>(
  handler: (req: NextRequest, params: P) => Promise<Response>
) {
  return async (req: NextRequest, context: { params: Promise<P> }): Promise<Response> => {
    try {
      return await handler(req, await context.params);
    } catch (error) {
      if (error instanceof StoreUnavailableError) {
        console.error('[api] store unavailable:', error);
        return errorResponse(503, 'unavailable', 'Servicio no disponible, intenta de nuevo');
      }
      console.error('[api] unexpected error:', error);
      return errorResponse(500, 'error', 'Error interno');
    }
  };
}

/**
 * A route under /api/game/[code] that only a player with a session may call. The handler
 * receives the normalized code and the caller's id; whether that player may perform the
 * action is decided by the operation it calls.
 */
export function playerRoute(
  handler: (context: { req: NextRequest; code: string; playerId: string }) => Promise<Response>
) {
  return route<{ code: string }>(async (req, params) => {
    const code = parseCode(params.code);
    if (!code) return gameNotFound();
    const playerId = getSessionPlayerId(req);
    if (!playerId) return unauthenticated();
    return handler({ req, code, playerId });
  });
}

/**
 * Takes the player out of the game they were in before joining `code`. A player is in one
 * game at a time, and the server enforces it so it holds whatever the client does.
 */
export async function leavePreviousGame(playerId: string, previousCode: string | null, code: string): Promise<void> {
  if (!previousCode || previousCode === code) return;
  const result = await leaveGame(previousCode, playerId);
  if (result.ok && !result.closed) await emit(previousCode, 'player-leave', { playerId });
}
