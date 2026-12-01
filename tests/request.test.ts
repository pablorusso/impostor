import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest, NextResponse } from 'next/server';
import { isRateLimited } from '../lib/rate-limit';
import { attachSession, ensureSession, getSessionPlayerId, playerIdFromToken } from '../lib/session';
import {
  parseCategories,
  parseCode,
  parseCustomWords,
  parseImpostorRange,
  parseName,
} from '../lib/validation';

const request = (headers: Record<string, string> = {}) => new NextRequest('http://localhost/api/game', { headers });

test('a request without a session cookie has no player', () => {
  assert.equal(getSessionPlayerId(request()), null);
  assert.equal(getSessionPlayerId(request({ cookie: 'impostor_session=short' })), null);
});

test('a new session reaches the browser as an HttpOnly cookie, and identifies the same player afterwards', () => {
  const session = ensureSession(request());
  assert.ok(session.newToken);

  const response = attachSession(NextResponse.json({}), session);
  const cookie = response.headers.get('set-cookie') ?? '';
  assert.match(cookie, /impostor_session=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=lax/i);

  const returning = request({ cookie: `impostor_session=${session.newToken}` });
  assert.equal(getSessionPlayerId(returning), session.playerId);
  assert.deepEqual(ensureSession(returning), { playerId: session.playerId });
  assert.equal(attachSession(NextResponse.json({}), ensureSession(returning)).headers.get('set-cookie'), null);
});

test('the public player id does not reveal the token', () => {
  const token = 'A'.repeat(43);
  const id = playerIdFromToken(token);
  assert.equal(id, playerIdFromToken(token));
  assert.notEqual(id, playerIdFromToken('B'.repeat(43)));
  assert.ok(!token.includes(id) && !id.includes(token));
});

test('names are cleaned and bounded', () => {
  assert.equal(parseName('  Ana   María \n'), 'Ana María');
  assert.equal(parseName(''), null);
  assert.equal(parseName('   '), null);
  assert.equal(parseName('x'.repeat(31)), null);
  assert.equal(parseName(42), null);
  assert.equal(parseName(undefined), null);
});

test('codes are normalized to upper case', () => {
  assert.equal(parseCode('abc23'), 'ABC23');
  assert.equal(parseCode('ABC2'), null);
  assert.equal(parseCode('ABC234'), null);
  assert.equal(parseCode('AB-23'), null);
  assert.equal(parseCode(null), null);
});

test('categories must be known ones', () => {
  assert.deepEqual(parseCategories(['animales', 'comidas', 'animales']), ['animales', 'comidas']);
  assert.deepEqual(parseCategories(undefined), []);
  assert.equal(parseCategories(['nope']), null);
  assert.equal(parseCategories(['constructor']), null);
  assert.equal(parseCategories('animales'), null);
});

test('custom words must be short strings, and not too many', () => {
  assert.deepEqual(parseCustomWords([' Gato ', '', 'perro  salchicha']), ['gato', 'perro salchicha']);
  assert.deepEqual(parseCustomWords(undefined), []);
  assert.equal(parseCustomWords([1, 2]), null);
  assert.equal(parseCustomWords(['x'.repeat(41)]), null);
  assert.equal(parseCustomWords(Array.from({ length: 201 }, (_, i) => `w${i}`)), null);
  assert.equal(parseCustomWords('gato'), null);
});

test('the impostor range must be whole numbers in order and within the limit', () => {
  assert.deepEqual(parseImpostorRange(1, 3), { min: 1, max: 3 });
  assert.deepEqual(parseImpostorRange(undefined, undefined), { min: 1, max: 1 });
  assert.deepEqual(parseImpostorRange('2', '2'), { min: 2, max: 2 });
  assert.equal(parseImpostorRange(0, 1), null);
  assert.equal(parseImpostorRange(3, 2), null);
  assert.equal(parseImpostorRange(1, 11), null);
  assert.equal(parseImpostorRange(1.5, 2), null);
  assert.equal(parseImpostorRange('abc', 2), null);
});

test('requests over the limit are refused per client and per action', async () => {
  const fromHome = request({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' });
  const fromElsewhere = request({ 'x-forwarded-for': '203.0.113.8' });

  assert.equal(await isRateLimited(fromHome, 'test-action', 2, 60), false);
  assert.equal(await isRateLimited(fromHome, 'test-action', 2, 60), false);
  assert.equal(await isRateLimited(fromHome, 'test-action', 2, 60), true);

  assert.equal(await isRateLimited(fromElsewhere, 'test-action', 2, 60), false);
  assert.equal(await isRateLimited(fromHome, 'other-action', 2, 60), false);
});
