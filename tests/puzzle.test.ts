import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  generateDailyPuzzle,
  getDayNumber,
  isRotatable,
  minClicksBetween,
  rotationMod,
  solveOptimalPar,
  traceCircuit,
} from '../src/shared/puzzle.ts';
import { buildSpoilerFreeScorecard } from '../src/shared/scorecard.ts';

describe('RELAY ZERO — Optical Ray-Tracing & Exact BFS Solver', () => {
  it('deterministically generates identical puzzles for the same dayKey', () => {
    const a = generateDailyPuzzle('2026-12-01');
    const b = generateDailyPuzzle('2026-12-01');
    assert.deepEqual(a, b);
    assert.equal(getDayNumber('2026-12-01'), 8);
  });

  it('verifies 365 consecutive daily puzzles (2026-12-01..2027-11-30) are ALL provably solvable with exact optimal Par', () => {
    const t0 = performance.now();
    let totalPar = 0;
    let minPar = Infinity;
    let maxPar = 0;
    let sundayMasters = 0;
    const tierCounts: Record<string, number> = {};

    for (let i = 0; i < 365; i++) {
      const dayKey = addDays('2026-12-01', i);
      const puzzle = generateDailyPuzzle(dayKey);
      tierCounts[puzzle.tier] = (tierCounts[puzzle.tier] ?? 0) + 1;
      if (puzzle.tier === 'MASTER') {
        sundayMasters++;
        assert.equal(puzzle.size, 6, `${dayKey} MASTER should be 6x6`);
      } else {
        assert.equal(puzzle.size, 5, `${dayKey} ${puzzle.tier} should be 5x5`);
      }

      // 1. Initial state MUST NOT already be solved
      const initTrace = traceCircuit(puzzle.cells, puzzle.initialRots, puzzle.size);
      assert.equal(initTrace.solved, false, `${dayKey} starts already solved`);

      // 2. Stored solutionRots MUST solve with 0 overloaded fuses and all receivers lit
      const solTrace = traceCircuit(puzzle.cells, puzzle.solutionRots, puzzle.size);
      assert.equal(solTrace.solved, true, `${dayKey} solutionRots did not solve`);
      assert.equal(solTrace.overloaded, false, `${dayKey} solutionRots overloaded fuse`);
      assert.equal(solTrace.litReceivers.length, puzzle.receiverCount, `${dayKey} missing lit receivers`);

      // 3. Re-running exact BFS confirms exact mathematical optimal Par
      const bfs = solveOptimalPar(puzzle.cells, puzzle.initialRots, puzzle.size);
      assert.equal(bfs.solvable, true, `${dayKey} BFS unsolvable`);
      assert.equal(bfs.par, puzzle.par, `${dayKey} BFS par mismatch`);
      assert.ok(bfs.par >= 3 && bfs.par <= 12, `${dayKey} par ${bfs.par} out of bounds`);

      // 4. Applying BFS clicks step-by-step from initialRots yields a valid solved board in exactly `par` clicks
      const simRots = [...puzzle.initialRots];
      for (const tileIdx of bfs.solutionClicks) {
        const cell = puzzle.cells[tileIdx]!;
        assert.ok(isRotatable(cell.kind), `${dayKey} clicked non-rotatable tile`);
        simRots[tileIdx] = (simRots[tileIdx]! + 1) % rotationMod(cell.kind);
      }
      assert.equal(bfs.solutionClicks.length, puzzle.par);
      const simTrace = traceCircuit(puzzle.cells, simRots, puzzle.size);
      assert.equal(simTrace.solved, true, `${dayKey} simulated BFS clicks did not solve`);

      // 5. minClicksBetween never exceeds puzzle.par for an optimal solution
      const minC = minClicksBetween(puzzle.cells, puzzle.initialRots, bfs.solutionRots);
      assert.equal(minC, puzzle.par, `${dayKey} minClicksBetween mismatch`);

      totalPar += puzzle.par;
      if (puzzle.par < minPar) minPar = puzzle.par;
      if (puzzle.par > maxPar) maxPar = puzzle.par;
    }

    const elapsedMs = Math.round(performance.now() - t0);
    console.log(
      `[365-DAY VERIFICATION PASS] 365/365 solvable | avgPar=${(totalPar / 365).toFixed(2)} | range=[${minPar}..${maxPar}] | sundays=${sundayMasters} | tiers=${JSON.stringify(tierCounts)} | totalTime=${elapsedMs}ms`,
    );
    assert.ok(sundayMasters >= 52);
  });

  it('produces spoiler-free Reddit scorecard without leaking mirror/prism orientations', () => {
    const puzzle = generateDailyPuzzle('2026-12-01');
    const trace = traceCircuit(puzzle.cells, puzzle.solutionRots, puzzle.size);
    const card = buildSpoilerFreeScorecard({
      puzzle,
      finalRots: puzzle.solutionRots,
      trace,
      moves: puzzle.par,
      timeMs: 18400,
      percentile: 92,
      streak: 5,
    });
    assert.ok(card.includes('RELAY ZERO #008'));
    assert.ok(card.includes('PAR PERFECT'));
    assert.ok(card.includes('18.4s'));
    assert.ok(card.includes('Top 8%'));
    assert.ok(card.includes('5-day streak'));
    assert.ok(!card.includes('\\'), 'Scorecard must never leak mirror slash orientations');
  });
});
