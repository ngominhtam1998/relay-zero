# RELAY ZERO — Daily Optical Signal Puzzle for Reddit

![RELAY ZERO — Daily Optical Puzzle for Reddit Devvit Web](demo_video/cover_1280x720.png)

> Built natively on **Reddit Devvit Web (`@devvit/web@0.15.6`)** for **Reddit's Game of the Day Hackathon 2026**.
>
> - **Interactive Demo & Video Showcase:** [https://ngominhtam1998.github.io/relay-zero/](https://ngominhtam1998.github.io/relay-zero/)
> - **1080p Broadcast Demo Video (Release `v1.0.0`):** [Download MP4](https://github.com/ngominhtam1998/relay-zero/releases/download/v1.0.0/relay_zero_demo_1080p.mp4)
> - **Devvit Web SDK Feedback Notes:** [DEVVIT_FEEDBACK_NOTES.md](DEVVIT_FEEDBACK_NOTES.md)
> - **License:** [MIT](LICENSE)

**RELAY ZERO** is a 60-second daily optical engineering puzzle designed specifically for Reddit's embedded post feed. Every day at `00:00 UTC`, every player across the subreddit receives the exact same deterministic optical bench—provably solvable with an **exact mathematical optimal Par** computed via Breadth-First Search—and competes for fewest moves, fastest time, daily streaks, and bragging rights in the comment thread via a **1-click spoiler-free Unicode scorecard**.

---

## How to Play (10 Seconds to Learn)

1. A live amber laser fires from the **Emitter (`🟧`)** across the optical grid.
2. **Tap / click** rotatable optical tiles to align the beam so it energizes **all Emerald Receiver Cores (`🟢`)** simultaneously:
   - **Mirror (`/`)** — Double-sided reflector. Tap flips 90°.
   - **Crystal Splitter (`◇`)** — Half-silvered cyan prism. Splits incoming light **straight through AND 90°**. Tap flips 90°.
   - **Armored Mirror (`◢`)** — One-sided gold reflector with matte steel backing. Reflects from the gold corner, **shields/absorbs** beams from the steel back. Tap rotates 90° clockwise.
   - **Red Fuse (`✕`)** — Overload hazard. If any beam touches a fuse, the circuit shorts out—reroute or shield it!
   - **Walls** — Hatched graphite blocks that cleanly absorb stray beams.
3. **Hit Par (`⚡ PAR PERFECT`)**: Every daily puzzle's `PAR` is the exact mathematical minimum number of clockwise clicks required to solve the board.
4. **Post to Comments**: Lock the circuit, check your subreddit rank & percentile, and post your **100% spoiler-free grid scorecard** straight into the Reddit thread to compare routes without spoiling any tile angles.

### Weekly Difficulty Cadence
- **Mon–Tue (`CALIBRATION`)** — `5×5`, 2 cores, 1 fuse, 1 splitter, 1 armored (`Par 4–7`)
- **Wed–Thu (`BIFURCATION`)** — `5×5`, 3 cores, 1 fuse, 2 splitters, 1 armored (`Par 5–8`)
- **Fri–Sat (`OVERLOAD`)** — `5×5`, 3 cores, 2 fuses, 2 splitters, 2 armored (`Par 5–9`)
- **Sunday (`MASTER`)** — `6×6`, 4 cores, 2 fuses, 2 splitters, 2 armored (`Par 6–10`)

---

## Reddit Devvit Web Integration

- **Inline + Expanded Modes (`devvit.json`)**: Fits cleanly inside Reddit's embedded post viewport (`height: "tall"`, zero scrollbars on both `390×520` mobile portrait and `700×520` desktop) with a live animated laser splash overlay and 1-tap `requestExpandedMode` fullscreen toggle.
- **Devvit Redis Leaderboard & Streaks (`@devvit/web/server`)**:
  - Composite sorted-set scoring (`moves * 1_000_000 + timeMs`) ranks players by fewest moves first, fastest completion time second.
  - Real-time rank, percentile (`Beat X%`), community solve count, Par rate, and multi-day streaks.
  - **Server-side Anti-Cheat Verification**: `POST /api/submit` reconstructs the daily board on the Devvit server, ray-traces the submitted rotation array, rejects unsolved boards or move counts below mathematical `par`, and locks each user's first official daily completion so practice replays cannot game the leaderboard.
- **1-Click Comment Scorecard (`reddit.submitComment` + `canRunAsUser`)**: Posts an aligned, spoiler-free Unicode grid directly under the daily post (deduplicated per user/day) with native Share Sheet / clipboard fallback.
- **Automated Daily Posts (`scheduler.tasks`, `triggers.onAppInstall`, `menu.items`)**:
  - Daily UTC cron (`0 0 * * *`) auto-publishes each new `RELAY ZERO #NNN` interactive post idempotently.
  - Moderator subreddit menu action (`Create Relay Zero Daily Post`) & automatic initial post creation on app install.
- **7-Day Archive Mode**: Players and judges can test any of the past 7 daily boards (covering all four difficulty tiers, including Sunday `6×6 MASTER`) in practice mode without polluting today's leaderboard.

---

## Architecture & Footprint

- **Zero heavy frameworks, zero external network assets**: Pure TypeScript, HiDPI 60fps HTML5 Canvas renderer (`src/client/renderer.ts`), synthesized Web Audio API tactile foley (`src/client/audio.ts`), and zero third-party font/CDN requests (100% Devvit CSP-clean).
- **Client bundle**: `~23.4 KB` gzipped total (`HTML + CSS + JS`) for instant in-feed load.
- **Server bundle**: Hono API + Devvit internal hooks (`src/server/index.ts` → self-contained CJS `dist/server/index.cjs`).

```text
├── devvit.json                # Schema-validated Devvit Web v1 config (post, server, redis, reddit, menu, triggers, scheduler)
├── src/
│   ├── shared/
│   │   ├── types.ts           # Shared client/server types
│   │   ├── puzzle.ts          # Deterministic FNV-1a/Mulberry32 generator, ray-tracer, exact BFS Par solver
│   │   └── scorecard.ts       # Spoiler-free uniform-width Unicode scorecard formatter
│   ├── server/
│   │   ├── app.ts             # Hono API (/api/init, /api/puzzle, /api/submit, /api/share-comment, /internal/*)
│   │   └── index.ts           # Production @devvit/web/server + Redis + Reddit API adapter
│   └── client/
│       ├── index.html         # Zero-scroll responsive Swiss-arcade shell
│       ├── styles.css         # Mobile (390×520) + Desktop (700×520) dark editorial styling
│       ├── renderer.ts        # 60fps HiDPI Canvas bench with spring rotations, animated laser pulses & sparks
│       ├── audio.ts           # Pure Web Audio mechanical clicks, harmonic lock chimes & victory chords
│       ├── devvitBridge.ts    # Safe @devvit/web/client wrapper (expanded mode, toasts, user consent, share)
│       └── main.ts            # Game controller, keyboard accessibility, archive & leaderboard views
├── scripts/
│   └── dev-local.ts           # Standalone local preview server (serves dist/client + live seeded /api/*)
└── tests/
    ├── puzzle.test.ts         # 365-day consecutive exact BFS solvability & Par verification suite
    └── server.test.ts         # End-to-end API, anti-cheat, leaderboard, streak & scheduler integration tests
```

---

## Local Development & Verification

```bash
# Install dependencies
npm install

# Typecheck (client + server), build dist/client & dist/server/index.cjs
npm run build

# Run full test suite (verifies 365 consecutive daily puzzles + server API/anti-cheat)
npm test

# Run standalone local preview at http://localhost:4173
npm run dev:local
```

## Deploying to Your Reddit Test Subreddit (Hackathon Submission)

> **Important:** Per hackathon rules, keep the app uploaded for testing on a public test subreddit with `< 200` members—do **not** submit for public Reddit App Directory review during the judging window.

```bash
# 1. Authenticate with your Reddit developer account (one-time)
npx devvit login

# 2. Build client + server bundles and upload app to developers.reddit.com
npm run deploy

# 3. Playtest live on your public test subreddit (replace <your_test_subreddit>)
npx devvit playtest <your_test_subreddit>
```

Once installed on `r/<your_test_subreddit>`:
- `onAppInstall` automatically creates the initial **RELAY ZERO** interactive post (or open Subreddit Mod Menu → **Create Relay Zero Daily Post**).
- Copy your **App Listing URL** (`https://developers.reddit.com/apps/relay-zero`) and **Demo Post URL** into Devpost!
