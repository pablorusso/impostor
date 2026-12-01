export interface Player {
  id: string;
  name: string;
}

export interface Round {
  id: string;
  impostorIds: string[];
  foundImpostorCount: number;
  word: string;
  category: string;
  startedAt: number;
}

/** The game as stored on the server. It holds secrets, so it is never sent to a client as is. */
export interface Game {
  code: string;
  /** Milliseconds since the epoch. Orders the public list, newest first. */
  createdAt: number;
  hostId: string;
  players: Player[];
  /** Shuffled deck: rounds draw from it in order, so a word comes back only after all the others. */
  words: string[];
  /** Position in `words` of the next word to draw. */
  wordIndex: number;
  /** Built-in categories the host picked; a drawn word is labelled with one of these. */
  categories: string[];
  impostorCountMin: number;
  impostorCountMax: number;
  shareCategories: boolean;
  allowAllKick: boolean;
  isPublic: boolean;
  currentRound?: Round;
  turnOrder?: string[];
  currentTurnIndex?: number;
}

/** The part of a game every participant may see. */
export interface GameView {
  code: string;
  hostId: string;
  players: Player[];
  impostorCountMin: number;
  impostorCountMax: number;
  shareCategories: boolean;
  allowAllKick: boolean;
  isPublic: boolean;
  turnOrder?: string[];
  currentTurnIndex?: number;
}

/**
 * The part of a round every participant may see. The number of impostors is left out on
 * purpose: when the game uses a range, how many are left is part of what players deduce.
 */
export interface RoundView {
  id: string;
  startedAt: number;
  foundImpostorCount: number;
}

export interface PlayerState {
  isHost: boolean;
  game: GameView;
  /** The viewer, when they belong to the game. */
  player?: Player;
  round?: RoundView;
  /** null: the viewer is an impostor. string: the word. undefined: no round, or not a member. */
  wordForPlayer?: string | null;
  categoryForPlayer?: string;
  currentTurnPlayer?: Player;
  isMyTurn?: boolean;
}
