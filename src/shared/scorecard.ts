import type { DailyPuzzle, TraceResult } from './types.ts';

export function formatDuration(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalTenths = Math.floor(clamped / 100);
  const secs = Math.floor(totalTenths / 10);
  const tenths = totalTenths % 10;
  if (secs < 60) {
    return `${secs}.${tenths}s`;
  }
  const mins = Math.floor(secs / 60);
  const remSecs = String(secs % 60).padStart(2, '0');
  return `${mins}m ${remSecs}s`;
}

export function getRatingBadge(moves: number, par: number): { stars: string; label: string; emoji: string } {
  if (moves <= par) {
    return { stars: '★★★', label: 'PAR PERFECT', emoji: '⚡' };
  }
  if (moves <= par + 2) {
    return { stars: '★★☆', label: 'CLEAN ROUTE', emoji: '✦' };
  }
  return { stars: '★☆☆', label: 'SIGNAL LOCKED', emoji: '◈' };
}

/**
 * Generates a 100% spoiler-free Unicode scorecard formatted cleanly for Reddit comments.
 * Shows emitter, locked receivers, dodged fuses, walls, active splitters, and which
 * relay slots were tuned vs untouched — NEVER reveals mirror/prism orientations!
 */
export function buildSpoilerFreeScorecard(params: {
  puzzle: Pick<DailyPuzzle, 'dayKey' | 'dayNumber' | 'tier' | 'size' | 'par' | 'cells' | 'initialRots'>;
  finalRots: readonly number[];
  trace: TraceResult;
  moves: number;
  timeMs: number;
  percentile?: number;
  streak?: number;
}): string {
  const { puzzle, finalRots, trace, moves, timeMs, percentile, streak } = params;
  const rating = getRatingBadge(moves, puzzle.par);
  const dayTag = `#${String(puzzle.dayNumber).padStart(3, '0')}`;
  const activeSplitterSet = new Set(trace.activeSplitters);

  const rows: string[] = [];
  for (let r = 0; r < puzzle.size; r++) {
    let line = '';
    for (let c = 0; c < puzzle.size; c++) {
      const idx = r * puzzle.size + c;
      const cell = puzzle.cells[idx]!;
      switch (cell.kind) {
        case 'emitter':
          line += '🟧';
          break;
        case 'receiver':
          line += '🟢';
          break;
        case 'fuse':
          line += '🔴';
          break;
        case 'wall':
          line += '🔲';
          break;
        case 'splitter':
          line += activeSplitterSet.has(idx) ? '🟦' : '⬜';
          break;
        case 'mirror':
        case 'armored':
          line += finalRots[idx] !== puzzle.initialRots[idx] ? '🟨' : '⬜';
          break;
        default:
          line += '⬛';
          break;
      }
    }
    rows.push(line);
  }

  const statBits = [
    `${rating.emoji} ${rating.label}`,
    `${moves}/${puzzle.par} moves`,
    formatDuration(timeMs),
  ];
  if (typeof percentile === 'number' && percentile > 0) {
    statBits.push(`Top ${Math.max(1, 100 - percentile)}%`);
  }

  const header = `**RELAY ZERO ${dayTag}** · ${puzzle.dayKey} (${puzzle.tier})`;
  const summary = statBits.join(' · ');
  const streakLine = typeof streak === 'number' && streak > 0 ? `🔥 ${streak}-day streak` : '';

  return [header, summary, ...(streakLine ? [streakLine] : []), '', ...rows].join('\n');
}
