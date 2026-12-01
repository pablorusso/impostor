import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beginRound, buildDeck, minPlayersToStart, removePlayer, toPlayerState } from '../lib/game-logic';
import { Game } from '../lib/types';
import { findWordCategory } from '../lib/words';

function makeGame(overrides: Partial<Game> = {}): Game {
  const players = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id.toUpperCase() }));
  return {
    code: 'TEST1',
    createdAt: 0,
    hostId: 'a',
    players,
    words: ['uno', 'dos', 'tres', 'cuatro', 'cinco'],
    wordIndex: 0,
    categories: [],
    impostorCountMin: 1,
    impostorCountMax: 1,
    shareCategories: false,
    allowAllKick: true,
    isPublic: false,
    ...overrides,
  };
}

/** A game in the middle of a round with a known order, so turn arithmetic can be asserted exactly. */
function makeGameInRound(currentTurnIndex: number, impostorIds = ['e']): Game {
  return makeGame({
    turnOrder: ['a', 'b', 'c', 'd', 'e'],
    currentTurnIndex,
    currentRound: {
      id: 'round-1',
      impostorIds,
      foundImpostorCount: 0,
      word: 'uno',
      category: 'personalizada',
      startedAt: 1,
    },
  });
}

const currentTurnPlayer = (game: Game) => game.turnOrder![game.currentTurnIndex!];

test('when the player whose turn it is leaves, the turn passes to the next player', () => {
  const game = makeGameInRound(1);
  assert.equal(removePlayer(game, 'b'), true);
  assert.equal(currentTurnPlayer(game), 'c');
});

test('when an earlier player leaves, the turn stays with the same player', () => {
  const game = makeGameInRound(2);
  removePlayer(game, 'a');
  assert.equal(currentTurnPlayer(game), 'c');
});

test('when a later player leaves, the turn stays with the same player', () => {
  const game = makeGameInRound(1);
  removePlayer(game, 'd');
  assert.equal(currentTurnPlayer(game), 'b');
});

test('when the last player in the order leaves on their turn, the turn wraps to the first', () => {
  const game = makeGameInRound(4, ['a']);
  removePlayer(game, 'e');
  assert.equal(currentTurnPlayer(game), 'a');
});

test('removing a player who is not in the game changes nothing', () => {
  const game = makeGameInRound(1);
  const before = JSON.stringify(game);
  assert.equal(removePlayer(game, 'nobody'), false);
  assert.equal(JSON.stringify(game), before);
});

test('when the host leaves, another player becomes host', () => {
  const game = makeGameInRound(2);
  removePlayer(game, 'a');
  assert.equal(game.hostId, 'b');
  assert.ok(game.players.some((p) => p.id === game.hostId));
});

test('when an impostor leaves, a new round starts', () => {
  const game = makeGameInRound(3, ['b']);
  removePlayer(game, 'b');
  assert.notEqual(game.currentRound?.id, 'round-1');
  assert.equal(game.currentTurnIndex, 0);
  assert.ok(game.currentRound!.impostorIds.every((id) => game.players.some((p) => p.id === id)));
  assert.ok(!game.turnOrder!.includes('b'));
});

test('when too few players remain, the round is cancelled and the game returns to the lobby', () => {
  const game = makeGameInRound(0);
  removePlayer(game, 'a');
  removePlayer(game, 'b');
  assert.ok(game.currentRound, 'three players are still enough for one impostor');
  removePlayer(game, 'c');
  assert.equal(game.currentRound, undefined);
  assert.equal(game.turnOrder, undefined);
  assert.equal(game.currentTurnIndex, undefined);
});

test('rounds draw every word once before any word comes back', () => {
  const game = makeGame();
  const drawn: string[] = [];
  for (let i = 0; i < 5; i++) {
    beginRound(game);
    drawn.push(game.currentRound!.word);
  }
  assert.equal(new Set(drawn).size, 5);

  beginRound(game);
  assert.notEqual(game.currentRound!.word, drawn[4], 'the reshuffled deck must not repeat the last word');
});

test('each new round moves the previous opener to the end of the order', () => {
  const game = makeGame();
  beginRound(game);
  const first = [...game.turnOrder!];
  beginRound(game);
  assert.deepEqual(game.turnOrder, [...first.slice(1), first[0]]);
  assert.equal(game.currentTurnIndex, 0);
});

test('a player who joined between rounds is added to the order', () => {
  const game = makeGame();
  beginRound(game);
  game.players.push({ id: 'f', name: 'F' });
  beginRound(game);
  assert.equal(game.turnOrder!.length, 6);
  assert.ok(game.turnOrder!.includes('f'));
});

test('the number of impostors stays inside the configured range', () => {
  const game = makeGame({ impostorCountMin: 1, impostorCountMax: 3 });
  assert.equal(minPlayersToStart(game), 5);

  const counts = new Set<number>();
  for (let i = 0; i < 200; i++) {
    beginRound(game);
    const ids = game.currentRound!.impostorIds;
    counts.add(ids.length);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every((id) => game.players.some((p) => p.id === id)));
  }
  assert.deepEqual([...counts].sort(), [1, 2, 3]);
});

test('the deck holds each word once, even when two categories share it', () => {
  const deck = buildDeck(['animales', 'comidas'], ['Pollo', 'dragón']);
  assert.equal(deck.filter((word) => word.toLowerCase() === 'pollo').length, 1);
  assert.equal(deck.filter((word) => word === 'dragón').length, 1);
  assert.equal(new Set(deck.map((word) => word.toLowerCase())).size, deck.length);
});

test('a word is labelled with a category the host picked', () => {
  assert.equal(findWordCategory('pollo', ['comidas']), 'comidas');
  assert.equal(findWordCategory('pollo', ['animales', 'comidas']), 'animales');
  assert.equal(findWordCategory('pollo', ['deportes']), 'personalizada');
  assert.equal(findWordCategory('dragón', ['animales']), 'personalizada');
});

test('the state a player receives carries no secrets', () => {
  const game = makeGameInRound(0, ['e']);
  game.shareCategories = false;

  const regular = toPlayerState(game, 'b');
  assert.equal(regular.wordForPlayer, 'uno');
  assert.equal(regular.categoryForPlayer, 'personalizada');

  const impostor = toPlayerState(game, 'e');
  assert.equal(impostor.wordForPlayer, null);
  assert.equal(impostor.categoryForPlayer, undefined);

  const outsider = toPlayerState(game, 'stranger');
  assert.equal(outsider.player, undefined);
  assert.equal(outsider.wordForPlayer, undefined);
  assert.equal(outsider.categoryForPlayer, undefined);

  for (const state of [regular, impostor, outsider]) {
    assert.deepEqual(Object.keys(state.round!).sort(), ['foundImpostorCount', 'id', 'startedAt']);
    assert.ok(!('words' in state.game));
    assert.ok(!('currentRound' in state.game));
    assert.ok(!JSON.stringify(state).includes('impostorIds'));
  }
  // The impostor and the outsider must not be able to find the word anywhere in the payload.
  assert.ok(!JSON.stringify(impostor).includes('"uno"'));
  assert.ok(!JSON.stringify(outsider).includes('"uno"'));
});

test('the impostor sees the category only when the game shares it', () => {
  const game = makeGameInRound(0, ['e']);
  game.shareCategories = true;
  assert.equal(toPlayerState(game, 'e').categoryForPlayer, 'personalizada');
  assert.equal(toPlayerState(game, 'e').wordForPlayer, null);
});

test('the state says whose turn it is', () => {
  const game = makeGameInRound(2);
  assert.equal(toPlayerState(game, 'c').isMyTurn, true);
  assert.equal(toPlayerState(game, 'a').isMyTurn, false);
  assert.equal(toPlayerState(game, 'a').currentTurnPlayer?.id, 'c');
  assert.equal(toPlayerState(game, 'a').isHost, true);
});
