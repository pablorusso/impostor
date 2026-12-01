import { nanoid } from 'nanoid';
import { Game, Player, PlayerState } from './types';
import { WORD_CATEGORIES, findWordCategory, isCategoryKey } from './words';

// The rules of the game as plain functions over a Game object. Nothing here touches storage,
// so every rule can run inside an atomic update and be tested on its own.

export const MAX_PLAYERS = 30;

export function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** A round needs at least two players who know the word besides the impostors. */
export function minPlayersToStart(game: Pick<Game, 'impostorCountMax'>): number {
  return game.impostorCountMax + 2;
}

export function hasEnoughPlayers(game: Game): boolean {
  return game.players.length >= minPlayersToStart(game);
}

/**
 * Builds the deck for a new game: the words of the picked categories plus the custom ones,
 * each word once, shuffled.
 */
export function buildDeck(categories: readonly string[], customWords: readonly string[]): string[] {
  const seen = new Set<string>();
  const deck: string[] = [];
  const add = (word: string) => {
    const key = word.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    deck.push(word);
  };

  for (const category of categories) {
    if (isCategoryKey(category)) WORD_CATEGORIES[category].forEach(add);
  }
  customWords.forEach(add);

  return shuffle(deck);
}

function drawWord(game: Game): { word: string; category: string } {
  if (game.wordIndex >= game.words.length) {
    const lastWord = game.words[game.words.length - 1];
    shuffle(game.words);
    // The reshuffle may put the word just played on top; swapping it away keeps the same word
    // from coming up twice in a row.
    if (game.words.length > 1 && game.words[0] === lastWord) {
      [game.words[0], game.words[1]] = [game.words[1], game.words[0]];
    }
    game.wordIndex = 0;
  }

  const word = game.words[game.wordIndex];
  game.wordIndex += 1;
  return { word, category: findWordCategory(word, game.categories) };
}

function pickImpostorIds(game: Game): string[] {
  const { impostorCountMin: min, impostorCountMax: max } = game;
  const count = min + Math.floor(Math.random() * (max - min + 1));
  return shuffle(game.players.map((p) => p.id)).slice(0, count);
}

/**
 * Starts a round: new word, new impostors, turn back to the first player. The first round
 * gets a random order; later ones keep it and move the previous opener to the end, so a
 * different player opens each round.
 */
export function beginRound(game: Game): void {
  const playerIds = game.players.map((p) => p.id);

  if (!game.turnOrder) {
    game.turnOrder = shuffle(playerIds);
  } else {
    const kept = game.turnOrder.filter((id) => playerIds.includes(id));
    const added = playerIds.filter((id) => !kept.includes(id));
    const order = [...kept, ...added];
    if (order.length > 1) order.push(order.shift()!);
    game.turnOrder = order;
  }
  game.currentTurnIndex = 0;

  const { word, category } = drawWord(game);
  game.currentRound = {
    id: nanoid(),
    impostorIds: pickImpostorIds(game),
    foundImpostorCount: 0,
    word,
    category,
    startedAt: Date.now(),
  };
}

function cancelRound(game: Game): void {
  game.currentRound = undefined;
  game.turnOrder = undefined;
  game.currentTurnIndex = undefined;
}

/**
 * Takes a player out of the game and repairs everything that referred to them. Returns false
 * when the player was not in the game. The game may end up with no players; the caller is
 * the one that decides to delete it.
 */
export function removePlayer(game: Game, playerId: string): boolean {
  const index = game.players.findIndex((p) => p.id === playerId);
  if (index === -1) return false;

  const wasImpostor = game.currentRound?.impostorIds.includes(playerId) ?? false;
  game.players.splice(index, 1);
  if (game.players.length === 0) return true;

  if (game.turnOrder) {
    const turnIndex = game.turnOrder.indexOf(playerId);
    if (turnIndex !== -1) {
      game.turnOrder.splice(turnIndex, 1);
      const current = game.currentTurnIndex ?? 0;
      // Removing an earlier player shifts everyone after them one place down, so the index
      // follows. Removing the player whose turn it is leaves the index alone: the next
      // player has just moved into that position.
      const next = turnIndex < current ? current - 1 : current;
      game.currentTurnIndex = next >= game.turnOrder.length ? 0 : next;
    }
  }

  if (game.hostId === playerId) {
    game.hostId = game.players[0].id;
  }

  if (game.currentRound) {
    if (!hasEnoughPlayers(game)) {
      cancelRound(game);
    } else if (wasImpostor) {
      // The round cannot be played out without one of its impostors.
      beginRound(game);
    }
  }

  return true;
}

/** What one viewer is allowed to know about the game. */
export function toPlayerState(game: Game, viewerId?: string): PlayerState {
  const player: Player | undefined = viewerId ? game.players.find((p) => p.id === viewerId) : undefined;
  const round = game.currentRound;

  let wordForPlayer: string | null | undefined;
  let categoryForPlayer: string | undefined;
  if (round && player) {
    if (round.impostorIds.includes(player.id)) {
      wordForPlayer = null;
      if (game.shareCategories) categoryForPlayer = round.category;
    } else {
      wordForPlayer = round.word;
      categoryForPlayer = round.category;
    }
  }

  let currentTurnPlayer: Player | undefined;
  if (round && game.turnOrder && game.currentTurnIndex !== undefined) {
    const turnPlayerId = game.turnOrder[game.currentTurnIndex];
    currentTurnPlayer = game.players.find((p) => p.id === turnPlayerId);
  }

  return {
    isHost: !!player && player.id === game.hostId,
    game: {
      code: game.code,
      hostId: game.hostId,
      players: game.players,
      impostorCountMin: game.impostorCountMin,
      impostorCountMax: game.impostorCountMax,
      shareCategories: game.shareCategories,
      allowAllKick: game.allowAllKick,
      isPublic: game.isPublic,
      turnOrder: game.turnOrder,
      currentTurnIndex: game.currentTurnIndex,
    },
    player,
    round: round && { id: round.id, startedAt: round.startedAt, foundImpostorCount: round.foundImpostorCount },
    wordForPlayer,
    categoryForPlayer,
    currentTurnPlayer,
    isMyTurn: !!player && !!currentTurnPlayer && player.id === currentTurnPlayer.id,
  };
}
