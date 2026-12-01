# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # Start development server
npm run build    # Build for production
npm run start    # Start production server
npm run lint     # Run ESLint
npm test         # Run the tests in tests/ (node:test through tsx)
```

The tests cover `lib/`: the game rules, authorization, concurrent updates, sessions and input validation. They run against the in-memory store and need no services. There are no UI tests.

The in-memory store answers instantly, which hides problems that only show with network latency or with a provider's quirks (Upstash, for one, returns the members of a set in a different order on each read). After changing `lib/game-store.ts` or `lib/kv.ts`, also run the suite against a real Redis: set `REDIS_URL` in the environment and add `--test-force-exit`. The games it creates stay in that Redis until they expire.

## Environment Variables

For local development, create a `.env.local` file with:

```
REDIS_URL=               # Redis connection URL. If absent, an in-memory store is used (data lost on restart). Required on Vercel production.
PUSHER_APP_ID=           # Pusher server credentials
PUSHER_KEY=
PUSHER_SECRET=
NEXT_PUBLIC_PUSHER_CLUSTER=
NEXT_PUBLIC_PUSHER_KEY=  # Pusher client credentials (same key, exposed to browser)
ADD_RANDOM_PLAYERS=true  # Dev only: auto-adds 3 bot players on game creation
```

## Architecture

This is a Next.js 16 (App Router) multiplayer party game — an "Impostor" word game where most players share a secret word and one or more impostors try to blend in.

Next.js 16 has breaking changes from earlier versions. The guides for the installed version are in `node_modules/next/dist/docs/`; read the relevant one before changing routing, caching or config.

### Security model

- **A player is a session.** The server keeps a random token in an HttpOnly, SameSite=Lax cookie (`impostor_session`). The id other players see is a hash of that token (`lib/session.ts`), so knowing an id does not let anyone act as that player.
- **Routes never trust a player id from the request.** They derive the caller's id from the cookie and pass it to the operation, which decides whether that player may do it.
- **The stored game never leaves the server.** `getState` returns a view (`GameView`, `RoundView` in `lib/types.ts`) without the word, the impostor ids or the deck. The word and category are only included for a member of the game.

### Data Layer (`lib/`)

- **`lib/game-store.ts`** — Every operation on a game: `createGame`, `joinGame`, `leaveGame`, `kickPlayer`, `startRound`, `nextRound`, `nextTurn`, `reportImpostorFound`, `closeGame`, `getState`, `listPublicGames`, `getPlayerGameCode`. Operations return `{ ok: true, ... }` or `{ ok: false, error }`. Mutations go through `updateGame`, which applies the change with compare-and-set and retries when another request changed the game in between.
- **`lib/game-logic.ts`** — The rules as pure functions over a `Game`: building the deck, starting a round, removing a player, and producing a player's view of the state.
- **`lib/kv.ts`** — Storage. Two backends with the same semantics:
  - **Redis**: used when `REDIS_URL` is set.
  - **In-memory**: fallback for development and tests. Refused when `VERCEL_ENV` is `production`, where serverless instances do not share memory.
  - Storage failures throw `StoreUnavailableError`; they are never reported as "not found".
  - Keys: `game:{code}`, `player_game:{playerId}`, `public_games` (a set), `rate:{action}:{address}`.
  - Games expire after 1 hour without activity. Activity is a write, or a member reading the state.
- **`lib/session.ts`** — Session cookie and player id derivation.
- **`lib/validation.ts`** — Parsers and limits for everything a client sends, including game code normalization.
- **`lib/rate-limit.ts`** — Per-address limit for creating and joining games.
- **`lib/api.ts`** — Route helpers: `route` (maps a store outage to 503), `playerRoute` (requires a session), response builders.
- **`lib/types.ts`** — `Game`, `Round`, `Player` (stored) and `GameView`, `RoundView`, `PlayerState` (sent to clients).
- **`lib/events.ts`** — Pusher event emission. Routes must `await emit(...)` before responding.
- **`lib/pusher.ts`** — Pusher server-side client initialization.
- **`lib/player-session.ts`** — Browser-side memory of the last name used (`localStorage`). It holds no identity.
- **`lib/words.ts`** — Word list by category.

### Real-time Communication

Pusher notifies clients that a game changed: each change emits a `game-update` event on the `private-game-{CODE}` channel. The event carries no game data; on receiving it the client fetches `/api/game/[code]/state`, which answers with that player's view.

Pusher is the fast path, not the only one. The game page also re-fetches the state when the tab becomes visible, when the network returns, and on a timer (15 s with Pusher configured, 3 s without), so a lost event does not leave a screen stale. After its own actions a client fetches the state directly.

Pusher channel auth is handled by `/api/pusher/auth/route.ts`, by session.

### API Routes (`app/api/`)

| Route | Method | Who | Description |
|---|---|---|---|
| `/api/game` | POST | anyone (rate limited) | Create game; starts a session |
| `/api/game/[code]/join` | POST | anyone (rate limited) | Join game; starts a session |
| `/api/game/[code]/state` | GET | anyone with the code | Game state; word only for members |
| `/api/game/[code]/leave` | POST | member | Leave game |
| `/api/game/[code]/kick` | POST | host, or any member if the game allows it and is not public | Kick a player |
| `/api/game/[code]/start-round` | POST | host | Start first round |
| `/api/game/[code]/next-round` | POST | host | Start next round |
| `/api/game/[code]/next-turn` | POST | host | Advance to next player's turn |
| `/api/game/[code]/impostor-found` | POST | host | Mark one impostor as found |
| `/api/game/[code]/close` | POST | host | Close game |
| `/api/game/public` | GET | anyone | List public games still in the lobby |
| `/api/player/status` | GET | anyone | Whether the calling session is in a game |

Errors are `{ ok: false, reason, error }`: `reason` is a stable identifier, `error` is text in Spanish for the user.

### Frontend Pages

- **`app/page.tsx`** — Home page: create or join game.
- **`app/new/page.tsx`** — New game creation form with options (categories, custom words, impostor count, public/private, etc.).
- **`app/game/[code]/page.tsx`** — Game screen. It wires together the hooks in `app/game/[code]/hooks/` (session and state sync, actions, word reveal, notices, haptics) and the components in `app/game/[code]/components/` (entry cards, lobby, active round).
- **`app/hooks/useActiveGame.ts`** — The game the current browser is in, shared by the home and new-game pages.

### Key Game Mechanics

- **Names are unique in a room**, compared case-insensitively. A name never gives access to a seat.
- **One game at a time**: joining or creating a game takes the player out of the previous one, on the server.
- **Multiple impostors**: Games support a configurable min/max impostor count. Impostors see `null` for `wordForPlayer`; regular players see the word string.
- **Words**: drawn in order from a shuffled deck, so a word repeats only after all the others.
- **Turn order**: Randomized at the first round, rotated each round (first player moves to end).
- **Host transfer**: When host leaves, host role transfers automatically to the next player.
- **Public games**: Listed publicly until a round starts, newest first. Only the host can kick in a public game.

### UI

MUI (Material UI) with Emotion for styling. No Tailwind.
