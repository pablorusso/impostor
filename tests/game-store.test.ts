import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as store from '../lib/game-store';
import { getStore } from '../lib/kv';

// These run against the in-process store, which has the same compare-and-set semantics as
// Redis but answers instantly. Network latency changes how concurrent requests interleave, so
// the concurrency tests are worth running against a real Redis too (REDIS_URL in the
// environment, plus --test-force-exit). Games created there are left to expire.

let sequence = 0;
const uniqueId = (label: string) => `${label}-${++sequence}`;

async function setupGame(options: Partial<store.NewGameOptions> & { players?: number } = {}) {
  const { players = 4, ...overrides } = options;
  const hostId = uniqueId('host');
  const created = await store.createGame({
    hostId,
    hostName: 'Host',
    categories: ['animales'],
    customWords: [],
    shareCategories: false,
    allowAllKick: true,
    isPublic: false,
    impostorCountMin: 1,
    impostorCountMax: 1,
    ...overrides,
  });
  assert.ok(created.ok);

  const guestIds: string[] = [];
  for (let i = 1; i < players; i++) {
    const id = uniqueId('guest');
    assert.deepEqual(await store.joinGame(created.code, id, `Guest ${i}`), { ok: true });
    guestIds.push(id);
  }
  return { code: created.code, hostId, guestIds };
}

const failure = (error: store.Failure) => ({ ok: false, error });

test('only the host can run the game', async () => {
  const { code, hostId, guestIds } = await setupGame();
  const guest = guestIds[0];

  assert.deepEqual(await store.startRound(code, guest), failure('forbidden'));
  assert.deepEqual(await store.startRound(code, 'stranger'), failure('not_in_game'));
  assert.deepEqual(await store.startRound(code, hostId), { ok: true });

  for (const actor of [guest, 'stranger']) {
    const expected = failure(actor === guest ? 'forbidden' : 'not_in_game');
    assert.deepEqual(await store.nextRound(code, actor), expected);
    assert.deepEqual(await store.nextTurn(code, actor), expected);
    assert.deepEqual(await store.reportImpostorFound(code, actor), expected);
    assert.deepEqual(await store.closeGame(code, actor), expected);
  }

  assert.deepEqual(await store.nextTurn(code, hostId), { ok: true });
  assert.deepEqual(await store.nextRound(code, hostId), { ok: true });
  assert.deepEqual(await store.closeGame(code, hostId), { ok: true });
  assert.equal(await store.getGame(code), null);
});

test('a failed action leaves the game untouched', async () => {
  const { code, hostId, guestIds } = await setupGame();
  await store.startRound(code, hostId);
  const before = await store.getGame(code);

  await store.nextRound(code, guestIds[0]);
  await store.nextTurn(code, guestIds[0]);
  await store.kickPlayer(code, 'stranger', hostId);

  assert.deepEqual(await store.getGame(code), before);
});

test('a round cannot be started twice, nor advanced before it starts', async () => {
  const { code, hostId } = await setupGame();
  assert.deepEqual(await store.nextRound(code, hostId), failure('no_round'));
  assert.deepEqual(await store.nextTurn(code, hostId), failure('no_round'));

  assert.deepEqual(await store.startRound(code, hostId), { ok: true });
  const round = (await store.getGame(code))!.currentRound;
  assert.deepEqual(await store.startRound(code, hostId), failure('round_active'));
  assert.deepEqual((await store.getGame(code))!.currentRound, round);
});

test('a round needs enough players', async () => {
  const { code, hostId } = await setupGame({ players: 2 });
  assert.deepEqual(await store.startRound(code, hostId), failure('not_enough_players'));
});

test('operations on a game that does not exist report it', async () => {
  assert.deepEqual(await store.joinGame('ZZZZZ', 'someone', 'Someone'), failure('not_found'));
  assert.deepEqual(await store.startRound('ZZZZZ', 'someone'), failure('not_found'));
  assert.equal(await store.getState('ZZZZZ', 'someone'), null);
});

test('a name already in the room is rejected and never hands over the seat', async () => {
  const { code, hostId, guestIds } = await setupGame();

  assert.deepEqual(await store.joinGame(code, 'intruder', 'host'), failure('name_taken'));
  assert.deepEqual(await store.joinGame(code, 'intruder', 'GUEST 1'), failure('name_taken'));

  const game = (await store.getGame(code))!;
  assert.equal(game.hostId, hostId);
  assert.deepEqual(game.players.map((p) => p.id), [hostId, ...guestIds]);
  assert.equal(await store.getPlayerGameCode('intruder'), null);
});

test('joining again with the same session renames the player instead of adding one', async () => {
  const { code, guestIds } = await setupGame();

  assert.deepEqual(await store.joinGame(code, guestIds[0], 'Renamed'), { ok: true });
  const game = (await store.getGame(code))!;
  assert.equal(game.players.length, 4);
  assert.equal(game.players.find((p) => p.id === guestIds[0])?.name, 'Renamed');

  // A rename cannot be used to take a name someone else has.
  assert.deepEqual(await store.joinGame(code, guestIds[0], 'Guest 2'), failure('name_taken'));
});

test('players joining at the same moment all get in', async () => {
  const { code } = await setupGame({ players: 1 });
  const ids = Array.from({ length: 20 }, () => uniqueId('rush'));

  const results = await Promise.all(ids.map((id, i) => store.joinGame(code, id, `Rush ${i}`)));

  assert.ok(results.every((result) => result.ok));
  const game = (await store.getGame(code))!;
  assert.equal(game.players.length, 21);
  for (const id of ids) {
    assert.ok(game.players.some((p) => p.id === id));
    assert.equal(await store.getPlayerGameCode(id), code);
  }
});

test('a room does not grow past its limit', async () => {
  const { code } = await setupGame({ players: 1 });
  const results = await Promise.all(
    Array.from({ length: 35 }, (_, i) => store.joinGame(code, uniqueId('crowd'), `Crowd ${i}`))
  );
  assert.equal(results.filter((result) => result.ok).length, 29);
  assert.ok(results.filter((result) => !result.ok).every((result) => !result.ok && result.error === 'game_full'));
  assert.equal((await store.getGame(code))!.players.length, 30);
});

test('a player who joins mid-round is added to the turn order', async () => {
  const { code, hostId } = await setupGame();
  await store.startRound(code, hostId);
  await store.joinGame(code, 'late', 'Late');

  const game = (await store.getGame(code))!;
  assert.equal(game.turnOrder![game.turnOrder!.length - 1], 'late');
  assert.equal((await store.getState(code, 'late'))!.wordForPlayer, game.currentRound!.word);
});

test('with "everyone can kick", any player can kick another, but not themselves', async () => {
  const { code, guestIds } = await setupGame({ allowAllKick: true });
  const [a, b] = guestIds;

  assert.deepEqual(await store.kickPlayer(code, a, a), failure('forbidden'));
  assert.deepEqual(await store.kickPlayer(code, 'stranger', a), failure('not_in_game'));
  assert.deepEqual(await store.kickPlayer(code, a, 'stranger'), failure('not_in_game'));
  assert.deepEqual(await store.kickPlayer(code, a, b), { ok: true, closed: false });

  assert.ok(!(await store.getGame(code))!.players.some((p) => p.id === b));
  assert.equal(await store.getPlayerGameCode(b), null);
});

test('with host-only kicking, only the host can kick', async () => {
  const { code, hostId, guestIds } = await setupGame({ allowAllKick: false });
  const [a, b] = guestIds;

  assert.deepEqual(await store.kickPlayer(code, a, b), failure('forbidden'));
  assert.deepEqual(await store.kickPlayer(code, a, hostId), failure('forbidden'));
  assert.deepEqual(await store.kickPlayer(code, hostId, b), { ok: true, closed: false });
});

test('in a public room only the host can kick, whatever the option says', async () => {
  const { code, hostId, guestIds } = await setupGame({ allowAllKick: true, isPublic: true });
  const [a, b] = guestIds;

  assert.equal((await store.getState(code, a))!.game.allowAllKick, false);
  assert.deepEqual(await store.kickPlayer(code, a, b), failure('forbidden'));
  assert.deepEqual(await store.kickPlayer(code, hostId, b), { ok: true, closed: false });
});

test('leaving removes only the caller, and the last player out deletes the game', async () => {
  const { code, hostId, guestIds } = await setupGame({ players: 2 });

  assert.deepEqual(await store.leaveGame(code, 'stranger'), failure('not_in_game'));
  assert.deepEqual(await store.leaveGame(code, hostId), { ok: true, closed: false });
  assert.equal((await store.getGame(code))!.hostId, guestIds[0]);
  assert.equal(await store.getPlayerGameCode(hostId), null);

  assert.deepEqual(await store.leaveGame(code, guestIds[0]), { ok: true, closed: true });
  assert.equal(await store.getGame(code), null);
});

test('closing a game frees every player', async () => {
  const { code, hostId, guestIds } = await setupGame();
  await store.closeGame(code, hostId);
  for (const id of [hostId, ...guestIds]) {
    assert.equal(await store.getPlayerGameCode(id), null);
  }
});

test('leaving an old game does not erase the record of the new one', async () => {
  const first = await setupGame();
  const second = await setupGame();
  const player = first.guestIds[0];

  await store.joinGame(second.code, player, 'Traveller');
  await store.leaveGame(first.code, player);

  assert.equal(await store.getPlayerGameCode(player), second.code);
});

test('finding impostors counts up, and finding the last one starts a new round', async () => {
  const { code, hostId } = await setupGame({ players: 5, impostorCountMin: 2, impostorCountMax: 2 });
  await store.startRound(code, hostId);
  const firstRound = (await store.getGame(code))!.currentRound!;

  assert.deepEqual(await store.reportImpostorFound(code, hostId), { ok: true, allFound: false });
  assert.equal((await store.getState(code, hostId))!.round!.foundImpostorCount, 1);

  assert.deepEqual(await store.reportImpostorFound(code, hostId), { ok: true, allFound: true });
  const nextRound = (await store.getGame(code))!.currentRound!;
  assert.notEqual(nextRound.id, firstRound.id);
  assert.equal(nextRound.foundImpostorCount, 0);
});

test('each player gets the word or the impostor role, and outsiders get neither', async () => {
  const { code, hostId, guestIds } = await setupGame();
  await store.startRound(code, hostId);
  const round = (await store.getGame(code))!.currentRound!;

  for (const id of [hostId, ...guestIds]) {
    const state = (await store.getState(code, id))!;
    assert.equal(state.wordForPlayer, round.impostorIds.includes(id) ? null : round.word);
    assert.ok(!('word' in state.round!));
    assert.ok(!('impostorIds' in state.round!));
  }

  const outsider = (await store.getState(code))!;
  assert.equal(outsider.player, undefined);
  assert.equal(outsider.wordForPlayer, undefined);
});

test('the public list shows open lobbies and forgets started or vanished games', async () => {
  const lobby = await setupGame({ isPublic: true });
  const started = await setupGame({ isPublic: true });
  const vanished = await setupGame({ isPublic: true });
  const privateGame = await setupGame({ isPublic: false });

  await store.startRound(started.code, started.hostId);
  // Stands in for a game that expired: its key is gone but nothing took it off the list.
  await getStore().del([`game:${vanished.code}`]);

  const codes = (await store.listPublicGames()).map((g) => g.code);
  assert.ok(codes.includes(lobby.code));
  assert.ok(!codes.includes(started.code));
  assert.ok(!codes.includes(vanished.code));
  assert.ok(!codes.includes(privateGame.code));
  assert.ok(!(await getStore().setMembers('public_games')).includes(vanished.code));
  assert.equal((await store.listPublicGames()).find((g) => g.code === lobby.code)?.host, 'Host');
});

test('the public list is newest first, and the same on every read', async () => {
  const codes: string[] = [];
  for (let i = 0; i < 7; i++) {
    codes.push((await setupGame({ isPublic: true, players: 1 })).code);
    // Creation times have millisecond resolution; this keeps two games from sharing one.
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  const newestFive = codes.slice(-5).reverse();

  for (let read = 0; read < 3; read++) {
    assert.deepEqual((await store.listPublicGames()).map((g) => g.code), newestFive);
  }
});

test('a stale player-to-game record is cleaned up when read', async () => {
  const { code, guestIds } = await setupGame();
  await getStore().del([`game:${code}`]);

  assert.equal(await store.getPlayerGameCode(guestIds[0]), null);
  assert.equal(await getStore().get(`player_game:${guestIds[0]}`), null);
});
