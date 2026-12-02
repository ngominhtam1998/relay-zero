# Devvit Web (`0.15.6`) Developer Experience & SDK Feedback Notes

> Concrete, reproducible engineering observations recorded while building **RELAY ZERO** from scratch on `@devvit/web@0.15.6` and `devvit@0.15.6` (Windows 11 x64, Node `v24.15.0`, npm `11.17.0`, TypeScript `5.8.3`, Vite `6.4.6`). Intended for the **Reddit Game of the Day 2026 Developer Satisfaction Survey / Most Valuable Feedback** submission.

---

## 1. `@devvit/web` Conditional `exports` Break Single-`tsconfig` Projects With a Cryptic Error
- **Observed behavior:** `@devvit/web@0.15.6` defines package exports as:
  ```json
  "./client": {
    "browser": "./client/index.js",
    "default": "./client/clientImportInServerCodePanic.js"
  },
  "./server": {
    "browser": "./server/serverImportInClientCodePanic.js",
    "default": "./server/index.js"
  }
  ```
  When running `tsc --noEmit` with a standard root `tsconfig.json` (`"moduleResolution": "bundler"`), TypeScript does **not** activate the `"browser"` export condition by default. Every import from `@devvit/web/client` silently resolves to `clientImportInServerCodePanic.d.ts`, producing confusing errors like:
  `error TS2305: Module '"@devvit/web/client"' has no exported member 'requestExpandedMode'.`
  Adding `"customConditions": ["browser"]` fixes client files, which then immediately breaks `@devvit/web/server` in the same tsconfig!
- **Impact:** Forces every custom Devvit Web project to discover and maintain split `tsconfig.client.json` (`customConditions: ["browser"]`) and `tsconfig.server.json`, yet the error message gives zero hint about `customConditions`.
- **Concrete suggestion:** Add a `/** ... */` or named type comment/export hint inside `clientImportInServerCodePanic.d.ts` and `serverImportInClientCodePanic.d.ts` (e.g., documenting `Add "customConditions": ["browser"] to your client tsconfig.json`) and call out the split-tsconfig requirement explicitly in the Devvit Web quickstart docs.

---

## 2. TypeScript Signatures vs. JSDoc Mismatch on `requestExpandedMode` and `exitExpandedMode`
- **Observed location:** `node_modules/@devvit/client/effects/web-view-mode.d.ts` (lines 25–57).
- **Exact discrepancy:**
  - The JSDoc says `@returns A promise that resolves request has been received.` and the `@example` shows `await requestExpandedMode(event);` (single argument, awaited).
  - The actual TypeScript signature is:
    ```ts
    export declare function requestExpandedMode(event: MouseEvent, entry: string, options?: WebViewOptions): void;
    export declare function exitExpandedMode(event: MouseEvent): void;
    ```
    (`entry` is a required second parameter, and both return `void`, not `Promise<void>`).
- **Concrete suggestion:** Align JSDoc `@example` and `@returns` with the actual runtime/TypeScript contract (or make `entry` optional defaulting to `'default'` and return `Promise<void>` if the bridge acknowledges asynchronously).

---

## 3. Official Docs & Examples Still Teach Deprecated `devvit.json` Fields (`inline`, `asUser`)
- **Observed discrepancy against live schema (`https://developers.reddit.com/schema/config-file.v1.json`):**
  1. `post.entrypoints.<name>.inline`: Many official Devvit Web docs still show `"inline": true`, while the live JSON schema marks it `"deprecated": true` (*"Has no effect. Inline is always implied for post entrypoints..."*).
  2. `permissions.reddit.asUser`: Docs and tutorials still instruct adding `"asUser": ["SUBMIT_COMMENT"]`, while the live schema states: *"These are not currently in use, please set scope to `"user"` instead to submit posts or comments as the user."*
  3. `server.entry` vs `server.dir`: Multiple doc snippets show `"server": { "entry": "dist/server/index.cjs" }` without `server.dir`, even though the schema defines `server.dir` defaulting to `"dist/server"` and `server.entry` as the filename **within** `server.dir` (which would otherwise imply `dist/server/dist/server/index.cjs`).
- **Concrete suggestion:** Run an automated CI check validating every code snippet in `developers.reddit.com/docs` against `config-file.v1.json` with `deprecated` warnings enabled, and add a `devvit config validate` CLI subcommand so developers can verify `devvit.json` locally before `devvit upload`.

---

## 4. `@devvit/redis` JSDoc Examples Use Legacy Lowercase Names & Legacy Blocks `context.redis`
- **Observed location:** `node_modules/@devvit/redis/types/redis.d.ts` (lines 149–1215).
- **Exact discrepancy:** Every JSDoc `@example` calls lowercase methods (`context.redis.zadd`, `context.redis.zrange`, `context.redis.zrank`, `context.redis.zcard`, `context.redis.hset`, `context.redis.hgetall`, `context.redis.hincrby`, `context.redis.incrby`) via legacy `context: Devvit.Context`, whereas the real Devvit Web API exports camelCase methods (`redis.zAdd`, `redis.zRange`, `redis.zRank`, `redis.zCard`, `redis.hSet`, `redis.hGetAll`, `redis.hIncrBy`, `redis.incrBy`) imported directly from `@devvit/web/server`.
- **Impact:** Copy-pasting IDE hover examples produces immediate TypeScript errors and confuses newcomers migrating from Blocks to Devvit Web.
- **Concrete suggestion:** Update JSDoc examples in `@devvit/redis` to camelCase + `import { redis } from '@devvit/web/server'`.

---

## 5. No Built-In Offline/Local Mock Runtime for `devvit playtest` Without Auth/Network
- **Observed behavior:** Testing a full-stack Devvit Web app (`dist/client` + Hono `/api/*` + Redis) before authenticating or creating a test subreddit requires developers to hand-roll their own local HTTP server and mock Redis adapter (`scripts/dev-local.ts`), even though `@devvit/redis` and `@devvit/reddit` already ship internal mock files (`node_modules/@devvit/redis/test/mocks/RedisMock.d.ts`, `node_modules/@devvit/reddit/mocks/*`)!
- **Impact:** Slows down rapid UI iteration, automated Playwright/Chrome layout QA, and CI testing in environments without live Reddit credentials.
- **Concrete suggestion:** Expose a first-class `devvit dev --local` (or officially documented `@devvit/web/testing` helper) that mounts the app's `devvit.json` entrypoints + server bundle against the built-in `RedisMock` and a simulated inline (`390×512` / `700×512`) vs expanded frame switcher!

---

## 6. `create-devvit --help` Hangs / Blocks Non-Interactively & `devvit` CLI Install Footprint
- **Observed behavior:**
  1. Running `npx create-devvit@0.15.6 --help` in a non-TTY shell did not immediately print usage text and exit cleanly, blocking automation/CI inspection.
  2. Installing `devvit@0.15.6` as a devDependency pulled **416 packages** (~3 minutes on a clean install) and emitted deprecation warnings from older transitive deps (`inflight@1.0.6`, `glob@7.2.3`, `http-call@5.3.0`, `whatwg-encoding@3.1.1`) plus Node/npm 11 `allow-scripts` warnings on `protobufjs@7.6.5`.
- **Concrete suggestion:** Handle `--help` / `--version` immediately before initializing interactive prompts or network checks in `create-devvit`, and modernize the older `@oclif`/`http-call`/`glob@7` dependency tree in `devvit`.

---

## 7. Server Bundle Bloat From `@devvit/protos` (`~3.2 MB` Unminified / `~1.53 MB` Minified)
- **Observed behavior:** A minimal ~250-line Hono server importing only `context, createServer, getServerPort, reddit, redis` from `@devvit/web/server` bundles **587 modules** into a **`3.21 MB`** unminified (`1.53 MB` minified) `dist/server/index.cjs`—almost entirely protobuf definitions (`@devvit/protos`) pulled eagerly through the barrel export even when unused plugins (`payments`, `realtime`, `media`, `notifications`, `settings`) are never imported.
- **Concrete suggestion:** Mark `@devvit/web` and `@devvit/protos` subpackages with `"sideEffects": false` and subpath entry points (or expose `@devvit/web/server` plugins as runtime-provided externals in Reddit's hosted Node worker) so server bundles stay `< 200 KB` and upload/cold-start significantly faster.

---

## 8. Lack of Explicit Viewport Height / Safe-Area Guidance in Inline Mode Docs
- **Observed behavior:** `config-file.v1.json` documents `EntrypointStyles.height` (`72–512px` or `short` / `regular` / `tall`), but developers building responsive embedded games have to guess exact desktop vs. mobile inline widths/heights and whether `"tall"` is capped identically across Reddit iOS, Android, and Web feeds.
- **Concrete suggestion:** Publish an official reference table of exact rendered viewport dimensions (`min/max width × height`) for `short`, `regular`, and `tall` across Web, iOS, and Android—plus an official CSS custom property or `clientContext` viewport metric—so game devs can guarantee zero-scroll layouts on every surface without guesswork.
