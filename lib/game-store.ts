import { customAlphabet, nanoid } from 'nanoid';
import { getStore } from './kv';
import {
  MAX_PLAYERS,
  beginRound,
  buildDeck,
  hasEnoughPlayers,
  removePlayer,
  toPlayerState,
} from './game-logic';
import { Game, Player, PlayerState } from './types';

// Every operation a player can perform on a game. Each one checks who is asking before it
// changes anything: routes pass the id derived from the caller's session, never an id taken
// from the request body.

/** Games, and the player-to-game index, expire after this long without activity. */
const GAME_TTL_SECONDS = 60 * 60;
const PUBLIC_GAMES_LIMIT = 5;
const CODE_ATTEMPTS = 10;
// A write that loses the race means another request's write went through, so a request needs
// at most one attempt per request racing it. The largest race is a full room opening the
// invite link at once; the margin covers the host acting in the meantime.
const UPDATE_ATTEMPTS = MAX_PLAYERS + 10;

const gameKey = (code: string) => `game:${code}`;
const playerGameKey = (playerId: string) => `player_game:${playerId}`;
/** Redis set with the codes of the public games that have not started yet. */
const PUBLIC_GAMES_KEY = 'public_games';

// Letters and digits that are hard to confuse when read aloud or typed on a phone.
const generateGameCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 5);

export type Failure =
  | 'not_found'
  | 'forbidden'
  | 'not_in_game'
  | 'name_taken'
  | 'game_full'
  | 'round_active'
  | 'no_round'
  | 'not_enough_players'
  | 'busy';

export type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: Failure };

const fail = (error: Failure): { ok: false; error: Failure } => ({ ok: false, error });

interface Mutation<T> {
  result: Result<T>;
  /** Remove the game instead of saving it. */
  deleteGame?: boolean;
}

/**
 * Applies `mutate` to the stored game as one atomic step. Two requests for the same game can
 * arrive together (everyone opens the invite link at once), so the write only goes through if
 * the game is still what this request read; otherwise it reads again and reapplies. A mutation
 * that fails writes nothing.
 */
async function updateGame<T = unknown>(
  code: string,
  // NoInfer: the result type is the one the caller names (or none), never one guessed from
  // whichever branch of the callback happens to return first.
  mutate: (game: Game) => Mutation<NoInfer<T>>
): Promise<Result<T>> {
  const store = getStore();
  const key = gameKey(code);

  for (let attempt = 0; attempt < UPDATE_ATTEMPTS; attempt++) {
    const stored = await store.get(key);
    if (stored === null) return fail('not_found');

    const game = JSON.parse(stored) as Game;
    const { result, deleteGame } = mutate(game);
    if (!result.ok) return result;

    const next = deleteGame ? null : JSON.stringify(game);
    if (await store.compareAndSet(key, stored, next, GAME_TTL_SECONDS)) return result;

    // Another request won the race. Waiting a random moment spreads the losers out so they do
    // not all collide again on the retry. The wait grows over the first attempts and then
    // stays put, so a request that needs many attempts is not left waiting for seconds.
    await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20 * Math.min(attempt + 1, 5)));
  }

  return fail('busy');
}

function requireHost(game: Game, actorId: string): Failure | null {
  if (!game.players.some((p) => p.id === actorId)) return 'not_in_game';
  return game.hostId === actorId ? null : 'forbidden';
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Reads a game without counting as activity on it. */
export async function getGame(code: string): Promise<Game | null> {
  const stored = await getStore().get(gameKey(code));
  return stored === null ? null : (JSON.parse(stored) as Game);
}

export interface NewGameOptions {
  hostId: string;
  hostName: string;
  categories: string[];
  customWords: string[];
  shareCategories: boolean;
  allowAllKick: boolean;
  isPublic: boolean;
  impostorCountMin: number;
  impostorCountMax: number;
}

export async function createGame(options: NewGameOptions): Promise<Result<{ code: string }>> {
  const store = getStore();
  const players: Player[] = [{ id: options.hostId, name: options.hostName }];

  if (process.env.ADD_RANDOM_PLAYERS === 'true') {
    for (let i = 1; i <= 3; i++) {
      players.push({ id: `bot-${nanoid()}`, name: `Bot ${i}` });
    }
  }

  const game: Game = {
    code: '',
    createdAt: Date.now(),
    hostId: options.hostId,
    players,
    words: buildDeck(options.categories, options.customWords),
    wordIndex: 0,
    categories: options.categories,
    impostorCountMin: options.impostorCountMin,
    impostorCountMax: options.impostorCountMax,
    shareCategories: options.shareCategories,
    // Anyone can walk into a public room, so letting every player kick would let a stranger
    // empty it. There the host is the only one who can.
    allowAllKick: options.allowAllKick && !options.isPublic,
    isPublic: options.isPublic,
  };

  // The code is claimed by the write itself, so two games can never end up sharing one.
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    game.code = generateGameCode();
    if (!(await store.setIfAbsent(gameKey(game.code), JSON.stringify(game), GAME_TTL_SECONDS))) continue;

    await store.set(playerGameKey(options.hostId), game.code, GAME_TTL_SECONDS);
    if (game.isPublic) await store.setAdd(PUBLIC_GAMES_KEY, game.code);
    return { ok: true, code: game.code };
  }

  return fail('busy');
}

export async function joinGame(code: string, playerId: string, name: string): Promise<Result> {
  const result = await updateGame(code, (game) => {
    // A name is how players tell each other apart at the table, so two of them can never
    // share one. Matching a name also never gives access to that player's seat: only the
    // session that joined owns it.
    if (game.players.some((p) => p.id !== playerId && sameName(p.name, name))) {
      return { result: fail('name_taken') };
    }

    const existing = game.players.find((p) => p.id === playerId);
    if (existing) {
      existing.name = name;
      return { result: { ok: true } };
    }

    if (game.players.length >= MAX_PLAYERS) return { result: fail('game_full') };

    game.players.push({ id: playerId, name });
    // Someone who joins mid-round plays it too, speaking last.
    if (game.currentRound && game.turnOrder) game.turnOrder.push(playerId);
    return { result: { ok: true } };
  });

  if (result.ok) await getStore().set(playerGameKey(playerId), code, GAME_TTL_SECONDS);
  return result;
}

/**
 * Drops the player-to-game entry, but only while it still points at this game: the player
 * may already have joined another one, and that newer entry must survive.
 */
async function forgetPlayerGame(playerId: string, code: string): Promise<void> {
  const store = getStore();
  if ((await store.get(playerGameKey(playerId))) === code) {
    await store.del([playerGameKey(playerId)]);
  }
}

async function afterPlayerRemoved(code: string, playerId: string, closed: boolean): Promise<void> {
  await forgetPlayerGame(playerId, code);
  if (closed) await getStore().setRemove(PUBLIC_GAMES_KEY, [code]);
}

/** Removes the caller from the game. A game left with no players is deleted. */
export async function leaveGame(code: string, playerId: string): Promise<Result<{ closed: boolean }>> {
  const result = await updateGame<{ closed: boolean }>(code, (game) => {
    if (!removePlayer(game, playerId)) return { result: fail('not_in_game') };
    const closed = game.players.length === 0;
    return { result: { ok: true, closed }, deleteGame: closed };
  });

  if (result.ok) await afterPlayerRemoved(code, playerId, result.closed);
  return result;
}

export async function kickPlayer(
  code: string,
  actorId: string,
  targetId: string
): Promise<Result<{ closed: boolean }>> {
  const result = await updateGame<{ closed: boolean }>(code, (game) => {
    if (!game.players.some((p) => p.id === actorId)) return { result: fail('not_in_game') };
    if (actorId === targetId) return { result: fail('forbidden') };
    if ((!game.allowAllKick || game.isPublic) && game.hostId !== actorId) return { result: fail('forbidden') };
    if (!removePlayer(game, targetId)) return { result: fail('not_in_game') };
    const closed = game.players.length === 0;
    return { result: { ok: true, closed }, deleteGame: closed };
  });

  if (result.ok) await afterPlayerRemoved(code, targetId, result.closed);
  return result;
}

export async function startRound(code: string, actorId: string): Promise<Result> {
  const result = await updateGame(code, (game) => {
    const denied = requireHost(game, actorId);
    if (denied) return { result: fail(denied) };
    // Starting again would silently replace the word and the impostors of a round in play.
    if (game.currentRound) return { result: fail('round_active') };
    if (!hasEnoughPlayers(game)) return { result: fail('not_enough_players') };
    beginRound(game);
    return { result: { ok: true } };
  });

  // A game that has started is no longer open for strangers to join from the public list.
  if (result.ok) await getStore().setRemove(PUBLIC_GAMES_KEY, [code]);
  return result;
}

export async function nextRound(code: string, actorId: string): Promise<Result> {
  return updateGame(code, (game) => {
    const denied = requireHost(game, actorId);
    if (denied) return { result: fail(denied) };
    if (!game.currentRound) return { result: fail('no_round') };
    if (!hasEnoughPlayers(game)) return { result: fail('not_enough_players') };
    beginRound(game);
    return { result: { ok: true } };
  });
}

export async function nextTurn(code: string, actorId: string): Promise<Result> {
  return updateGame(code, (game) => {
    const denied = requireHost(game, actorId);
    if (denied) return { result: fail(denied) };
    if (!game.currentRound || !game.turnOrder || game.turnOrder.length === 0) return { result: fail('no_round') };
    game.currentTurnIndex = ((game.currentTurnIndex ?? 0) + 1) % game.turnOrder.length;
    return { result: { ok: true } };
  });
}

/**
 * Records that the table uncovered one impostor. Finding the last one ends the round, and
 * the next one starts right away.
 */
export async function reportImpostorFound(code: string, actorId: string): Promise<Result<{ allFound: boolean }>> {
  return updateGame<{ allFound: boolean }>(code, (game) => {
    const denied = requireHost(game, actorId);
    if (denied) return { result: fail(denied) };
    const round = game.currentRound;
    if (!round) return { result: fail('no_round') };

    if (round.foundImpostorCount + 1 < round.impostorIds.length) {
      round.foundImpostorCount += 1;
      return { result: { ok: true, allFound: false } };
    }

    if (!hasEnoughPlayers(game)) return { result: fail('not_enough_players') };
    beginRound(game);
    return { result: { ok: true, allFound: true } };
  });
}

export async function closeGame(code: string, actorId: string): Promise<Result> {
  let playerIds: string[] = [];
  const result = await updateGame(code, (game) => {
    const denied = requireHost(game, actorId);
    if (denied) return { result: fail(denied) };
    playerIds = game.players.map((p) => p.id);
    return { result: { ok: true }, deleteGame: true };
  });

  if (result.ok) {
    await Promise.all(playerIds.map((id) => forgetPlayerGame(id, code)));
    await getStore().setRemove(PUBLIC_GAMES_KEY, [code]);
  }
  return result;
}

/**
 * The game as `viewerId` may see it, or null when the game does not exist. A member reading
 * the state is what keeps a game alive: it is the one request every open game screen makes.
 */
export async function getState(code: string, viewerId?: string): Promise<PlayerState | null> {
  const game = await getGame(code);
  if (!game) return null;

  const state = toPlayerState(game, viewerId);
  if (state.player) {
    await getStore().expire([gameKey(code), playerGameKey(state.player.id)], GAME_TTL_SECONDS);
  }
  return state;
}

export async function isPlayerInGame(code: string, playerId: string): Promise<boolean> {
  const game = await getGame(code);
  return !!game && game.players.some((p) => p.id === playerId);
}

/** The code of the game the player is in, if any. */
export async function getPlayerGameCode(playerId: string): Promise<string | null> {
  const code = await getStore().get(playerGameKey(playerId));
  if (!code) return null;
  if (await isPlayerInGame(code, playerId)) return code;

  // The game expired or the player is no longer in it: the index entry is stale.
  await forgetPlayerGame(playerId, code);
  return null;
}

/**
 * Public games still waiting in the lobby. Reading the list does not count as activity, so
 * an abandoned public game still expires while other people browse the home page.
 */
export async function listPublicGames(): Promise<Array<{ code: string; host: string }>> {
  const store = getStore();
  const codes = await store.setMembers(PUBLIC_GAMES_KEY);
  const stored = await store.getMany(codes.map(gameKey));

  const open: Game[] = [];
  const stale: string[] = [];
  stored.forEach((value, index) => {
    const game = value === null ? null : (JSON.parse(value) as Game);
    if (!game || game.currentRound) stale.push(codes[index]);
    else open.push(game);
  });

  // Games that expired on their own never got the chance to take themselves off the list.
  await store.setRemove(PUBLIC_GAMES_KEY, stale);

  // A set has no order, and a store may hand its members back differently on every read.
  // Sorting here keeps the list still between two polls and puts the newest lobbies first.
  open.sort((a, b) => b.createdAt - a.createdAt || a.code.localeCompare(b.code));
  return open.slice(0, PUBLIC_GAMES_LIMIT).map((game) => ({
    code: game.code,
    host: game.players.find((p) => p.id === game.hostId)?.name ?? 'Host',
  }));
}
