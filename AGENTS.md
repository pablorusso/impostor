# Repository Guidelines

## Project Structure & Module Organization
- `app/` hosts the Next.js App Router: `page.tsx` landing, `new/` for creating games, `game/[code]/` for gameplay (its `hooks/` and `components/` folders hold the pieces of the game screen), and `api/game|player` route handlers. `app/components/HeaderNav.tsx` and `app/hooks` hold shared UI/state pieces; `app/globals.css` sets base styles.
- `lib/` contains domain logic: `game-store.ts` (operations on a game, with authorization), `game-logic.ts` (rules as pure functions), `kv.ts` (Redis/memory storage), `session.ts` (player session cookie), `validation.ts`, `rate-limit.ts`, `api.ts` (route helpers), `events.ts` (Pusher events), `player-session.ts` (remembers the player's name in the browser), `types.ts`, and `words.ts` (word list).
- `tests/` holds the `lib/` tests, run with `npm test`.
- `public/` stores PWA assets (`manifest.json`, icons, `sw.js`); adjust here for branding. Root configs: `next.config.mjs`, `tsconfig.json`, `vercel.json`.

## Build, Test, and Development Commands
- `npm install` to set up (Node >=18.17).
- `npm run dev` starts the local dev server; optionally `REDIS_URL=... npm run dev` to test Redis-backed flows.
- `npm run build` produces the production bundle; `npm start` serves the built app. Use `npx next lint` before shipping to catch common issues.

## Coding Style & Naming Conventions
- TypeScript + functional React components; add `"use client"` only when a component needs hooks or browser APIs.
- Prefer 2-space indentation, single quotes, and lightweight inline styling with MUI `sx`/Emotion (follow existing palette and Spanish copy tone).
- Components and files: PascalCase for React components, camelCase for helpers, UPPER_SNAKE_CASE for env vars. Keep API route handlers in `route.ts` per folder.

## Testing Guidelines
- `npm test` runs the `lib/` tests in `tests/` with `node:test` through `tsx`, against the in-memory store. Add coverage there when changing game rules, authorization or validation; a new test file must also be added to the `test` script in `package.json`.
- There are no UI tests. When changing the game screen, exercise the join/create flows and a full round by hand with several browser profiles.

## Commit & Pull Request Guidelines
- Follow the existing short, imperative commits (`Fix service worker`, `Update README.md`); keep the subject under ~72 characters and describe the user-facing impact in the body if needed.
- PRs should state the problem, the solution, and how to verify it (commands or steps). Attach screenshots/GIFs for UI changes, list new env vars (e.g., `REDIS_URL`), and note migration or cache implications. Keep PRs small and scoped.

## Environment & Security Tips
- Use `.env.local` for secrets; never commit credentials. `REDIS_URL` enables persistent storage—without it the app falls back to in-memory dev mode, which a Vercel production deployment refuses.
- A player is identified by the `impostor_session` HttpOnly cookie. Route handlers take the caller's id from it (`lib/session.ts`), never from the request body, and must not return the stored `Game`: clients get the view built by `toPlayerState`.
- When updating `public/manifest.json` or `sw.js`, ensure icons remain consistent and cache behavior is verified in a fresh build (`npm run build && npm start`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
