# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # Start development server
npm run build    # Build for production
npm run start    # Start production server
npm run lint     # Run ESLint
```

There are no automated tests in this project.

## Environment Variables

For local development, create a `.env.local` file with:

```
REDIS_URL=               # Optional: Redis connection URL. If absent, an in-memory store is used (data lost on restart).
PUSHER_APP_ID=           # Pusher server credentials
PUSHER_KEY=
PUSHER_SECRET=
NEXT_PUBLIC_PUSHER_CLUSTER=
NEXT_PUBLIC_PUSHER_KEY=  # Pusher client credentials (same key, exposed to browser)
ADD_RANDOM_PLAYERS=true  # Dev only: auto-adds 3 bot players on game creation
```

## Architecture

This is a Next.js 16 (App Router) multiplayer party game — an "Impostor" word game where most players share a secret word and one or more impostors try to blend in.

### Data Layer (`lib/`)

- **`lib/redis-store.ts`** — Central game logic and persistence. Supports two backends:
  - **Redis** (production): used when `REDIS_URL` is set; games expire after 1 hour of inactivity via TTL.
  - **In-memory** (development): used as fallback; state is lost on server restart.
  - Key functions: `createGame`, `joinGame`, `startRound`, `nextRound`, `nextTurn`, `endRound`, `closeGame`, `leaveGame`, `getState`.
  - Redis keys: `game:{code}`, `player_game:{playerId}`, `games:public`.

- **`lib/types.ts`** — Core types: `Game`, `Player`, `Round`, `PlayerState`.

- **`lib/events.ts`** — Pusher event emission helper. All game state changes trigger a `game-update` event on the `private-game-{CODE}` Pusher channel.

- **`lib/pusher.ts`** — Pusher server-side client initialization.

- **`lib/player-session.ts`** — Browser-side persistent player identity using `localStorage` (`impostor_player_id`, `impostor_player_name`).

- **`lib/words.ts`** — Default word list with categories.

### Real-time Communication

Pusher is used for server-to-client notifications. The client subscribes to a private channel (`private-game-{CODE}`) and receives `game-update` events. On receiving an event, the client re-polls `/api/game/[code]/state?pid={playerId}` to get fresh state. The `/api/game/[code]/events` SSE endpoint is disabled; polling is the active strategy.

Pusher auth is handled by `/api/pusher/auth/route.ts`.

### API Routes (`app/api/`)

All routes follow REST conventions under `/api/game/[code]/`:

| Route | Method | Description |
|---|---|---|
| `/api/game` | POST | Create game |
| `/api/game/[code]/join` | POST | Join game |
| `/api/game/[code]/leave` | POST | Leave game |
| `/api/game/[code]/close` | POST | Close game (host only) |
| `/api/game/[code]/start-round` | POST | Start first round |
| `/api/game/[code]/next-round` | POST | Start next round |
| `/api/game/[code]/next-turn` | POST | Advance to next player's turn |
| `/api/game/[code]/end-round` | POST | End current round |
| `/api/game/[code]/impostor-found` | POST | Mark one impostor as found |
| `/api/game/[code]/state` | GET | Get game state (player-specific view) |
| `/api/game/[code]/kick` | POST | Kick a player |
| `/api/game/public` | GET | List public games |
| `/api/player/[playerId]/status` | GET | Check if player is in a game |

### Frontend Pages

- **`app/page.tsx`** — Home page: create or join game.
- **`app/new/page.tsx`** — New game creation form with options (word list, impostor count, public/private, etc.).
- **`app/game/[code]/page.tsx`** — Main game view (large file, ~1500 lines). Handles all game states: lobby, active round (word reveal, turn order), and round-end reveal. Uses Pusher client + polling for real-time updates.

### Key Game Mechanics

- **Player identity**: Each browser gets a persistent `playerId` (nanoid) in `localStorage`. This is passed as `?pid=` query param or in request bodies.
- **Multiple impostors**: Games support a configurable min/max impostor count. Impostors see `null` for `wordForPlayer`; regular players see the word string.
- **Turn order**: Randomized at round start, rotated each round (first player moves to end).
- **Host transfer**: When host leaves, host role transfers automatically to the next player.
- **Public games**: Games can be listed publicly until a round starts.

### UI

MUI (Material UI) with Emotion for styling. No Tailwind. The `ConnectionContext` tracks Pusher connection status across the game page.
