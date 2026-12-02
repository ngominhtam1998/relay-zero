import type { BeamSegment, Cell, CellKind, DailyPuzzle, DifficultyTier, Dir, TraceResult } from './types.ts';

export const EPOCH_DAY_KEY = '2026-11-24'; // #001 -> so 2026-12-01 is #008 with 7 archive days live!

export const DR: readonly [number, number, number, number] = [-1, 0, 1, 0];
export const DC: readonly [number, number, number, number] = [0, 1, 0, -1];

// Mirror '/' (rot=0): N<->E, S<->W. Mirror '\' (rot=1): N<->W, E<->S.
const MIRROR_REFLECT: readonly [readonly [Dir, Dir, Dir, Dir], readonly [Dir, Dir, Dir, Dir]] = [
  [1, 0, 3, 2],
  [3, 2, 1, 0],
];

// Armored corner mirror: open shiny sides rotate 90° CW per rot (0=NE, 1=SE, 2=SW, 3=NW).
// Value -1 means beam hit the matte steel back and is absorbed.
const ARMORED_REFLECT: readonly (readonly [number, number, number, number])[] = [
  [-1, -1, 1, 0], // rot 0 (NE open): S->E, W->N
  [1, -1, -1, 2], // rot 1 (SE open): N->E, W->S
  [3, 2, -1, -1], // rot 2 (SW open): N->W, E->S
  [-1, 0, 3, -1], // rot 3 (NW open): E->N, S->W
];

export function isRotatable(kind: CellKind): boolean {
  return kind === 'mirror' || kind === 'splitter' || kind === 'armored';
}

export function rotationMod(kind: CellKind): number {
  if (kind === 'armored') return 4;
  if (kind === 'mirror' || kind === 'splitter') return 2;
  return 1;
}

export function getUtcDayKey(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidDayKey(dayKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return false;
  const parsed = Date.parse(`${dayKey}T00:00:00Z`);
  if (Number.isNaN(parsed)) return false;
  return getUtcDayKey(new Date(parsed)) === dayKey;
}

export function addDays(dayKey: string, deltaDays: number): string {
  const ms = Date.parse(`${dayKey}T00:00:00Z`) + deltaDays * 86_400_000;
  return getUtcDayKey(new Date(ms));
}

export function getDayNumber(dayKey: string): number {
  const epochMs = Date.parse(`${EPOCH_DAY_KEY}T00:00:00Z`);
  const targetMs = Date.parse(`${dayKey}T00:00:00Z`);
  return Math.floor((targetMs - epochMs) / 86_400_000) + 1;
}

/** Deterministic FNV-1a 32-bit hash -> Mulberry32 PRNG */
function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seedStr: string): () => number {
  let a = hashSeed(seedStr) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function traceCircuit(cells: readonly Cell[], rots: readonly number[], size: number): TraceResult {
  const totalCells = size * size;
  let emitterIdx = -1;
  let totalReceivers = 0;
  for (let i = 0; i < totalCells; i++) {
    const k = cells[i]!.kind;
    if (k === 'emitter') emitterIdx = i;
    else if (k === 'receiver') totalReceivers++;
  }

  const segments: BeamSegment[] = [];
  const litSet = new Set<number>();
  const hitFuseSet = new Set<number>();
  const activeSplitterSet = new Set<number>();

  if (emitterIdx < 0) {
    return {
      segments,
      litReceivers: [],
      hitFuses: [],
      activeSplitters: [],
      totalReceivers,
      solved: false,
      overloaded: false,
    };
  }

  const visited = new Uint8Array(totalCells * 4);
  const stackIdx: number[] = [];
  const stackDir: Dir[] = [];

  const emitterDir = (rots[emitterIdx]! & 3) as Dir;
  const startKey = emitterIdx * 4 + emitterDir;
  visited[startKey] = 1;
  stackIdx.push(emitterIdx);
  stackDir.push(emitterDir);

  while (stackIdx.length > 0) {
    const idx = stackIdx.pop()!;
    const dir = stackDir.pop()!;
    const r = Math.floor(idx / size);
    const c = idx % size;
    const nr = r + DR[dir];
    const nc = c + DC[dir];

    if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
      segments.push({
        fromRow: r,
        fromCol: c,
        toRow: nr,
        toCol: nc,
        dir,
        exitsBoard: true,
        impact: 'edge',
      });
      continue;
    }

    const nextIdx = nr * size + nc;
    const nextCell = cells[nextIdx]!;
    const nextRot = rots[nextIdx]!;

    let impact: BeamSegment['impact'] = 'none';
    const nextDirs: Dir[] = [];

    switch (nextCell.kind) {
      case 'empty':
        nextDirs.push(dir);
        break;
      case 'receiver':
        litSet.add(nextIdx);
        nextDirs.push(dir);
        break;
      case 'wall':
      case 'emitter':
        impact = 'wall';
        break;
      case 'fuse':
        hitFuseSet.add(nextIdx);
        impact = 'fuse';
        break;
      case 'mirror': {
        const outDir = MIRROR_REFLECT[nextRot & 1]![dir];
        nextDirs.push(outDir);
        break;
      }
      case 'splitter': {
        activeSplitterSet.add(nextIdx);
        nextDirs.push(dir);
        const refl = MIRROR_REFLECT[nextRot & 1]![dir];
        nextDirs.push(refl);
        break;
      }
      case 'armored': {
        const outDir = ARMORED_REFLECT[nextRot & 3]![dir];
        if (outDir >= 0) {
          nextDirs.push(outDir as Dir);
        } else {
          impact = 'armor';
        }
        break;
      }
    }

    segments.push({
      fromRow: r,
      fromCol: c,
      toRow: nr,
      toCol: nc,
      dir,
      exitsBoard: false,
      impact,
    });

    for (let i = 0; i < nextDirs.length; i++) {
      const nd = nextDirs[i]!;
      const key = nextIdx * 4 + nd;
      if (!visited[key]) {
        visited[key] = 1;
        stackIdx.push(nextIdx);
        stackDir.push(nd);
      }
    }
  }

  const litReceivers = [...litSet];
  const hitFuses = [...hitFuseSet];
  const activeSplitters = [...activeSplitterSet];
  const overloaded = hitFuses.length > 0;
  const solved = totalReceivers > 0 && litReceivers.length === totalReceivers && !overloaded;

  return {
    segments,
    litReceivers,
    hitFuses,
    activeSplitters,
    totalReceivers,
    solved,
    overloaded,
  };
}

export interface BfsSolution {
  solvable: boolean;
  par: number;
  distinctTilesClicked: number;
  solutionRots: number[];
  solutionClicks: number[];
}

// Numeric kind codes for ultra-fast zero-alloc BFS evaluation
const K_EMPTY = 0;
const K_WALL = 1;
const K_EMITTER = 2;
const K_RECEIVER = 3;
const K_FUSE = 4;
const K_MIRROR = 5;
const K_SPLITTER = 6;
const K_ARMORED = 7;

function kindCode(kind: CellKind): number {
  switch (kind) {
    case 'empty': return K_EMPTY;
    case 'wall': return K_WALL;
    case 'emitter': return K_EMITTER;
    case 'receiver': return K_RECEIVER;
    case 'fuse': return K_FUSE;
    case 'mirror': return K_MIRROR;
    case 'splitter': return K_SPLITTER;
    case 'armored': return K_ARMORED;
  }
}

/**
 * Exact Breadth-First Search solver computing the true mathematical minimum number
 * of clockwise clicks (`par`) from `initialRots` to any solved board configuration.
 */
export function solveOptimalPar(cells: readonly Cell[], initialRots: readonly number[], size: number): BfsSolution {
  const n = size * size;
  const kinds = new Uint8Array(n);
  const rots = new Uint8Array(n);
  const interactiveIdx: number[] = [];
  const radices: number[] = [];

  let emitterIdx = -1;
  let totalReceivers = 0;
  for (let i = 0; i < n; i++) {
    const c = cells[i]!;
    kinds[i] = kindCode(c.kind);
    rots[i] = initialRots[i]!;
    if (c.kind === 'emitter') emitterIdx = i;
    else if (c.kind === 'receiver') totalReceivers++;
    else if (isRotatable(c.kind)) {
      interactiveIdx.push(i);
      radices.push(rotationMod(c.kind));
    }
  }

  if (emitterIdx < 0 || totalReceivers === 0) {
    return { solvable: false, par: -1, distinctTilesClicked: 0, solutionRots: [...initialRots], solutionClicks: [] };
  }

  const kCount = interactiveIdx.length;
  const strides = new Int32Array(kCount);
  let totalStates = 1;
  for (let k = 0; k < kCount; k++) {
    strides[k] = totalStates;
    totalStates *= radices[k]!;
  }

  if (totalStates > 32768) {
    throw new Error(`State space ${totalStates} exceeds exact BFS safety bound`);
  }

  let startState = 0;
  for (let k = 0; k < kCount; k++) {
    startState += rots[interactiveIdx[k]!]! * strides[k]!;
  }

  const emitterDir = rots[emitterIdx]! & 3;
  const visitedRay = new Uint8Array(n * 4);
  const litMark = new Uint8Array(n);
  const stackIdx = new Int32Array(n * 4);
  const stackDir = new Int32Array(n * 4);

  const isSolvedState = (state: number): boolean => {
    let rem = state;
    for (let k = 0; k < kCount; k++) {
      const r = radices[k]!;
      rots[interactiveIdx[k]!] = rem % r;
      rem = (rem / r) | 0;
    }

    visitedRay.fill(0);
    litMark.fill(0);
    let litCount = 0;
    let sp = 0;
    visitedRay[emitterIdx * 4 + emitterDir] = 1;
    stackIdx[sp] = emitterIdx;
    stackDir[sp] = emitterDir;
    sp++;

    while (sp > 0) {
      sp--;
      const idx = stackIdx[sp]!;
      const dir = stackDir[sp]!;
      const r = (idx / size) | 0;
      const c = idx - r * size;
      const nr = r + DR[dir]!;
      const nc = c + DC[dir]!;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;

      const nextIdx = nr * size + nc;
      const nk = kinds[nextIdx]!;
      if (nk === K_WALL || nk === K_EMITTER) continue;
      if (nk === K_FUSE) return false; // Immediate overload fail-fast

      if (nk === K_EMPTY) {
        const key = nextIdx * 4 + dir;
        if (!visitedRay[key]) {
          visitedRay[key] = 1;
          stackIdx[sp] = nextIdx;
          stackDir[sp] = dir;
          sp++;
        }
      } else if (nk === K_RECEIVER) {
        if (!litMark[nextIdx]) {
          litMark[nextIdx] = 1;
          litCount++;
        }
        const key = nextIdx * 4 + dir;
        if (!visitedRay[key]) {
          visitedRay[key] = 1;
          stackIdx[sp] = nextIdx;
          stackDir[sp] = dir;
          sp++;
        }
      } else if (nk === K_MIRROR) {
        const nd = MIRROR_REFLECT[rots[nextIdx]! & 1]![dir as Dir];
        const key = nextIdx * 4 + nd;
        if (!visitedRay[key]) {
          visitedRay[key] = 1;
          stackIdx[sp] = nextIdx;
          stackDir[sp] = nd;
          sp++;
        }
      } else if (nk === K_SPLITTER) {
        const key1 = nextIdx * 4 + dir;
        if (!visitedRay[key1]) {
          visitedRay[key1] = 1;
          stackIdx[sp] = nextIdx;
          stackDir[sp] = dir;
          sp++;
        }
        const nd = MIRROR_REFLECT[rots[nextIdx]! & 1]![dir as Dir];
        const key2 = nextIdx * 4 + nd;
        if (!visitedRay[key2]) {
          visitedRay[key2] = 1;
          stackIdx[sp] = nextIdx;
          stackDir[sp] = nd;
          sp++;
        }
      } else if (nk === K_ARMORED) {
        const nd = ARMORED_REFLECT[rots[nextIdx]! & 3]![dir as Dir];
        if (nd >= 0) {
          const key = nextIdx * 4 + nd;
          if (!visitedRay[key]) {
            visitedRay[key] = 1;
            stackIdx[sp] = nextIdx;
            stackDir[sp] = nd;
            sp++;
          }
        }
      }
    }

    return litCount === totalReceivers;
  };

  if (isSolvedState(startState)) {
    return {
      solvable: true,
      par: 0,
      distinctTilesClicked: 0,
      solutionRots: [...initialRots],
      solutionClicks: [],
    };
  }

  const dist = new Int16Array(totalStates).fill(-1);
  const parent = new Int32Array(totalStates).fill(-1);
  const moveTile = new Int16Array(totalStates).fill(-1);
  const queue = new Int32Array(totalStates);

  let qHead = 0;
  let qTail = 0;
  dist[startState] = 0;
  queue[qTail++] = startState;

  let solvedState = -1;

  while (qHead < qTail) {
    const state = queue[qHead++]!;
    const d = dist[state]!;

    // Expand one CW click on each interactive tile
    for (let k = 0; k < kCount; k++) {
      const radix = radices[k]!;
      const stride = strides[k]!;
      const curDigit = ((state / stride) | 0) % radix;
      const nextDigit = curDigit + 1 === radix ? 0 : curDigit + 1;
      const nextState = state + (nextDigit - curDigit) * stride;
      if (dist[nextState] !== -1) continue;

      dist[nextState] = d + 1;
      parent[nextState] = state;
      moveTile[nextState] = interactiveIdx[k]!;

      if (isSolvedState(nextState)) {
        solvedState = nextState;
        break;
      }
      queue[qTail++] = nextState;
    }

    if (solvedState !== -1) break;
  }

  if (solvedState === -1) {
    return { solvable: false, par: -1, distinctTilesClicked: 0, solutionRots: [...initialRots], solutionClicks: [] };
  }

  const solutionClicks: number[] = [];
  let cur = solvedState;
  while (cur !== startState && cur !== -1) {
    solutionClicks.push(moveTile[cur]!);
    cur = parent[cur]!;
  }
  solutionClicks.reverse();

  const solRots = [...initialRots];
  let rem = solvedState;
  for (let k = 0; k < kCount; k++) {
    const r = radices[k]!;
    solRots[interactiveIdx[k]!] = rem % r;
    rem = (rem / r) | 0;
  }

  return {
    solvable: true,
    par: dist[solvedState]!,
    distinctTilesClicked: new Set(solutionClicks).size,
    solutionRots: solRots,
    solutionClicks,
  };
}

/** Minimum clockwise clicks needed to transform `fromRots` into `toRots` */
export function minClicksBetween(cells: readonly Cell[], fromRots: readonly number[], toRots: readonly number[]): number {
  let clicks = 0;
  for (let i = 0; i < cells.length; i++) {
    const mod = rotationMod(cells[i]!.kind);
    if (mod <= 1) continue;
    const diff = ((toRots[i]! - fromRots[i]!) % mod + mod) % mod;
    clicks += diff;
  }
  return clicks;
}

interface TierSpec {
  tier: DifficultyTier;
  size: number;
  receivers: number;
  fuses: number;
  walls: number;
  splitters: number;
  armored: number;
  mirrors: number;
  minPar: number;
  maxPar: number;
}

function getTierSpec(dayKey: string): TierSpec {
  const dow = new Date(`${dayKey}T00:00:00Z`).getUTCDay(); // 0=Sun, 1=Mon...
  if (dow === 0) {
    return {
      tier: 'MASTER',
      size: 6,
      receivers: 4,
      fuses: 2,
      walls: 4,
      splitters: 2,
      armored: 2,
      mirrors: 5, // 2^7 * 4^2 = 2048 states
      minPar: 6,
      maxPar: 10,
    };
  }
  if (dow === 5 || dow === 6) {
    return {
      tier: 'OVERLOAD',
      size: 5,
      receivers: 3,
      fuses: 2,
      walls: 2,
      splitters: 2,
      armored: 2,
      mirrors: 4, // 2^6 * 4^2 = 1024 states
      minPar: 5,
      maxPar: 9,
    };
  }
  if (dow === 3 || dow === 4) {
    return {
      tier: 'BIFURCATION',
      size: 5,
      receivers: 3,
      fuses: 1,
      walls: 2,
      splitters: 2,
      armored: 1,
      mirrors: 5, // 2^7 * 4 = 512 states
      minPar: 5,
      maxPar: 8,
    };
  }
  return {
    tier: 'CALIBRATION',
    size: 5,
    receivers: 2,
    fuses: 1,
    walls: 2,
    splitters: 1,
    armored: 1,
    mirrors: 5, // 2^6 * 4 = 256 states
    minPar: 4,
    maxPar: 7,
  };
}

function findArmoredRot(inDir: Dir, outDir: Dir): number {
  for (let rot = 0; rot < 4; rot++) {
    if (ARMORED_REFLECT[rot]![inDir] === outDir) return rot;
  }
  return -1;
}

function findMirrorRot(inDir: Dir, outDir: Dir): number {
  if (MIRROR_REFLECT[0]![inDir] === outDir) return 0;
  if (MIRROR_REFLECT[1]![inDir] === outDir) return 1;
  return -1;
}

function buildConstructiveCandidate(spec: TierSpec, rng: () => number): { cells: Cell[]; solvedRots: number[] } | null {
  const { size } = spec;
  const total = size * size;
  const cells: Cell[] = [];
  const rots = new Array<number>(total).fill(0);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      cells.push({ row: r, col: c, kind: 'empty', rot: 0 });
    }
  }

  // Pick emitter on perimeter pointing inward with at least 3 cells of runway
  const emitterChoices: Array<{ r: number; c: number; dir: Dir }> = [];
  for (let i = 0; i < size; i++) {
    emitterChoices.push({ r: 0, c: i, dir: 2 }); // Top firing S
    emitterChoices.push({ r: size - 1, c: i, dir: 0 }); // Bottom firing N
    emitterChoices.push({ r: i, c: 0, dir: 1 }); // Left firing E
    emitterChoices.push({ r: i, c: size - 1, dir: 3 }); // Right firing W
  }
  const em = emitterChoices[randInt(rng, 0, emitterChoices.length - 1)]!;
  const emIdx = em.r * size + em.c;
  cells[emIdx]!.kind = 'emitter';
  cells[emIdx]!.rot = em.dir;
  rots[emIdx] = em.dir;

  // Build branching optical tree along active rays
  let remSplitters = spec.splitters;
  let remArmored = spec.armored;
  let remMirrors = spec.mirrors;

  const occupied = new Set<number>([emIdx]);
  const rays: Array<{ r: number; c: number; dir: Dir; depth: number }> = [
    { r: em.r, c: em.c, dir: em.dir, depth: 0 },
  ];

  let safety = 0;
  while (rays.length > 0 && safety++ < 40 && remSplitters + remArmored + remMirrors > 0) {
    // Take front ray to broaden tree
    const ray = rays.shift()!;
    if (ray.depth > 6) continue;

    // Gather empty cells along ray
    const candidates: Array<{ r: number; c: number; dist: number }> = [];
    let cr = ray.r + DR[ray.dir];
    let cc = ray.c + DC[ray.dir];
    let dist = 1;
    while (cr >= 0 && cr < size && cc >= 0 && cc < size) {
      const idx = cr * size + cc;
      if (occupied.has(idx)) break;
      candidates.push({ r: cr, c: cc, dist });
      cr += DR[ray.dir];
      cc += DC[ray.dir];
      dist++;
    }
    if (candidates.length === 0) continue;

    shuffle(candidates, rng);
    let placed = false;

    for (const spot of candidates) {
      const idx = spot.r * size + spot.c;
      const perpDirs: Dir[] =
        ray.dir === 0 || ray.dir === 2 ? [1, 3] : [0, 2];
      shuffle(perpDirs, rng);

      // Prefer placing splitters early so beam branches meaningfully
      const tryKinds: CellKind[] = [];
      if (remSplitters > 0 && (ray.depth >= 1 || rng() < 0.45)) tryKinds.push('splitter');
      if (remArmored > 0 && rng() < 0.5) tryKinds.push('armored');
      if (remMirrors > 0) tryKinds.push('mirror');
      if (remArmored > 0 && !tryKinds.includes('armored')) tryKinds.push('armored');
      if (remSplitters > 0 && !tryKinds.includes('splitter')) tryKinds.push('splitter');

      for (const kind of tryKinds) {
        for (const outDir of perpDirs) {
          const nextR = spot.r + DR[outDir];
          const nextC = spot.c + DC[outDir];
          if (nextR < 0 || nextR >= size || nextC < 0 || nextC >= size) continue;

          if (kind === 'splitter') {
            const straightR = spot.r + DR[ray.dir];
            const straightC = spot.c + DC[ray.dir];
            if (straightR < 0 || straightR >= size || straightC < 0 || straightC >= size) continue;
            const mRot = findMirrorRot(ray.dir, outDir);
            if (mRot < 0) continue;
            cells[idx]!.kind = 'splitter';
            cells[idx]!.rot = mRot;
            rots[idx] = mRot;
            occupied.add(idx);
            remSplitters--;
            rays.push({ r: spot.r, c: spot.c, dir: ray.dir, depth: ray.depth + 1 });
            rays.push({ r: spot.r, c: spot.c, dir: outDir, depth: ray.depth + 1 });
            placed = true;
            break;
          } else if (kind === 'armored') {
            const aRot = findArmoredRot(ray.dir, outDir);
            if (aRot < 0) continue;
            cells[idx]!.kind = 'armored';
            cells[idx]!.rot = aRot;
            rots[idx] = aRot;
            occupied.add(idx);
            remArmored--;
            rays.push({ r: spot.r, c: spot.c, dir: outDir, depth: ray.depth + 1 });
            placed = true;
            break;
          } else if (kind === 'mirror') {
            const mRot = findMirrorRot(ray.dir, outDir);
            if (mRot < 0) continue;
            cells[idx]!.kind = 'mirror';
            cells[idx]!.rot = mRot;
            rots[idx] = mRot;
            occupied.add(idx);
            remMirrors--;
            rays.push({ r: spot.r, c: spot.c, dir: outDir, depth: ray.depth + 1 });
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
      if (placed) break;
    }
  }

  // Trace current solved beam to find illuminated empty cells for receivers
  const baseTrace = traceCircuit(cells, rots, size);
  const beamEmptyOrder: number[] = [];
  const beamAll = new Set<number>([emIdx]);
  for (const seg of baseTrace.segments) {
    if (!seg.exitsBoard) {
      const idx = seg.toRow * size + seg.toCol;
      beamAll.add(idx);
      if (cells[idx]!.kind === 'empty' && !beamEmptyOrder.includes(idx)) {
        beamEmptyOrder.push(idx);
      }
    }
  }

  if (beamEmptyOrder.length < spec.receivers) return null;

  // Prefer receivers further along the beam tree (skip immediate cell in front of emitter if plenty exist)
  const emitterFrontR = em.r + DR[em.dir];
  const emitterFrontC = em.c + DC[em.dir];
  const emitterFrontIdx =
    emitterFrontR >= 0 && emitterFrontR < size && emitterFrontC >= 0 && emitterFrontC < size
      ? emitterFrontR * size + emitterFrontC
      : -1;

  let receiverPool = beamEmptyOrder.filter((idx) => idx !== emitterFrontIdx);
  if (receiverPool.length < spec.receivers) receiverPool = [...beamEmptyOrder];

  // Pick receivers from the latter portions of rays & spaced apart when possible
  const reversedPool = [...receiverPool].reverse();
  const chosenReceivers: number[] = [];
  for (const idx of reversedPool) {
    if (chosenReceivers.length >= spec.receivers) break;
    const r = Math.floor(idx / size);
    const c = idx % size;
    const tooClose = chosenReceivers.some((other) => {
      const or = Math.floor(other / size);
      const oc = other % size;
      return Math.abs(r - or) + Math.abs(c - oc) <= 1;
    });
    if (!tooClose || reversedPool.length - chosenReceivers.length <= spec.receivers) {
      chosenReceivers.push(idx);
    }
  }
  for (const idx of reversedPool) {
    if (chosenReceivers.length >= spec.receivers) break;
    if (!chosenReceivers.includes(idx)) chosenReceivers.push(idx);
  }
  if (chosenReceivers.length < spec.receivers) return null;

  for (const idx of chosenReceivers) {
    cells[idx]!.kind = 'receiver';
    occupied.add(idx);
  }

  // Place remaining unplaced mirrors/armored as off-beam tactical decoys (capped so state space stays tiny)
  const offBeamEmpty: number[] = [];
  for (let i = 0; i < total; i++) {
    if (cells[i]!.kind === 'empty' && !beamAll.has(i)) offBeamEmpty.push(i);
  }
  shuffle(offBeamEmpty, rng);

  // Prioritize placing Fuses on off-beam cells that WOULD get hit if an interactive tile flips!
  const interactiveIndices = cells
    .map((cell, i) => (isRotatable(cell.kind) ? i : -1))
    .filter((i) => i >= 0);

  const threatCounts = new Map<number, number>();
  for (const ti of interactiveIndices) {
    const mod = rotationMod(cells[ti]!.kind);
    for (let step = 1; step < mod; step++) {
      const testRots = [...rots];
      testRots[ti] = (rots[ti]! + step) % mod;
      const t = traceCircuit(cells, testRots, size);
      for (const seg of t.segments) {
        if (!seg.exitsBoard) {
          const hitIdx = seg.toRow * size + seg.toCol;
          if (cells[hitIdx]!.kind === 'empty' && !beamAll.has(hitIdx)) {
            threatCounts.set(hitIdx, (threatCounts.get(hitIdx) ?? 0) + 1);
          }
        }
      }
    }
  }

  const fusePool = [...offBeamEmpty].sort((a, b) => (threatCounts.get(b) ?? 0) - (threatCounts.get(a) ?? 0));
  let placedFuses = 0;
  for (const idx of fusePool) {
    if (placedFuses >= spec.fuses) break;
    cells[idx]!.kind = 'fuse';
    occupied.add(idx);
    placedFuses++;
  }

  // Place walls on remaining off-beam empty cells
  const remainingOffBeam = offBeamEmpty.filter((i) => cells[i]!.kind === 'empty');
  shuffle(remainingOffBeam, rng);

  let placedWalls = 0;
  for (const idx of remainingOffBeam) {
    if (placedWalls >= spec.walls) break;
    cells[idx]!.kind = 'wall';
    occupied.add(idx);
    placedWalls++;
  }

  // Add up to 1 decoy mirror on remaining off-beam cell if interactive count < 6
  const stillEmpty = remainingOffBeam.filter((i) => cells[i]!.kind === 'empty');
  let curInteractive = cells.filter((c) => isRotatable(c.kind)).length;
  while (curInteractive < 6 && stillEmpty.length > 0 && remMirrors > 0) {
    const idx = stillEmpty.pop()!;
    const rot = randInt(rng, 0, 1);
    cells[idx]!.kind = 'mirror';
    cells[idx]!.rot = rot;
    rots[idx] = rot;
    curInteractive++;
    remMirrors--;
  }

  // Final check on constructed solved board
  const verifySolved = traceCircuit(cells, rots, size);
  if (!verifySolved.solved) return null;

  return { cells, solvedRots: rots };
}

const puzzleCache = new Map<string, DailyPuzzle>();

export function generateDailyPuzzle(dayKey: string): DailyPuzzle {
  const cached = puzzleCache.get(dayKey);
  if (cached) return cached;

  if (!isValidDayKey(dayKey)) {
    throw new Error(`Invalid dayKey: ${dayKey}`);
  }

  const spec = getTierSpec(dayKey);
  const dayNumber = getDayNumber(dayKey);
  const rng = createRng(`relay-zero:v1:${dayKey}`);

  let bestPuzzle: DailyPuzzle | null = null;
  let bestScore = -Infinity;

  // Pass 1: high-craft strict search (up to 160 attempts, early stop once we have 10 solid candidates)
  let validFound = 0;
  for (let attempt = 0; attempt < 220; attempt++) {
    const relaxed = attempt >= 130;
    const candidate = buildConstructiveCandidate(spec, rng);
    if (!candidate) continue;

    const { cells, solvedRots } = candidate;
    const interactiveIndices = cells
      .map((c, i) => (isRotatable(c.kind) ? i : -1))
      .filter((i) => i >= 0);

    // Ensure state space stays snappy for exact BFS
    let stateSpace = 1;
    for (const idx of interactiveIndices) stateSpace *= rotationMod(cells[idx]!.kind);
    if (stateSpace > 8192 || interactiveIndices.length < 4) continue;

    // Scramble orientations deterministically to create an engaging starting board
    for (let scrambleTry = 0; scrambleTry < 4; scrambleTry++) {
      const initialRots = [...solvedRots];
      const toScramble = shuffle([...interactiveIndices], rng);
      const numModify = Math.min(
        toScramble.length,
        randInt(rng, Math.max(3, spec.minPar - 1), Math.min(toScramble.length, spec.maxPar)),
      );

      for (let m = 0; m < numModify; m++) {
        const idx = toScramble[m]!;
        const mod = rotationMod(cells[idx]!.kind);
        const shift = mod === 2 ? 1 : randInt(rng, 1, 3);
        initialRots[idx] = (solvedRots[idx]! + shift) % mod;
      }

      const initTrace = traceCircuit(cells, initialRots, spec.size);
      if (initTrace.solved) continue;
      if (!relaxed && initTrace.segments.length < 3) continue;

      const bfs = solveOptimalPar(cells, initialRots, spec.size);
      if (!bfs.solvable) continue;

      const minP = relaxed ? Math.max(3, spec.minPar - 1) : spec.minPar;
      const maxP = relaxed ? spec.maxPar + 2 : spec.maxPar;
      if (bfs.par < minP || bfs.par > maxP) continue;
      if (!relaxed && bfs.distinctTilesClicked < Math.min(3, minP)) continue;

      const solTrace = traceCircuit(cells, bfs.solutionRots, spec.size);
      const activeSplitters = solTrace.activeSplitters.length;
      const fuseCount = cells.filter((c) => c.kind === 'fuse').length;
      const armoredCount = cells.filter((c) => c.kind === 'armored').length;

      // Require active splitter usage when spec calls for splitters (unless relaxed)
      if (!relaxed && spec.splitters > 0 && activeSplitters === 0) continue;

      // Measure how many single wrong clicks from solution trigger a fuse (tactical tension!)
      let fuseThreats = 0;
      for (const idx of interactiveIndices) {
        const mod = rotationMod(cells[idx]!.kind);
        const test = [...bfs.solutionRots];
        test[idx] = (test[idx]! + 1) % mod;
        if (traceCircuit(cells, test, spec.size).overloaded) fuseThreats++;
      }

      const score =
        activeSplitters * 35 +
        armoredCount * 12 +
        Math.min(fuseThreats, 3) * 18 +
        solTrace.segments.length * 3 +
        bfs.distinctTilesClicked * 10 +
        (initTrace.litReceivers.length === 1 ? 10 : initTrace.litReceivers.length === 0 ? 4 : -4) +
        (initTrace.overloaded ? 8 : 0) +
        (bfs.par >= spec.minPar + 1 && bfs.par <= spec.maxPar - 1 ? 12 : 0);

      validFound++;
      if (score > bestScore) {
        bestScore = score;
        bestPuzzle = {
          dayKey,
          dayNumber,
          tier: spec.tier,
          size: spec.size,
          par: bfs.par,
          cells: cells.map((cell, i) => ({ ...cell, rot: initialRots[i]! })),
          initialRots,
          solutionRots: bfs.solutionRots,
          receiverCount: spec.receivers,
          fuseCount,
        };
      }
      if (validFound >= 8 && bestScore >= 135) break;
    }

    if (validFound >= 8 && bestScore >= 135) break;
  }

  if (!bestPuzzle) {
    throw new Error(`Failed to generate valid puzzle for ${dayKey}`);
  }

  puzzleCache.set(dayKey, bestPuzzle);
  return bestPuzzle;
}

/** Public client-safe payload (strips solutionRots so network inspector can't read answers!) */
export function stripSolution(puzzle: DailyPuzzle): Omit<DailyPuzzle, 'solutionRots'> {
  const { solutionRots: _hidden, ...publicPuzzle } = puzzle;
  return publicPuzzle;
}
