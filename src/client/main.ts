import {
  generateDailyPuzzle,
  getUtcDayKey,
  isRotatable,
  rotationMod,
  stripSolution,
  traceCircuit,
} from '../shared/puzzle.ts';
import { buildSpoilerFreeScorecard, formatDuration, getRatingBadge } from '../shared/scorecard.ts';
import type {
  DailyPuzzle,
  InitResponse,
  LeaderboardEntry,
  ShareCommentResponse,
  SubmitScoreResponse,
  TraceResult,
} from '../shared/types.ts';
import { SoundEngine } from './audio.ts';
import {
  ensureUserCommentPermission,
  notifyToast,
  shareScorecardNative,
  toggleExpandedView,
} from './devvitBridge.ts';
import { BoardRenderer } from './renderer.ts';

type PublicPuzzle = Omit<DailyPuzzle, 'solutionRots'>;

interface UndoStep {
  idx: number;
  prevRot: number;
}

const sound = new SoundEngine();
const canvas = document.getElementById('board-canvas') as HTMLCanvasElement;
const renderer = new BoardRenderer(canvas);

// DOM elements
const elDayBadge = document.getElementById('day-badge')!;
const elHudTargets = document.getElementById('hud-targets')!;
const elHudMoves = document.getElementById('hud-moves')!;
const elHudPar = document.getElementById('hud-par')!;
const elHudTimer = document.getElementById('hud-timer')!;
const elStatus = document.getElementById('status-line')!;

const elRailTier = document.getElementById('rail-tier')!;
const elRailStreak = document.getElementById('rail-streak')!;
const elRailMoves = document.getElementById('rail-moves')!;
const elRailPar = document.getElementById('rail-par')!;
const elRailTime = document.getElementById('rail-time')!;
const elRailTargets = document.getElementById('rail-targets')!;
const elRailLb = document.getElementById('rail-lb')!;

const elSplash = document.getElementById('splash-overlay')!;
const elSplashKicker = document.getElementById('splash-kicker')!;
const elSplashPar = document.getElementById('splash-par')!;
const elSplashCores = document.getElementById('splash-cores')!;
const elSplashSolved = document.getElementById('splash-solved')!;
const elSplashReturning = document.getElementById('splash-returning')!;
const btnPlay = document.getElementById('btn-play') as HTMLButtonElement;

const elVictory = document.getElementById('victory-overlay')!;
const elVicBadge = document.getElementById('vic-badge')!;
const elVicSub = document.getElementById('vic-sub')!;
const elVicMoves = document.getElementById('vic-moves')!;
const elVicTime = document.getElementById('vic-time')!;
const elVicRank = document.getElementById('vic-rank')!;
const elVicStreak = document.getElementById('vic-streak')!;
const elVicGrid = document.getElementById('vic-grid')!;
const btnPostComment = document.getElementById('btn-post-comment') as HTMLButtonElement;

const elRanks = document.getElementById('ranks-overlay')!;
const elRanksList = document.getElementById('ranks-list')!;
const elRanksCommunity = document.getElementById('ranks-community')!;

const elArchive = document.getElementById('archive-overlay')!;
const elArchiveList = document.getElementById('archive-list')!;

const btnSound = document.getElementById('btn-sound') as HTMLButtonElement;
const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
const btnRailUndo = document.getElementById('btn-rail-undo') as HTMLButtonElement;
const btnRailReset = document.getElementById('btn-rail-reset') as HTMLButtonElement;
const btnTodayReturn = document.getElementById('btn-today-return') as HTMLButtonElement;

// Application state
let initData: InitResponse | null = null;
let puzzle: PublicPuzzle | null = null;
let rots: number[] = [];
let trace: TraceResult | null = null;
let undoStack: UndoStep[] = [];
let moves = 0;
let startedAtMs = 0;
let finishedTimeMs = 0;
let isArchiveMode = false;
let isSolvedLock = false;
let lastScorecard = '';
let lastSubmission: SubmitScoreResponse | null = null;
let focusCellIdx = -1;
let timerInterval = 0;

function layoutCanvas(): void {
  const stage = document.querySelector('.stage') as HTMLElement;
  const rect = stage.getBoundingClientRect();
  const isWide = window.innerWidth >= 640;
  const availW = isWide ? rect.width - 248 : rect.width - 8;
  const availH = rect.height - 8;
  const side = Math.max(256, Math.min(availW, availH, 420));
  renderer.resize(side);
}

function currentElapsedMs(): number {
  if (isSolvedLock) return finishedTimeMs;
  if (!startedAtMs) return 0;
  return Math.max(0, performance.now() - startedAtMs);
}

function updateSoundIcon(): void {
  btnSound.textContent = sound.isMuted() ? '🔇' : '🔊';
}

function renderMiniLeaderboard(rows: LeaderboardEntry[], me: string): void {
  if (!rows.length) {
    elRailLb.innerHTML = `<div class="mini-lb-row"><span class="mini-lb-name" style="color:var(--muted)">Be first to solve!</span></div>`;
    return;
  }
  elRailLb.innerHTML = rows
    .slice(0, 3)
    .map(
      (r) =>
        `<div class="mini-lb-row ${r.username === me ? 'me' : ''}">
          <span class="mini-lb-name">#${r.rank} u/${escapeHtml(r.username)}</span>
          <span>${r.moves}mv · ${formatDuration(r.timeMs)}</span>
        </div>`,
    )
    .join('');
}

function renderFullLeaderboard(): void {
  if (!initData) return;
  const me = initData.username;
  const rows = initData.leaderboard;
  if (!rows.length) {
    elRanksList.innerHTML = `<div class="rank-row"><span class="rank-user" style="color:var(--muted)">No verified completions yet today. Solve the circuit to claim #1!</span></div>`;
  } else {
    elRanksList.innerHTML = rows
      .map(
        (r) =>
          `<div class="rank-row ${r.username === me ? 'me' : ''}">
            <div class="rank-left">
              <span class="rank-num">#${r.rank}</span>
              <span class="rank-user">u/${escapeHtml(r.username)}</span>
            </div>
            <div class="rank-right">
              <strong>${r.moves}</strong> mv · ${formatDuration(r.timeMs)}${r.isPar ? '<span class="par-dot" title="Par Perfect">⚡</span>' : ''}
            </div>
          </div>`,
      )
      .join('');
  }
  const c = initData.community;
  elRanksCommunity.textContent =
    c.totalSolvers > 0
      ? `${c.totalSolvers} solved today · ${c.parSolvers} hit Par · Avg ${c.avgMoves} moves`
      : `Daily #${String(initData.dayNumber).padStart(3, '0')} · r/${initData.subredditName || 'RelayZero'}`;
}

function renderArchiveList(): void {
  if (!initData || !puzzle) return;
  const activeKey = puzzle.dayKey;
  const items = [
    {
      dayKey: initData.dayKey,
      dayNumber: initData.dayNumber,
      tier: generateDailyPuzzle(initData.dayKey).tier,
      par: generateDailyPuzzle(initData.dayKey).par,
      solved: Boolean(initData.userStats.todayResult),
      isToday: true,
    },
    ...initData.archiveDays.map((d) => ({ ...d, isToday: false })),
  ];

  elArchiveList.innerHTML = items
    .map(
      (d) =>
        `<button class="arch-row ${d.dayKey === activeKey ? 'active' : ''}" data-day="${d.dayKey}" data-today="${d.isToday ? '1' : '0'}">
          <div>
            <strong>${d.isToday ? 'TODAY · ' : ''}#${String(d.dayNumber).padStart(3, '0')}</strong>
            <span style="color:var(--muted);margin-left:6px;font-size:11px">${d.dayKey}</span>
          </div>
          <div class="arch-meta">
            <span>${d.tier}</span>
            <span>PAR ${d.par}</span>
            <span style="color:${d.solved ? 'var(--emerald)' : 'var(--muted)'}">${d.solved ? '✓' : '→'}</span>
          </div>
        </button>`,
    )
    .join('');

  elArchiveList.querySelectorAll<HTMLButtonElement>('.arch-row').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dk = btn.dataset.day!;
      const isToday = btn.dataset.today === '1';
      elArchive.classList.add('hidden');
      void loadBoard(dk, !isToday, true);
    });
  });
}

function updateHud(): void {
  if (!puzzle || !trace) return;
  const targetsTxt = `${trace.litReceivers.length}/${trace.totalReceivers}`;
  const timeTxt = formatDuration(currentElapsedMs());

  elHudTargets.textContent = targetsTxt;
  elHudMoves.textContent = String(moves);
  elHudPar.textContent = String(puzzle.par);
  elHudTimer.textContent = timeTxt;

  elRailTier.textContent = isArchiveMode ? `ARCHIVE · ${puzzle.tier}` : puzzle.tier;
  elRailMoves.textContent = String(moves);
  elRailPar.textContent = String(puzzle.par);
  elRailTime.textContent = timeTxt;
  elRailTargets.textContent = targetsTxt;
  elRailStreak.textContent = `🔥 ${initData?.userStats.streak ?? 0}`;

  const dayTag = `#${String(puzzle.dayNumber).padStart(3, '0')}`;
  elDayBadge.textContent = isArchiveMode ? `ARC ${dayTag}` : dayTag;
  elDayBadge.className = `pill ${isArchiveMode ? 'pill-archive' : 'pill-day'}`;

  btnTodayReturn.classList.toggle('hidden', !isArchiveMode);
  const canUndo = undoStack.length > 0 && !isSolvedLock;
  btnUndo.disabled = !canUndo;
  btnRailUndo.disabled = !canUndo;

  elStatus.classList.remove('danger', 'success');
  if (trace.solved) {
    elStatus.classList.add('success');
    elStatus.textContent = `✓ LOCKED · ${moves}/${puzzle.par} moves!`;
  } else if (trace.overloaded) {
    elStatus.classList.add('danger');
    elStatus.textContent = '⚡ SHORT CIRCUIT — Avoid fuse!';
  } else if (isArchiveMode) {
    elStatus.textContent = `Archive #${String(puzzle.dayNumber).padStart(3, '0')} · Par ${puzzle.par}`;
  } else {
    const rem = trace.totalReceivers - trace.litReceivers.length;
    elStatus.textContent =
      rem === 1
        ? '1 emerald core left — tap tiles to lock.'
        : `Energize all ${trace.totalReceivers} cores · Par ${puzzle.par}.`;
  }
}

async function loadBoard(dayKey: string, archive: boolean, autoStart = false): Promise<void> {
  isArchiveMode = archive;
  isSolvedLock = false;
  undoStack = [];
  moves = 0;
  startedAtMs = autoStart ? performance.now() : 0;
  finishedTimeMs = 0;
  lastSubmission = null;
  focusCellIdx = -1;

  let loaded: PublicPuzzle | null = null;
  try {
    const res = await fetch(`/api/puzzle?day=${encodeURIComponent(dayKey)}`);
    if (res.ok) {
      const json = (await res.json()) as { puzzle: PublicPuzzle };
      loaded = json.puzzle;
    }
  } catch {
    // Offline fallback uses identical deterministic engine
  }
  puzzle = loaded ?? stripSolution(generateDailyPuzzle(dayKey));
  rots = [...puzzle.initialRots];
  trace = traceCircuit(puzzle.cells, rots, puzzle.size);

  renderer.setState(puzzle, rots, trace, -2);
  layoutCanvas();
  updateHud();

  elVictory.classList.add('hidden');
  elRanks.classList.add('hidden');
  elArchive.classList.add('hidden');

  if (autoStart) {
    elSplash.classList.add('hidden');
  } else {
    elSplash.classList.remove('hidden');
  }
}

function handleTileClick(idx: number): void {
  if (!puzzle || isSolvedLock) return;
  if (!elSplash.classList.contains('hidden')) return;
  if (idx < 0 || idx >= puzzle.cells.length) return;
  const cell = puzzle.cells[idx]!;
  if (!isRotatable(cell.kind)) return;

  if (!startedAtMs) startedAtMs = performance.now();

  const prevLit = trace?.litReceivers.length ?? 0;
  const prevRot = rots[idx]!;
  const mod = rotationMod(cell.kind);
  const nextRot = (prevRot + 1) % mod;

  undoStack.push({ idx, prevRot });
  rots[idx] = nextRot;
  moves++;

  const nextTrace = traceCircuit(puzzle.cells, rots, puzzle.size);
  trace = nextTrace;

  sound.playTick(cell.kind);
  if (nextTrace.solved) {
    finishedTimeMs = Math.max(250, performance.now() - startedAtMs);
    isSolvedLock = true;
    sound.playVictory(moves <= puzzle.par);
    renderer.setState(puzzle, rots, nextTrace, idx, true, 1);
    updateHud();
    void onPuzzleSolved();
  } else {
    if (nextTrace.overloaded) {
      sound.playOverload();
    } else if (nextTrace.litReceivers.length > prevLit) {
      sound.playReceiverLock(nextTrace.litReceivers.length);
    }
    renderer.setState(puzzle, rots, nextTrace, idx, false, 1);
    updateHud();
  }
}

function handleUndo(): void {
  if (!puzzle || isSolvedLock || undoStack.length === 0) return;
  const step = undoStack.pop()!;
  rots[step.idx] = step.prevRot;
  trace = traceCircuit(puzzle.cells, rots, puzzle.size);
  sound.playTick(puzzle.cells[step.idx]!.kind);
  renderer.setState(puzzle, rots, trace, step.idx, false, -1);
  updateHud();
}

function handleReset(): void {
  if (!puzzle) return;
  if (isSolvedLock) {
    // Allow practice replay after solving without altering official submitted score!
    isSolvedLock = false;
    elVictory.classList.add('hidden');
    moves = 0;
    startedAtMs = performance.now();
    finishedTimeMs = 0;
  }
  undoStack = [];
  rots = [...puzzle.initialRots];
  trace = traceCircuit(puzzle.cells, rots, puzzle.size);
  sound.playTick('armored');
  renderer.setState(puzzle, rots, trace, -2);
  updateHud();
}

async function onPuzzleSolved(): Promise<void> {
  if (!puzzle || !trace) return;

  // Submit verified score to Devvit server (Redis leaderboard + streak!)
  let serverResult: SubmitScoreResponse | null = null;
  try {
    const res = await fetch('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: puzzle.dayKey,
        moves,
        timeMs: Math.round(finishedTimeMs),
        rotations: rots,
        isArchive: isArchiveMode,
      }),
    });
    if (res.ok) {
      serverResult = (await res.json()) as SubmitScoreResponse;
      lastSubmission = serverResult;
      if (initData) {
        initData.userStats = serverResult.userStats;
        initData.community = serverResult.community;
        initData.leaderboard = serverResult.leaderboard;
        if (isArchiveMode) {
          const entry = initData.archiveDays.find((d) => d.dayKey === puzzle!.dayKey);
          if (entry) entry.solved = true;
        }
        renderMiniLeaderboard(initData.leaderboard, initData.username);
      }
    }
  } catch {
    // Offline fallback still shows crisp scorecard
  }

  const streak = serverResult?.userStats.streak ?? initData?.userStats.streak ?? 1;
  const percentile = !isArchiveMode ? serverResult?.percentile : undefined;
  lastScorecard = buildSpoilerFreeScorecard({
    puzzle,
    finalRots: rots,
    trace,
    moves,
    timeMs: finishedTimeMs,
    percentile,
    streak: isArchiveMode ? undefined : streak,
  });

  // Short celebratory pause so player enjoys emerald beam lock animation
  window.setTimeout(() => showVictoryModal(serverResult), 420);
}

function showVictoryModal(sub: SubmitScoreResponse | null): void {
  if (!puzzle) return;
  const rating = getRatingBadge(moves, puzzle.par);
  elVicBadge.textContent = `${rating.emoji} ${rating.label} ${rating.stars}`;
  elVicSub.textContent = isArchiveMode
    ? `ARCHIVE #${String(puzzle.dayNumber).padStart(3, '0')} · ${puzzle.tier} (Practice)`
    : sub?.alreadyCompleted
      ? `DAILY #${String(puzzle.dayNumber).padStart(3, '0')} · Practice Replay (Official score locked)`
      : `DAILY #${String(puzzle.dayNumber).padStart(3, '0')} · ${puzzle.tier}`;

  elVicMoves.textContent = `${moves}/${puzzle.par}`;
  elVicTime.textContent = formatDuration(finishedTimeMs);

  if (isArchiveMode) {
    elVicRank.textContent = 'ARC';
    elVicStreak.textContent = `🔥 ${initData?.userStats.streak ?? 0}`;
  } else if (sub && sub.rank > 0) {
    elVicRank.textContent =
      sub.totalSolvers <= 1
        ? '#1 FIRST'
        : sub.rank === 1
          ? `#1/${sub.totalSolvers}`
          : `#${sub.rank} (${sub.percentile}%)`;
    elVicStreak.textContent = `🔥 ${sub.userStats.streak}`;
  } else {
    elVicRank.textContent = 'LOCAL';
    elVicStreak.textContent = '🔥 1';
  }

  elVicGrid.textContent = lastScorecard.replace(/\*\*/g, '');

  const alreadyShared = Boolean(!isArchiveMode && initData?.userStats.todayResult?.sharedCommentId);
  btnPostComment.disabled = isArchiveMode || alreadyShared;
  btnPostComment.textContent = isArchiveMode
    ? 'Archive Mode (Copy to Share)'
    : alreadyShared
      ? '✓ Posted to Comments'
      : '💬 Post Scorecard to Comments';

  elVictory.classList.remove('hidden');
  updateHud();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

async function bootstrap(): Promise<void> {
  updateSoundIcon();
  renderer.start();

  // Fetch initial telemetry from Devvit server
  let fallbackDay = getUtcDayKey();
  try {
    const res = await fetch('/api/init');
    if (res.ok) {
      initData = (await res.json()) as InitResponse;
      fallbackDay = initData.dayKey;
    }
  } catch {
    // Fallback offline init
    const p = generateDailyPuzzle(fallbackDay);
    initData = {
      dayKey: fallbackDay,
      dayNumber: p.dayNumber,
      postId: '',
      subredditName: 'RelayZero',
      username: 'operator',
      isLocalDemo: true,
      userStats: {
        username: 'operator',
        streak: 0,
        bestStreak: 0,
        totalSolved: 0,
        parCount: 0,
        todayResult: null,
      },
      community: { totalSolvers: 0, parSolvers: 0, avgMoves: 0 },
      leaderboard: [],
      archiveDays: [],
    };
  }

  await loadBoard(fallbackDay, false, false);

  if (puzzle && initData) {
    elSplashKicker.textContent = `DAILY #${String(puzzle.dayNumber).padStart(3, '0')} · ${puzzle.dayKey} · ${puzzle.tier}`;
    elSplashPar.textContent = String(puzzle.par);
    elSplashCores.textContent = String(puzzle.receiverCount);
    elSplashSolved.textContent = String(initData.community.totalSolvers);
    renderMiniLeaderboard(initData.leaderboard, initData.username);

    if (initData.userStats.todayResult) {
      const tr = initData.userStats.todayResult;
      elSplashReturning.textContent = `✓ Solved today: ${tr.moves}/${puzzle.par} moves · ${formatDuration(tr.timeMs)} · Rank #${tr.rank}`;
      elSplashReturning.classList.remove('hidden');
      btnPlay.textContent = 'REPLAY TODAY (PRACTICE)';
    }
  }

  // Tick timer display at 10Hz while actively playing
  timerInterval = window.setInterval(() => {
    if (startedAtMs && !isSolvedLock) {
      const t = formatDuration(currentElapsedMs());
      elHudTimer.textContent = t;
      elRailTime.textContent = t;
    }
  }, 100);
}

// --- Event Wiring ---
window.addEventListener('resize', layoutCanvas);

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 && ev.pointerType === 'mouse') return;
  const idx = renderer.hitTest(ev.clientX, ev.clientY);
  if (idx >= 0) handleTileClick(idx);
});

canvas.addEventListener('pointermove', (ev) => {
  if (ev.pointerType !== 'mouse') return;
  const idx = renderer.hitTest(ev.clientX, ev.clientY);
  renderer.setHover(idx);
  const rotatable = puzzle && idx >= 0 && isRotatable(puzzle.cells[idx]!.kind);
  canvas.style.cursor = rotatable ? 'pointer' : 'default';
});

canvas.addEventListener('pointerleave', () => renderer.setHover(-1));

// Full keyboard accessibility (Arrows + Space/Enter + Z undo + R reset + M mute)
window.addEventListener('keydown', (ev) => {
  if (ev.key === 'm' || ev.key === 'M') {
    sound.toggleMute();
    updateSoundIcon();
    return;
  }
  if (!elSplash.classList.contains('hidden')) {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      btnPlay.click();
    }
    return;
  }
  if (!puzzle) return;
  if (ev.key === 'z' || ev.key === 'Z') {
    handleUndo();
    return;
  }
  if (ev.key === 'r' || ev.key === 'R') {
    handleReset();
    return;
  }
  const sz = puzzle.size;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) {
    ev.preventDefault();
    if (focusCellIdx < 0) focusCellIdx = 0;
    let r = Math.floor(focusCellIdx / sz);
    let c = focusCellIdx % sz;
    if (ev.key === 'ArrowUp') r = (r + sz - 1) % sz;
    if (ev.key === 'ArrowDown') r = (r + 1) % sz;
    if (ev.key === 'ArrowLeft') c = (c + sz - 1) % sz;
    if (ev.key === 'ArrowRight') c = (c + 1) % sz;
    focusCellIdx = r * sz + c;
    renderer.setFocus(focusCellIdx);
  } else if ((ev.key === 'Enter' || ev.key === ' ') && focusCellIdx >= 0) {
    ev.preventDefault();
    handleTileClick(focusCellIdx);
  }
});

btnPlay.addEventListener('click', () => {
  elSplash.classList.add('hidden');
  startedAtMs = performance.now();
  sound.playTick('mirror');
  updateHud();
});

btnSound.addEventListener('click', () => {
  sound.toggleMute();
  updateSoundIcon();
});

document.getElementById('btn-expand')!.addEventListener('click', (ev) => {
  toggleExpandedView(ev);
});

const openRanks = () => {
  renderFullLeaderboard();
  elRanks.classList.remove('hidden');
  elArchive.classList.add('hidden');
};

const openArchive = () => {
  renderArchiveList();
  elArchive.classList.remove('hidden');
  elRanks.classList.add('hidden');
};

document.getElementById('btn-ranks')!.addEventListener('click', openRanks);
document.getElementById('btn-splash-ranks')!.addEventListener('click', openRanks);
document.getElementById('btn-rail-all')!.addEventListener('click', openRanks);
document.getElementById('btn-vic-ranks')!.addEventListener('click', () => {
  elVictory.classList.add('hidden');
  openRanks();
});
document.getElementById('btn-ranks-close')!.addEventListener('click', () => elRanks.classList.add('hidden'));

document.getElementById('btn-archive')!.addEventListener('click', openArchive);
document.getElementById('btn-splash-archive')!.addEventListener('click', openArchive);
document.getElementById('btn-vic-archive')!.addEventListener('click', () => {
  elVictory.classList.add('hidden');
  openArchive();
});
document.getElementById('btn-archive-close')!.addEventListener('click', () => elArchive.classList.add('hidden'));
document.getElementById('btn-vic-close')!.addEventListener('click', () => elVictory.classList.add('hidden'));

btnUndo.addEventListener('click', handleUndo);
btnRailUndo.addEventListener('click', handleUndo);
btnReset.addEventListener('click', handleReset);
btnRailReset.addEventListener('click', handleReset);
btnTodayReturn.addEventListener('click', () => {
  if (initData) void loadBoard(initData.dayKey, false, true);
});

btnPostComment.addEventListener('click', async (ev) => {
  if (!puzzle || !lastScorecard || btnPostComment.disabled) return;
  btnPostComment.disabled = true;
  btnPostComment.textContent = 'Posting...';

  const allowed = await ensureUserCommentPermission(ev);
  if (!allowed) {
    btnPostComment.disabled = false;
    btnPostComment.textContent = '💬 Post Scorecard to Comments';
    notifyToast('Comment permission declined — tap Copy instead!');
    return;
  }

  try {
    const res = await fetch('/api/share-comment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayKey: puzzle.dayKey,
        scorecardText: lastScorecard,
      }),
    });
    const json = (await res.json()) as ShareCommentResponse;
    if (res.ok && json.ok) {
      btnPostComment.textContent = '✓ Posted to Comments';
      if (initData?.userStats.todayResult && json.commentId) {
        initData.userStats.todayResult.sharedCommentId = json.commentId;
      }
      notifyToast('Spoiler-free scorecard posted to comments!', 'success');
    } else {
      btnPostComment.disabled = false;
      btnPostComment.textContent = '💬 Post Scorecard to Comments';
      notifyToast(json.error || 'Could not post comment — use Copy instead');
    }
  } catch {
    btnPostComment.disabled = false;
    btnPostComment.textContent = '💬 Post Scorecard to Comments';
    notifyToast('Network error — use Copy instead');
  }
});

document.getElementById('btn-copy-card')!.addEventListener('click', async () => {
  if (!lastScorecard) return;
  const ok = await shareScorecardNative(lastScorecard);
  notifyToast(ok ? 'Scorecard copied to clipboard!' : 'Copy unavailable in this browser', ok ? 'success' : 'neutral');
});

window.addEventListener('beforeunload', () => {
  window.clearInterval(timerInterval);
  renderer.stop();
});

void bootstrap();
