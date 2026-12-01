import { NextRequest } from 'next/server';
import { getStore } from './kv';

function clientAddress(req: NextRequest): string {
  // The hosting platform puts the address it saw first in this header; later entries come
  // from proxies in between.
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0].trim();
  return forwarded || req.headers.get('x-real-ip') || 'unknown';
}

/**
 * Whether this client already made more than `limit` requests of the given kind in the
 * current window. Only the endpoints that create data are limited: they are the ones that
 * could be used to fill the store.
 */
export async function isRateLimited(
  req: NextRequest,
  action: string,
  limit: number,
  windowSeconds: number
): Promise<boolean> {
  try {
    const count = await getStore().increment(`rate:${action}:${clientAddress(req)}`, windowSeconds);
    return count > limit;
  } catch (error) {
    // The limiter is a safeguard, not part of the game: if the counter cannot be read, the
    // request goes ahead and fails on its own if the store really is down.
    console.error('[rate-limit] counter unavailable:', error);
    return false;
  }
}
