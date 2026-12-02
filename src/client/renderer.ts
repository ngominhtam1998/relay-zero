import { DC, DR, isRotatable } from '../shared/puzzle.ts';
import type { Cell, DailyPuzzle, TraceResult } from '../shared/types.ts';

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}

interface TileAnim {
  fromAngle: number;
  toAngle: number;
  startMs: number;
  durationMs: number;
}

const COLORS = {
  boardBg: '#0E1219',
  cellBg: '#131923',
  cellInteractiveBg: '#171F2C',
  cellHoverBg: '#1D2838',
  gridLine: '#1E2736',
  coordText: '#4B5A73',
  wallBg: '#1C2330',
  wallHatch: '#283244',
  wallBorder: '#2D384D',
  beamGlow: 'rgba(255, 176, 32, 0.34)',
  beamMid: '#FFB020',
  beamCore: '#FFF6D6',
  beamOverload: '#F43F5E',
  beamSolved: '#10D98A',
  emitterBody: '#F59E0B',
  emitterCore: '#FFF7DF',
  receiverIdle: '#3A4A63',
  receiverLit: '#10D98A',
  fuseIdle: '#7F1D2E',
  fuseEdge: '#E11D48',
  fuseHit: '#FF3B5C',
  mirrorBar: '#F1F5F9',
  mirrorEdge: '#94A3B8',
  splitterCore: '#38BDF8',
  splitterLight: '#BAE6FD',
  armorSteel: '#64748B',
  armorDark: '#2A374C',
  armorReflect: '#FBBF24',
};

function targetAngleFor(kind: Cell['kind'], rot: number): number {
  if (kind === 'mirror' || kind === 'splitter') {
    // rot 0 = '/' (-45 deg), rot 1 = '\' (+45 deg)
    return rot % 2 === 0 ? -Math.PI / 4 : Math.PI / 4;
  }
  if (kind === 'armored') {
    // 0=NE open, 1=SE open, 2=SW open, 3=NW open (rotates 90 deg CW per step)
    return rot * (Math.PI / 2);
  }
  return 0;
}

function easeOutBack(t: number): number {
  const c1 = 1.5;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export class BoardRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private puzzle: Omit<DailyPuzzle, 'solutionRots'> | null = null;
  private rots: number[] = [];
  private trace: TraceResult | null = null;

  private tileAnims = new Map<number, TileAnim>();
  private currentAngles: number[] = [];
  private sparks: Spark[] = [];
  private hoverIdx = -1;
  private focusIdx = -1;
  private solvedFlashMs = 0;

  private boardSizePx = 360;
  private padPx = 18;
  private cellPx = 64;
  private rafId = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D unsupported');
    this.ctx = context;
  }

  setState(
    puzzle: Omit<DailyPuzzle, 'solutionRots'>,
    rots: readonly number[],
    trace: TraceResult,
    animatedTileIdx?: number,
    justSolved?: boolean,
    animStep: 1 | -1 = 1,
  ): void {
    const isNewBoard = !this.puzzle || this.puzzle.dayKey !== puzzle.dayKey || this.puzzle.size !== puzzle.size;
    this.puzzle = puzzle;
    this.rots = [...rots];
    this.trace = trace;

    if (isNewBoard || animatedTileIdx === -2) {
      this.tileAnims.clear();
      this.sparks = [];
      this.currentAngles = puzzle.cells.map((c, i) => targetAngleFor(c.kind, rots[i]!));
      if (isNewBoard) this.solvedFlashMs = 0;
    } else if (typeof animatedTileIdx === 'number' && animatedTileIdx >= 0) {
      const cell = puzzle.cells[animatedTileIdx]!;
      const prev = this.currentAngles[animatedTileIdx] ?? targetAngleFor(cell.kind, rots[animatedTileIdx]!);
      const next = prev + animStep * (Math.PI / 2);
      this.tileAnims.set(animatedTileIdx, {
        fromAngle: prev,
        toAngle: next,
        startMs: performance.now(),
        durationMs: 120,
      });
      if (animStep === 1) {
        this.spawnTileSparks(animatedTileIdx, cell.kind === 'splitter' ? COLORS.splitterCore : COLORS.beamMid, 8);
      }
    }

    if (justSolved) {
      this.solvedFlashMs = performance.now();
      for (const rIdx of trace.litReceivers) {
        this.spawnTileSparks(rIdx, COLORS.receiverLit, 14);
      }
    } else if (trace.overloaded && typeof animatedTileIdx === 'number') {
      for (const fIdx of trace.hitFuses) {
        this.spawnTileSparks(fIdx, COLORS.fuseHit, 12);
      }
    }
  }

  resize(cssPixels: number): void {
    const clamped = Math.max(240, Math.floor(cssPixels));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.boardSizePx = clamped;
    this.canvas.style.width = `${clamped}px`;
    this.canvas.style.height = `${clamped}px`;
    this.canvas.width = Math.round(clamped * dpr);
    this.canvas.height = Math.round(clamped * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.padPx = Math.max(14, Math.round(clamped * 0.048));
    if (this.puzzle) {
      this.cellPx = (this.boardSizePx - this.padPx * 2) / this.puzzle.size;
    }
  }

  setHover(idx: number): void {
    this.hoverIdx = idx;
  }

  setFocus(idx: number): void {
    this.focusIdx = idx;
  }

  hitTest(clientX: number, clientY: number): number {
    if (!this.puzzle) return -1;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left - this.padPx;
    const y = clientY - rect.top - this.padPx;
    const gridW = this.boardSizePx - this.padPx * 2;
    if (x < 0 || y < 0 || x >= gridW || y >= gridW) return -1;
    const col = Math.floor(x / this.cellPx);
    const row = Math.floor(y / this.cellPx);
    if (row < 0 || row >= this.puzzle.size || col < 0 || col >= this.puzzle.size) return -1;
    return row * this.puzzle.size + col;
  }

  start(): void {
    if (this.rafId) return;
    const loop = (now: number) => {
      this.render(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private cellCenter(row: number, col: number): { x: number; y: number } {
    return {
      x: this.padPx + (col + 0.5) * this.cellPx,
      y: this.padPx + (row + 0.5) * this.cellPx,
    };
  }

  private spawnTileSparks(cellIdx: number, color: string, count: number): void {
    if (!this.puzzle) return;
    const r = Math.floor(cellIdx / this.puzzle.size);
    const c = cellIdx % this.puzzle.size;
    const { x, y } = this.cellCenter(r, c);
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 0.8 + Math.random() * 2.1;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 1,
        maxLife: 18 + Math.random() * 14,
        color,
      });
    }
  }

  private render(now: number): void {
    const ctx = this.ctx;
    const w = this.boardSizePx;
    ctx.clearRect(0, 0, w, w);

    // Outer optical bench chassis
    ctx.fillStyle = COLORS.boardBg;
    this.roundRect(ctx, 0, 0, w, w, 12);
    ctx.fill();

    if (!this.puzzle || !this.trace) return;
    const size = this.puzzle.size;
    this.cellPx = (w - this.padPx * 2) / size;
    const cellPx = this.cellPx;

    // Update spring rotation animations
    for (const [idx, anim] of this.tileAnims.entries()) {
      const t = Math.min(1, (now - anim.startMs) / anim.durationMs);
      this.currentAngles[idx] = anim.fromAngle + (anim.toAngle - anim.fromAngle) * easeOutBack(t);
      if (t >= 1) {
        this.currentAngles[idx] = anim.toAngle;
        this.tileAnims.delete(idx);
      }
    }

    // Coordinate bench ticks (Swiss precision)
    ctx.fillStyle = COLORS.coordText;
    ctx.font = `600 ${Math.max(8, Math.round(this.padPx * 0.52))}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < size; i++) {
      const cx = this.padPx + (i + 0.5) * cellPx;
      const cy = this.padPx + (i + 0.5) * cellPx;
      ctx.fillText(String.fromCharCode(65 + i), cx, this.padPx * 0.5);
      ctx.fillText(String(i + 1), this.padPx * 0.5, cy);
    }

    // 1. Draw cell tiles
    const gap = Math.max(2, Math.round(cellPx * 0.045));
    const litSet = new Set(this.trace.litReceivers);
    const hitFuseSet = new Set(this.trace.hitFuses);

    for (let i = 0; i < this.puzzle.cells.length; i++) {
      const cell = this.puzzle.cells[i]!;
      const x = this.padPx + cell.col * cellPx + gap;
      const y = this.padPx + cell.row * cellPx + gap;
      const s = cellPx - gap * 2;
      const interactive = isRotatable(cell.kind);
      const hovered = interactive && (this.hoverIdx === i || this.focusIdx === i);

      ctx.fillStyle = hovered
        ? COLORS.cellHoverBg
        : interactive
          ? COLORS.cellInteractiveBg
          : COLORS.cellBg;
      this.roundRect(ctx, x, y, s, s, 6);
      ctx.fill();

      // Tile border
      ctx.strokeStyle = hovered
        ? 'rgba(255, 176, 32, 0.72)'
        : interactive
          ? 'rgba(148, 163, 184, 0.22)'
          : COLORS.gridLine;
      ctx.lineWidth = hovered ? 1.5 : 1;
      ctx.stroke();

      // Subtle corner registration dots on rotatable cells (visual affordance!)
      if (interactive) {
        ctx.fillStyle = hovered ? 'rgba(255, 176, 32, 0.7)' : 'rgba(148, 163, 184, 0.28)';
        const dotR = 1.5;
        const inset = 5;
        ctx.beginPath();
        ctx.arc(x + inset, y + inset, dotR, 0, Math.PI * 2);
        ctx.arc(x + s - inset, y + s - inset, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Draw walls (underneath beams)
    for (let i = 0; i < this.puzzle.cells.length; i++) {
      const cell = this.puzzle.cells[i]!;
      if (cell.kind === 'wall') {
        this.drawWall(ctx, cell.row, cell.col, cellPx, gap);
      }
    }

    // 3. Draw live optical laser beams (layered bloom -> mid -> animated pulse core)
    this.drawBeams(ctx, now, this.trace);

    // 4. Draw optical pieces on top of beam junctions
    for (let i = 0; i < this.puzzle.cells.length; i++) {
      const cell = this.puzzle.cells[i]!;
      const { x, y } = this.cellCenter(cell.row, cell.col);
      const angle = this.currentAngles[i] ?? targetAngleFor(cell.kind, this.rots[i]!);

      switch (cell.kind) {
        case 'emitter':
          this.drawEmitter(ctx, x, y, cellPx, this.rots[i]!);
          break;
        case 'receiver':
          this.drawReceiver(ctx, x, y, cellPx, litSet.has(i), now);
          break;
        case 'fuse':
          this.drawFuse(ctx, x, y, cellPx, hitFuseSet.has(i), now);
          break;
        case 'mirror':
          this.drawMirror(ctx, x, y, cellPx, angle, this.hoverIdx === i);
          break;
        case 'splitter':
          this.drawSplitter(ctx, x, y, cellPx, angle, this.hoverIdx === i, now);
          break;
        case 'armored':
          this.drawArmored(ctx, x, y, cellPx, angle, this.hoverIdx === i);
          break;
      }
    }

    // 5. Render transient sparks
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i]!;
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.vx *= 0.92;
      sp.vy *= 0.92;
      sp.life -= 1 / sp.maxLife;
      if (sp.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = sp.life;
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 1.8 * sp.life + 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 6. Celebratory emerald lock sweep flash
    if (this.solvedFlashMs > 0) {
      const dt = (now - this.solvedFlashMs) / 650;
      if (dt < 1) {
        ctx.save();
        ctx.strokeStyle = `rgba(16, 217, 138, ${(1 - dt) * 0.85})`;
        ctx.lineWidth = 3;
        this.roundRect(ctx, 2, 2, w - 4, w - 4, 11);
        ctx.stroke();
        ctx.restore();
      } else {
        this.solvedFlashMs = 0;
      }
    }
  }

  private drawBeams(ctx: CanvasRenderingContext2D, now: number, trace: TraceResult): void {
    const primary = trace.solved
      ? COLORS.beamSolved
      : trace.overloaded
        ? COLORS.beamOverload
        : COLORS.beamMid;
    const glow = trace.solved
      ? 'rgba(16, 217, 138, 0.36)'
      : trace.overloaded
        ? 'rgba(244, 63, 94, 0.38)'
        : COLORS.beamGlow;

    ctx.save();
    ctx.lineCap = 'round';

    const drawPass = (stroke: string, width: number, dashed = false) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      if (dashed) {
        ctx.setLineDash([6, 12]);
        ctx.lineDashOffset = -(now * 0.045);
      } else {
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      for (const seg of trace.segments) {
        const from = this.cellCenter(seg.fromRow, seg.fromCol);
        let tx: number;
        let ty: number;
        if (seg.exitsBoard) {
          tx = from.x + DC[seg.dir] * (this.cellPx * 0.52);
          ty = from.y + DR[seg.dir] * (this.cellPx * 0.52);
        } else if (seg.impact === 'wall') {
          tx = from.x + DC[seg.dir] * (this.cellPx * 0.62);
          ty = from.y + DR[seg.dir] * (this.cellPx * 0.62);
        } else {
          const to = this.cellCenter(seg.toRow, seg.toCol);
          tx = to.x;
          ty = to.y;
        }
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(tx, ty);
      }
      ctx.stroke();
    };

    drawPass(glow, Math.max(8, this.cellPx * 0.16), false);
    drawPass(primary, Math.max(3, this.cellPx * 0.056), false);
    drawPass(COLORS.beamCore, Math.max(1.4, this.cellPx * 0.025), true);

    // Impact glow dots on wall/armor absorption
    for (const seg of trace.segments) {
      if (seg.impact === 'wall' || seg.impact === 'armor') {
        const from = this.cellCenter(seg.fromRow, seg.fromCol);
        const factor = seg.impact === 'wall' ? 0.6 : 0.92;
        const ix = from.x + DC[seg.dir] * (this.cellPx * factor);
        const iy = from.y + DR[seg.dir] * (this.cellPx * factor);
        ctx.fillStyle = COLORS.beamCore;
        ctx.beginPath();
        ctx.arc(ix, iy, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawWall(ctx: CanvasRenderingContext2D, row: number, col: number, cellPx: number, gap: number): void {
    const x = this.padPx + col * cellPx + gap + 2;
    const y = this.padPx + row * cellPx + gap + 2;
    const s = cellPx - (gap + 2) * 2;

    ctx.save();
    ctx.fillStyle = COLORS.wallBg;
    this.roundRect(ctx, x, y, s, s, 5);
    ctx.fill();
    ctx.clip();

    // Precision diagonal technical hatching
    ctx.strokeStyle = COLORS.wallHatch;
    ctx.lineWidth = 2;
    for (let d = -s; d < s * 2; d += 9) {
      ctx.beginPath();
      ctx.moveTo(x + d, y);
      ctx.lineTo(x + d - s, y + s);
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = COLORS.wallBorder;
    ctx.lineWidth = 1.25;
    this.roundRect(ctx, x, y, s, s, 5);
    ctx.stroke();
  }

  private drawEmitter(ctx: CanvasRenderingContext2D, cx: number, cy: number, cellPx: number, dir: number): void {
    const r = cellPx * 0.28;
    const dirAngles = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(dirAngles[dir & 3]!);

    // Emitter chassis
    ctx.fillStyle = '#261D10';
    ctx.strokeStyle = COLORS.emitterBody;
    ctx.lineWidth = 2.2;
    this.roundRect(ctx, -r, -r * 0.85, r * 1.75, r * 1.7, 5);
    ctx.fill();
    ctx.stroke();

    // Aperture nozzle pointing right (+X in local frame)
    ctx.fillStyle = COLORS.emitterBody;
    ctx.beginPath();
    ctx.moveTo(r * 0.65, -r * 0.45);
    ctx.lineTo(r * 1.25, 0);
    ctx.lineTo(r * 0.65, r * 0.45);
    ctx.closePath();
    ctx.fill();

    // Bright hot core
    ctx.fillStyle = COLORS.emitterCore;
    ctx.beginPath();
    ctx.arc(-r * 0.08, 0, r * 0.34, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawReceiver(ctx: CanvasRenderingContext2D, cx: number, cy: number, cellPx: number, lit: boolean, now: number): void {
    const r = cellPx * 0.27;
    ctx.save();
    ctx.translate(cx, cy);

    if (lit) {
      // Radiant emerald outer halo
      const pulse = 1 + Math.sin(now * 0.006) * 0.08;
      ctx.fillStyle = 'rgba(16, 217, 138, 0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.45 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }

    // Outer target ring with 4 cardinal ticks
    ctx.strokeStyle = lit ? COLORS.receiverLit : COLORS.receiverIdle;
    ctx.lineWidth = lit ? 2.5 : 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    // Rotating dashed lock ring when lit
    ctx.save();
    ctx.rotate(lit ? now * 0.0018 : 0);
    ctx.strokeStyle = lit ? '#A7F3D0' : '#475569';
    ctx.lineWidth = 1.6;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r * 0.72), Math.sin(a) * (r * 0.72));
      ctx.lineTo(Math.cos(a) * (r * 1.2), Math.sin(a) * (r * 1.2));
      ctx.stroke();
    }
    ctx.restore();

    // Inner core gem
    ctx.fillStyle = lit ? COLORS.receiverLit : '#1E293B';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2);
    ctx.fill();

    if (lit) {
      ctx.fillStyle = '#ECFDF5';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawFuse(ctx: CanvasRenderingContext2D, cx: number, cy: number, cellPx: number, hit: boolean, now: number): void {
    const r = cellPx * 0.27;
    ctx.save();
    ctx.translate(cx, cy);

    if (hit) {
      const jitter = Math.sin(now * 0.04) * 1.2;
      ctx.translate(jitter, -jitter * 0.5);
      ctx.fillStyle = 'rgba(244, 63, 94, 0.34)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.55, 0, Math.PI * 2);
      ctx.fill();
    }

    // Octagonal capacitor housing
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (Math.PI / 8) + (k * Math.PI) / 4;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = hit ? '#4C0519' : '#241219';
    ctx.fill();
    ctx.strokeStyle = hit ? COLORS.fuseHit : COLORS.fuseEdge;
    ctx.lineWidth = hit ? 2.6 : 1.9;
    ctx.stroke();

    // Crisp X hazard cross
    const cr = r * 0.42;
    ctx.strokeStyle = hit ? '#FFE4E6' : COLORS.fuseEdge;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-cr, -cr);
    ctx.lineTo(cr, cr);
    ctx.moveTo(cr, -cr);
    ctx.lineTo(-cr, cr);
    ctx.stroke();

    ctx.restore();
  }

  private drawMirror(ctx: CanvasRenderingContext2D, cx: number, cy: number, cellPx: number, angle: number, hovered: boolean): void {
    const len = cellPx * 0.36;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Subtle mounting halo
    ctx.strokeStyle = hovered ? 'rgba(255, 176, 32, 0.45)' : 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, cellPx * 0.32, 0, Math.PI * 2);
    ctx.stroke();

    // Double-sided optical mirror bar
    ctx.lineCap = 'round';
    ctx.strokeStyle = COLORS.mirrorEdge;
    ctx.lineWidth = Math.max(6, cellPx * 0.11);
    ctx.beginPath();
    ctx.moveTo(-len, 0);
    ctx.lineTo(len, 0);
    ctx.stroke();

    ctx.strokeStyle = COLORS.mirrorBar;
    ctx.lineWidth = Math.max(3, cellPx * 0.055);
    ctx.beginPath();
    ctx.moveTo(-len * 0.92, 0);
    ctx.lineTo(len * 0.92, 0);
    ctx.stroke();

    // Pivot pin
    ctx.fillStyle = hovered ? COLORS.beamMid : '#0F172A';
    ctx.beginPath();
    ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawSplitter(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    cellPx: number,
    angle: number,
    hovered: boolean,
    now: number,
  ): void {
    const len = cellPx * 0.36;
    const thick = cellPx * 0.12;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Cyan translucent prism housing (signals pass-through + reflect!)
    ctx.fillStyle = hovered ? 'rgba(56, 189, 248, 0.36)' : 'rgba(56, 189, 248, 0.22)';
    ctx.strokeStyle = COLORS.splitterCore;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-len, 0);
    ctx.lineTo(0, -thick);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, thick);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Dashed internal half-silvered refractive line
    ctx.strokeStyle = COLORS.splitterLight;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.lineDashOffset = -(now * 0.015);
    ctx.beginPath();
    ctx.moveTo(-len * 0.78, 0);
    ctx.lineTo(len * 0.78, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    // Center cyan crystal node
    ctx.fillStyle = COLORS.splitterLight;
    ctx.beginPath();
    ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Armored one-way mirror:
   * At angle=0 (rot=0, NE open): shiny gold diagonal faces upper-right (+X, -Y),
   * while heavy matte steel wedge shields lower-left (-X, +Y).
   * Rotating +90deg CW naturally cycles NE -> SE -> SW -> NW!
   */
  private drawArmored(ctx: CanvasRenderingContext2D, cx: number, cy: number, cellPx: number, angle: number, hovered: boolean): void {
    const r = cellPx * 0.31;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Armored steel backing triangle (occupies lower-left SW half: (-r,-r) -> (r,r) -> (-r,r))
    ctx.fillStyle = COLORS.armorDark;
    ctx.strokeStyle = COLORS.armorSteel;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-r, -r);
    ctx.lineTo(r, r);
    ctx.lineTo(-r, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Armor rivet dot on steel back
    ctx.fillStyle = '#64748B';
    ctx.beginPath();
    ctx.arc(-r * 0.45, r * 0.45, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Gleaming golden reflective face on the NE diagonal ((-r,-r) -> (r,r))
    ctx.lineCap = 'round';
    ctx.strokeStyle = hovered ? '#FEF08A' : COLORS.armorReflect;
    ctx.lineWidth = Math.max(4, cellPx * 0.075);
    ctx.beginPath();
    ctx.moveTo(-r * 0.92, -r * 0.92);
    ctx.lineTo(r * 0.92, r * 0.92);
    ctx.stroke();

    // Thin white specular gleam offset slightly toward open NE corner
    ctx.strokeStyle = '#FFFBEB';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-r * 0.72 + 1.5, -r * 0.72 - 1.5);
    ctx.lineTo(r * 0.72 + 1.5, r * 0.72 - 1.5);
    ctx.stroke();

    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
