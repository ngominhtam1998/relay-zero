import { serve } from '@hono/node-server';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { createRelayZeroApp, type PlatformAdapter, type StoreAdapter } from '../src/server/app.ts';
import { generateDailyPuzzle, getUtcDayKey } from '../src/shared/puzzle.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

function createSeededMemoryStore(todayKey: string): StoreAdapter {
  const kv = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();

  const getHash = (k: string) => {
    let m = hashes.get(k);
    if (!m) { m = new Map(); hashes.set(k, m); }
    return m;
  };
  const getZ = (k: string) => {
    let m = zsets.get(k);
    if (!m) { m = new Map(); zsets.set(k, m); }
    return m;
  };
  const sortedEntries = (k: string) =>
    [...getZ(k).entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));

  // Seed realistic local-demo leaderboard entries so local visual preview shows populated ranks
  const todayPuzzle = generateDailyPuzzle(todayKey);
  const lb = getZ(`rz:lb:${todayKey}`);
  const st = getHash(`rz:stats:${todayKey}`);
  const demoPlayers = [
    { name: 'prism_weaver', moves: todayPuzzle.par, ms: 14200 },
    { name: 'optics_kai', moves: todayPuzzle.par, ms: 21800 },
    { name: 'beam_drifter', moves: todayPuzzle.par + 1, ms: 19400 },
    { name: 'mirror_mira', moves: todayPuzzle.par + 2, ms: 31600 },
  ];
  let totalMoves = 0;
  let parSolvers = 0;
  for (const p of demoPlayers) {
    lb.set(p.name, p.moves * 1_000_000 + p.ms);
    totalMoves += p.moves;
    if (p.moves <= todayPuzzle.par) parSolvers++;
  }
  st.set('solvers', String(demoPlayers.length));
  st.set('parSolvers', String(parSolvers));
  st.set('totalMoves', String(totalMoves));

  return {
    get: async (k) => kv.get(k),
    set: async (k, v) => { kv.set(k, v); },
    hGetAll: async (k) => Object.fromEntries(getHash(k).entries()),
    hSet: async (k, vals) => {
      const h = getHash(k);
      for (const [f, v] of Object.entries(vals)) h.set(f, v);
    },
    hIncrBy: async (k, f, v) => {
      const h = getHash(k);
      const next = Number(h.get(f) ?? 0) + v;
      h.set(f, String(next));
      return next;
    },
    zAdd: async (k, { member, score }) => { getZ(k).set(member, score); },
    zRange: async (k, start, stop) =>
      sortedEntries(k).slice(start, stop + 1).map(([member, score]) => ({ member, score })),
    zRank: async (k, member) => {
      const idx = sortedEntries(k).findIndex(([m]) => m === member);
      return idx >= 0 ? idx : undefined;
    },
    zCard: async (k) => getZ(k).size,
  };
}

const todayKey = process.env.RELAY_DAY || getUtcDayKey();
const distDir = resolve(process.cwd(), 'dist/client');
const store = createSeededMemoryStore(todayKey);

const platform: PlatformAdapter = {
  isLocalDemo: true,
  getContext: () => ({
    postId: 't3_localpreview',
    subredditName: 'RelayZeroDemo',
    dayKeyOverride: todayKey,
  }),
  getCurrentUsername: async () => process.env.RELAY_USER || 'you_operator',
  submitComment: async (_postId, text) => {
    console.log('\n[LOCAL DEMO COMMENT POSTED]\n' + text + '\n');
    return { id: 't1_local_' + Date.now() };
  },
  submitDailyCustomPost: async (sub, title) => {
    console.log(`[LOCAL DEMO POST] r/${sub}: ${title}`);
    return { id: 't3_local_' + Date.now(), url: 'http://localhost:4173' };
  },
};

const app = createRelayZeroApp(store, platform);

// Serve built dist/client static files for local preview & headless visual verification
app.get('*', async (c) => {
  const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
  const safePath = resolve(distDir, '.' + reqPath);
  if (!safePath.startsWith(distDir)) return c.text('Forbidden', 403);
  try {
    const buf = await readFile(safePath);
    const mime = MIME[extname(safePath)] ?? 'application/octet-stream';
    return new Response(buf, { status: 200, headers: { 'Content-Type': mime } });
  } catch {
    try {
      const indexBuf = await readFile(join(distDir, 'index.html'));
      return new Response(indexBuf, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    } catch {
      return c.text('Run `npm run build` first so dist/client exists.', 503);
    }
  }
});

const port = Number(process.env.PORT || 4173);
serve({ fetch: app.fetch, port }, () => {
  console.log(`RELAY ZERO local preview listening on http://localhost:${port} (day=${todayKey})`);
});
