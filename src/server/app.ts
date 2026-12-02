import { Hono } from 'hono';
import {
  addDays,
  generateDailyPuzzle,
  getDayNumber,
  getUtcDayKey,
  isRotatable,
  isValidDayKey,
  minClicksBetween,
  rotationMod,
  stripSolution,
  traceCircuit,
} from '../shared/puzzle.ts';
import type {
  CommunityStats,
  InitResponse,
  LeaderboardEntry,
  ShareCommentRequest,
  ShareCommentResponse,
  SubmitScoreRequest,
  SubmitScoreResponse,
  UserStats,
} from '../shared/types.ts';

const TIME_BUCKET = 1_000_000;

export interface StoreAdapter {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<unknown>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hSet(key: string, values: Record<string, string>): Promise<unknown>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
  zAdd(key: string, member: { member: string; score: number }): Promise<unknown>;
  zRange(key: string, start: number, stop: number): Promise<Array<{ member: string; score: number }>>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zCard(key: string): Promise<number>;
}

export interface PlatformAdapter {
  isLocalDemo: boolean;
  getContext(): {
    postId: string;
    subredditName: string;
    dayKeyOverride?: string;
  };
  getCurrentUsername(): Promise<string>;
  submitComment(postId: string, text: string): Promise<{ id: string; permalink?: string }>;
  submitDailyCustomPost(subredditName: string, title: string): Promise<{ id: string; url: string }>;
}

function encodeScore(moves: number, timeMs: number): number {
  const clampedMs = Math.min(Math.max(0, Math.round(timeMs)), TIME_BUCKET - 1);
  return moves * TIME_BUCKET + clampedMs;
}

function decodeScore(score: number): { moves: number; timeMs: number } {
  const moves = Math.floor(score / TIME_BUCKET);
  const timeMs = Math.round(score - moves * TIME_BUCKET);
  return { moves, timeMs };
}

function calcPercentile(rank: number, total: number): number {
  if (total <= 1) return 100;
  return Math.max(0, Math.min(100, Math.round(((total - rank) / (total - 1)) * 100)));
}

function lbKey(dayKey: string): string {
  return `rz:lb:${dayKey}`;
}

function statsKey(dayKey: string): string {
  return `rz:stats:${dayKey}`;
}

function userKey(username: string): string {
  return `rz:user:${username}`;
}

function doneKey(dayKey: string, username: string): string {
  return `rz:done:${dayKey}:${username}`;
}

function archiveDoneKey(username: string): string {
  return `rz:arch:${username}`;
}

async function readCommunityStats(store: StoreAdapter, dayKey: string): Promise<CommunityStats> {
  const raw = await store.hGetAll(statsKey(dayKey));
  const totalSolvers = Number(raw.solvers ?? 0);
  const parSolvers = Number(raw.parSolvers ?? 0);
  const totalMoves = Number(raw.totalMoves ?? 0);
  return {
    totalSolvers,
    parSolvers,
    avgMoves: totalSolvers > 0 ? Number((totalMoves / totalSolvers).toFixed(1)) : 0,
  };
}

async function readLeaderboard(store: StoreAdapter, dayKey: string, par: number, limit = 10): Promise<LeaderboardEntry[]> {
  const rows = await store.zRange(lbKey(dayKey), 0, limit - 1);
  return rows.map((row, idx) => {
    const { moves, timeMs } = decodeScore(row.score);
    return {
      username: row.member,
      moves,
      timeMs,
      rank: idx + 1,
      isPar: moves <= par,
    };
  });
}

async function readUserStats(store: StoreAdapter, username: string, dayKey: string): Promise<UserStats> {
  const [profile, doneRaw, rankZero, total] = await Promise.all([
    store.hGetAll(userKey(username)),
    store.hGetAll(doneKey(dayKey, username)),
    store.zRank(lbKey(dayKey), username),
    store.zCard(lbKey(dayKey)),
  ]);

  const lastDay = profile.lastDay ?? '';
  const yesterday = addDays(dayKey, -1);
  const rawStreak = Number(profile.streak ?? 0);
  const activeStreak = lastDay === dayKey || lastDay === yesterday ? rawStreak : 0;

  let todayResult: UserStats['todayResult'] = null;
  if (doneRaw.moves) {
    const rank = typeof rankZero === 'number' ? rankZero + 1 : total || 1;
    todayResult = {
      moves: Number(doneRaw.moves),
      timeMs: Number(doneRaw.timeMs ?? 0),
      rank,
      percentile: calcPercentile(rank, Math.max(total, 1)),
      sharedCommentId: doneRaw.sharedCommentId || undefined,
    };
  }

  return {
    username,
    streak: activeStreak,
    bestStreak: Number(profile.bestStreak ?? 0),
    totalSolved: Number(profile.totalSolved ?? 0),
    parCount: Number(profile.parCount ?? 0),
    todayResult,
  };
}

export function createRelayZeroApp(store: StoreAdapter, platform: PlatformAdapter): Hono {
  const app = new Hono();

  const resolveTodayKey = (): string => {
    const override = platform.getContext().dayKeyOverride;
    if (override && isValidDayKey(override)) return override;
    return getUtcDayKey();
  };

  app.get('/api/health', (c) => c.json({ ok: true, app: 'relay-zero', dayKey: resolveTodayKey() }));

  app.get('/api/init', async (c) => {
    const ctx = platform.getContext();
    const todayKey = resolveTodayKey();
    const puzzle = generateDailyPuzzle(todayKey);
    const username = await platform.getCurrentUsername();

    const [userStats, community, leaderboard, archMap] = await Promise.all([
      readUserStats(store, username, todayKey),
      readCommunityStats(store, todayKey),
      readLeaderboard(store, todayKey, puzzle.par, 10),
      store.hGetAll(archiveDoneKey(username)),
    ]);

    // Last 7 days archive (covering all difficulty tiers including Sunday MASTER 6x6!)
    const archiveDays: InitResponse['archiveDays'] = [];
    for (let offset = 1; offset <= 7; offset++) {
      const dk = addDays(todayKey, -offset);
      const p = generateDailyPuzzle(dk);
      archiveDays.push({
        dayKey: dk,
        dayNumber: p.dayNumber,
        tier: p.tier,
        par: p.par,
        solved: Boolean(archMap[dk]),
      });
    }

    const payload: InitResponse = {
      dayKey: todayKey,
      dayNumber: puzzle.dayNumber,
      postId: ctx.postId,
      subredditName: ctx.subredditName,
      username,
      isLocalDemo: platform.isLocalDemo,
      userStats,
      community,
      leaderboard,
      archiveDays,
    };
    return c.json(payload);
  });

  app.get('/api/puzzle', (c) => {
    const todayKey = resolveTodayKey();
    const requested = c.req.query('day') ?? todayKey;
    if (!isValidDayKey(requested)) {
      return c.json({ error: 'Invalid day parameter (expected YYYY-MM-DD)' }, 400);
    }
    if (requested > todayKey) {
      return c.json({ error: 'Future puzzles are locked until 00:00 UTC' }, 403);
    }
    const puzzle = generateDailyPuzzle(requested);
    return c.json({
      puzzle: stripSolution(puzzle),
      isToday: requested === todayKey,
    });
  });

  app.post('/api/submit', async (c) => {
    let body: SubmitScoreRequest;
    try {
      body = await c.req.json<SubmitScoreRequest>();
    } catch {
      return c.json({ error: 'Malformed JSON body' }, 400);
    }

    const todayKey = resolveTodayKey();
    const { dayKey, moves, timeMs, rotations, isArchive } = body;

    if (!dayKey || !isValidDayKey(dayKey) || dayKey > todayKey) {
      return c.json({ error: 'Invalid or future dayKey' }, 400);
    }
    if (!Number.isInteger(moves) || moves < 1 || moves > 999) {
      return c.json({ error: 'Invalid move count' }, 400);
    }
    if (typeof timeMs !== 'number' || !Number.isFinite(timeMs) || timeMs < 200 || timeMs > 3_600_000) {
      return c.json({ error: 'Invalid completion time' }, 400);
    }

    const puzzle = generateDailyPuzzle(dayKey);
    if (!Array.isArray(rotations) || rotations.length !== puzzle.cells.length) {
      return c.json({ error: 'Invalid rotations payload' }, 400);
    }

    // Strict server-side integrity verification
    for (let i = 0; i < puzzle.cells.length; i++) {
      const cell = puzzle.cells[i]!;
      const r = rotations[i]!;
      if (!Number.isInteger(r)) {
        return c.json({ error: 'Non-integer rotation state' }, 400);
      }
      if (!isRotatable(cell.kind)) {
        if (r !== puzzle.initialRots[i]) {
          return c.json({ error: 'Static tile orientation modified' }, 400);
        }
      } else {
        const mod = rotationMod(cell.kind);
        if (r < 0 || r >= mod) {
          return c.json({ error: 'Tile rotation out of range' }, 400);
        }
      }
    }

    const trace = traceCircuit(puzzle.cells, rotations, puzzle.size);
    if (!trace.solved) {
      return c.json({ error: 'Submitted circuit is not solved', verified: false }, 400);
    }

    const minNeeded = minClicksBetween(puzzle.cells, puzzle.initialRots, rotations);
    if (moves < puzzle.par || moves < minNeeded) {
      return c.json({ error: 'Impossible move count below optimal par', verified: false }, 400);
    }

    const username = await platform.getCurrentUsername();
    const isPar = moves <= puzzle.par;

    // Archive runs track personal archive completion without polluting today's official daily board
    if (isArchive || dayKey !== todayKey) {
      await store.hSet(archiveDoneKey(username), { [dayKey]: `${moves}:${Math.round(timeMs)}` });
      const [userStats, community, leaderboard] = await Promise.all([
        readUserStats(store, username, todayKey),
        readCommunityStats(store, todayKey),
        readLeaderboard(store, todayKey, generateDailyPuzzle(todayKey).par, 10),
      ]);
      const resp: SubmitScoreResponse = {
        accepted: true,
        verified: true,
        alreadyCompleted: false,
        rank: 0,
        totalSolvers: community.totalSolvers,
        percentile: 0,
        isPar,
        userStats,
        community,
        leaderboard,
      };
      return c.json(resp);
    }

    // First-completion lock for official daily leaderboard (prevents reset-scumming)
    const existing = await store.hGetAll(doneKey(dayKey, username));
    const alreadyCompleted = Boolean(existing.moves);

    if (!alreadyCompleted) {
      const composite = encodeScore(moves, timeMs);
      await store.zAdd(lbKey(dayKey), { member: username, score: composite });
      await store.hSet(doneKey(dayKey, username), {
        moves: String(moves),
        timeMs: String(Math.round(timeMs)),
        completedAt: String(Date.now()),
      });

      // Community aggregates
      await store.hIncrBy(statsKey(dayKey), 'solvers', 1);
      await store.hIncrBy(statsKey(dayKey), 'totalMoves', moves);
      if (isPar) {
        await store.hIncrBy(statsKey(dayKey), 'parSolvers', 1);
      }

      // User profile & daily streak
      const profile = await store.hGetAll(userKey(username));
      const prevDay = profile.lastDay ?? '';
      const yesterday = addDays(dayKey, -1);
      const prevStreak = Number(profile.streak ?? 0);
      const nextStreak = prevDay === yesterday ? prevStreak + 1 : 1;
      const bestStreak = Math.max(Number(profile.bestStreak ?? 0), nextStreak);
      const totalSolved = Number(profile.totalSolved ?? 0) + 1;
      const parCount = Number(profile.parCount ?? 0) + (isPar ? 1 : 0);

      await store.hSet(userKey(username), {
        lastDay: dayKey,
        streak: String(nextStreak),
        bestStreak: String(bestStreak),
        totalSolved: String(totalSolved),
        parCount: String(parCount),
      });
    }

    const [rankZero, totalSolvers, userStats, community, leaderboard] = await Promise.all([
      store.zRank(lbKey(dayKey), username),
      store.zCard(lbKey(dayKey)),
      readUserStats(store, username, dayKey),
      readCommunityStats(store, dayKey),
      readLeaderboard(store, dayKey, puzzle.par, 10),
    ]);

    const rank = typeof rankZero === 'number' ? rankZero + 1 : Math.max(1, totalSolvers);
    const resp: SubmitScoreResponse = {
      accepted: true,
      verified: true,
      alreadyCompleted,
      rank,
      totalSolvers: Math.max(1, totalSolvers),
      percentile: calcPercentile(rank, Math.max(1, totalSolvers)),
      isPar: alreadyCompleted ? Number(existing.moves) <= puzzle.par : isPar,
      userStats,
      community,
      leaderboard,
    };
    return c.json(resp);
  });

  app.post('/api/share-comment', async (c) => {
    let body: ShareCommentRequest;
    try {
      body = await c.req.json<ShareCommentRequest>();
    } catch {
      return c.json<ShareCommentResponse>({ ok: false, error: 'Malformed request' }, 400);
    }

    const todayKey = resolveTodayKey();
    const dayKey = body.dayKey || todayKey;
    const text = (body.scorecardText ?? '').trim();

    if (!text.startsWith('**RELAY ZERO') || text.length > 650) {
      return c.json<ShareCommentResponse>({ ok: false, error: 'Invalid scorecard format' }, 400);
    }

    const username = await platform.getCurrentUsername();
    const done = await store.hGetAll(doneKey(dayKey, username));
    if (dayKey === todayKey && !done.moves) {
      return c.json<ShareCommentResponse>({ ok: false, error: 'Complete today’s circuit before posting' }, 403);
    }
    if (done.sharedCommentId) {
      return c.json<ShareCommentResponse>({
        ok: true,
        commentId: done.sharedCommentId,
      });
    }

    const ctx = platform.getContext();
    try {
      const comment = await platform.submitComment(ctx.postId, text);
      if (dayKey === todayKey) {
        await store.hSet(doneKey(dayKey, username), { sharedCommentId: comment.id });
      }
      return c.json<ShareCommentResponse>({
        ok: true,
        commentId: comment.id,
        permalink: comment.permalink,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to post comment';
      return c.json<ShareCommentResponse>({ ok: false, error: message }, 502);
    }
  });

  // --- Devvit Internal Hooks (Menu, App Install Trigger, Daily UTC Scheduler) ---
  const createTodaysPost = async (force = false) => {
    const ctx = platform.getContext();
    const todayKey = resolveTodayKey();
    const lockKey = `rz:post:${ctx.subredditName}:${todayKey}`;
    if (!force) {
      const existingPostId = await store.get(lockKey);
      if (existingPostId) {
        return { postId: existingPostId, url: '', skipped: true };
      }
    }
    const puzzle = generateDailyPuzzle(todayKey);
    const numTag = `#${String(getDayNumber(todayKey)).padStart(3, '0')}`;
    const title = `RELAY ZERO ${numTag} · ${todayKey} [${puzzle.tier} · Par ${puzzle.par}]`;
    const post = await platform.submitDailyCustomPost(ctx.subredditName, title);
    await store.set(lockKey, post.id);
    return { postId: post.id, url: post.url, skipped: false };
  };

  app.post('/internal/menu/post-create', async (c) => {
    try {
      const created = await createTodaysPost(true);
      return c.json({
        navigateTo: created.url || undefined,
        showToast: { text: 'Relay Zero daily puzzle post created!', appearance: 'success' },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create post';
      return c.json({ showToast: msg }, 500);
    }
  });

  app.post('/internal/triggers/on-app-install', async (c) => {
    try {
      await createTodaysPost(false);
    } catch (err) {
      console.error('on-app-install post creation failed:', err);
    }
    return c.json({ status: 'ok' });
  });

  app.post('/internal/scheduler/daily-post', async (c) => {
    try {
      await createTodaysPost(false);
    } catch (err) {
      console.error('daily-post scheduler failed:', err);
    }
    return c.json({ status: 'ok' });
  });

  return app;
}
