import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRelayZeroApp, type PlatformAdapter, type StoreAdapter } from '../src/server/app.ts';
import { addDays, generateDailyPuzzle, traceCircuit } from '../src/shared/puzzle.ts';
import { buildSpoilerFreeScorecard } from '../src/shared/scorecard.ts';

function createMemoryStore(): StoreAdapter {
  const kv = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();

  const getHash = (k: string) => {
    let m = hashes.get(k);
    if (!m) {
      m = new Map();
      hashes.set(k, m);
    }
    return m;
  };
  const getZ = (k: string) => {
    let m = zsets.get(k);
    if (!m) {
      m = new Map();
      zsets.set(k, m);
    }
    return m;
  };
  const sortedEntries = (k: string) =>
    [...getZ(k).entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));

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
      sortedEntries(k)
        .slice(start, stop + 1)
        .map(([member, score]) => ({ member, score })),
    zRank: async (k, member) => {
      const idx = sortedEntries(k).findIndex(([m]) => m === member);
      return idx >= 0 ? idx : undefined;
    },
    zCard: async (k) => getZ(k).size,
  };
}

describe('RELAY ZERO — Devvit Server API, Anti-Cheat, Leaderboard & Streaks', () => {
  it('enforces server-side solution verification, anti-cheat par floor, streaks, leaderboard ordering, and comment dedup', async () => {
    const store = createMemoryStore();
    let currentDay = '2026-12-01';
    let currentUser = 'alice_optics';
    const postedComments: Array<{ postId: string; text: string }> = [];
    const createdPosts: Array<{ subreddit: string; title: string }> = [];

    const platform: PlatformAdapter = {
      isLocalDemo: true,
      getContext: () => ({
        postId: 't3_demo123',
        subredditName: 'relayzerotest',
        dayKeyOverride: currentDay,
      }),
      getCurrentUsername: async () => currentUser,
      submitComment: async (postId, text) => {
        postedComments.push({ postId, text });
        return { id: `t1_cmt_${postedComments.length}`, permalink: '/r/relayzerotest/comments/demo123' };
      },
      submitDailyCustomPost: async (subreddit, title) => {
        createdPosts.push({ subreddit, title });
        return { id: `t3_post_${createdPosts.length}`, url: 'https://reddit.com/r/relayzerotest/demo' };
      },
    };

    const app = createRelayZeroApp(store, platform);

    // 1. /api/init returns clean state + 7 archive days
    const initRes = await app.request('/api/init');
    assert.equal(initRes.status, 200);
    const initJson = (await initRes.json()) as { dayKey: string; archiveDays: unknown[] };
    assert.equal(initJson.dayKey, '2026-12-01');
    assert.equal(initJson.archiveDays.length, 7);

    // 2. /api/puzzle strips solutionRots and blocks future dates
    const futureRes = await app.request('/api/puzzle?day=2026-12-02');
    assert.equal(futureRes.status, 403);
    const puzRes = await app.request('/api/puzzle?day=2026-12-01');
    assert.equal(puzRes.status, 200);
    const puzJson = (await puzRes.json()) as { puzzle: Record<string, unknown> };
    assert.equal('solutionRots' in puzJson.puzzle, false, 'solutionRots must never leak to client');

    const puzzle = generateDailyPuzzle(currentDay);

    // 3. Anti-cheat rejects unsolved board
    const badSolve = await app.request('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: currentDay,
        moves: puzzle.par,
        timeMs: 12000,
        rotations: puzzle.initialRots,
      }),
    });
    assert.equal(badSolve.status, 400);

    // 4. Anti-cheat rejects impossible move count below mathematical BFS Par
    const cheatPar = await app.request('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: currentDay,
        moves: puzzle.par - 1,
        timeMs: 12000,
        rotations: puzzle.solutionRots,
      }),
    });
    assert.equal(cheatPar.status, 400);

    // 5. Valid solve by alice_optics (par + 1, 25s)
    const aliceSub = await app.request('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: currentDay,
        moves: puzzle.par + 1,
        timeMs: 25_000,
        rotations: puzzle.solutionRots,
      }),
    });
    assert.equal(aliceSub.status, 200);
    const aliceJson = (await aliceSub.json()) as { rank: number; userStats: { streak: number } };
    assert.equal(aliceJson.rank, 1);
    assert.equal(aliceJson.userStats.streak, 1);

    // 6. Replay by alice_optics cannot overwrite her first-completion official score!
    const aliceReplay = await app.request('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: currentDay,
        moves: puzzle.par,
        timeMs: 5_000,
        rotations: puzzle.solutionRots,
      }),
    });
    assert.equal(aliceReplay.status, 200);
    const replayJson = (await aliceReplay.json()) as { alreadyCompleted: boolean; leaderboard: Array<{ moves: number }> };
    assert.equal(replayJson.alreadyCompleted, true);
    assert.equal(replayJson.leaderboard[0]!.moves, puzzle.par + 1);

    // 7. bob_prism solves in exact Par -> jumps ahead of alice to #1!
    currentUser = 'bob_prism';
    const bobSub = await app.request('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: currentDay,
        moves: puzzle.par,
        timeMs: 18_400,
        rotations: puzzle.solutionRots,
      }),
    });
    assert.equal(bobSub.status, 200);
    const bobJson = (await bobSub.json()) as { rank: number; percentile: number; leaderboard: Array<{ username: string }> };
    assert.equal(bobJson.rank, 1);
    assert.equal(bobJson.percentile, 100);
    assert.equal(bobJson.leaderboard[0]!.username, 'bob_prism');
    assert.equal(bobJson.leaderboard[1]!.username, 'alice_optics');

    // 8. Share spoiler-free comment works once and deduplicates repeat clicks
    const trace = traceCircuit(puzzle.cells, puzzle.solutionRots, puzzle.size);
    const card = buildSpoilerFreeScorecard({
      puzzle,
      finalRots: puzzle.solutionRots,
      trace,
      moves: puzzle.par,
      timeMs: 18_400,
      percentile: 100,
      streak: 1,
    });
    const share1 = await app.request('/api/share-comment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayKey: currentDay, scorecardText: card }),
    });
    assert.equal(share1.status, 200);
    assert.equal(postedComments.length, 1);

    const share2 = await app.request('/api/share-comment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayKey: currentDay, scorecardText: card }),
    });
    assert.equal(share2.status, 200);
    assert.equal(postedComments.length, 1, 'Duplicate share must not double-post');

    // 9. Next day streak increments cleanly to 2!
    currentDay = addDays(currentDay, 1);
    const day2Puzzle = generateDailyPuzzle(currentDay);
    const bobDay2 = await app.request('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: currentDay,
        moves: day2Puzzle.par,
        timeMs: 15_000,
        rotations: day2Puzzle.solutionRots,
      }),
    });
    assert.equal(bobDay2.status, 200);
    const bobDay2Json = (await bobDay2.json()) as { userStats: { streak: number; bestStreak: number; parCount: number } };
    assert.equal(bobDay2Json.userStats.streak, 2);
    assert.equal(bobDay2Json.userStats.bestStreak, 2);
    assert.equal(bobDay2Json.userStats.parCount, 2);

    // 10. Internal scheduler creates daily post idempotently
    const sched1 = await app.request('/internal/scheduler/daily-post', { method: 'POST' });
    const sched2 = await app.request('/internal/scheduler/daily-post', { method: 'POST' });
    assert.equal(sched1.status, 200);
    assert.equal(sched2.status, 200);
    assert.equal(createdPosts.length, 1, 'Daily cron should be idempotent per day');
  });
});
