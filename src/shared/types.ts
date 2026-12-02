export type Dir = 0 | 1 | 2 | 3; // 0=N, 1=E, 2=S, 3=W

export type CellKind =
  | 'empty'
  | 'wall'
  | 'emitter'
  | 'receiver'
  | 'fuse'
  | 'mirror'
  | 'splitter'
  | 'armored';

export interface Cell {
  row: number;
  col: number;
  kind: CellKind;
  /** Orientation state:
   * - emitter: firing direction (0=N, 1=E, 2=S, 3=W)
   * - mirror / splitter: 0 = '/', 1 = '\\'
   * - armored: 0 = NE open, 1 = SE open, 2 = SW open, 3 = NW open
   * - others: 0
   */
  rot: number;
}

export type DifficultyTier = 'CALIBRATION' | 'BIFURCATION' | 'OVERLOAD' | 'MASTER';

export interface DailyPuzzle {
  dayKey: string; // YYYY-MM-DD (UTC)
  dayNumber: number; // #001 starting 2026-12-01
  tier: DifficultyTier;
  size: number; // 5 or 6
  par: number; // Exact BFS mathematical minimum clicks
  cells: Cell[]; // length = size * size
  initialRots: number[]; // Starting rotation per cell index
  solutionRots: number[]; // One optimal solved rotation array (for solver tests only, never leaked to cheat UI)
  receiverCount: number;
  fuseCount: number;
}

export interface BeamSegment {
  fromRow: number;
  fromCol: number;
  toRow: number;
  toCol: number;
  dir: Dir;
  /** True if segment exits board boundary */
  exitsBoard: boolean;
  /** True if segment terminates on a fuse or wall/armor back */
  impact: 'none' | 'wall' | 'armor' | 'fuse' | 'edge';
}

export interface TraceResult {
  segments: BeamSegment[];
  litReceivers: number[]; // cell indices of energized receivers
  hitFuses: number[]; // cell indices of overloaded fuses
  activeSplitters: number[]; // cell indices of splitters hit by beam
  totalReceivers: number;
  solved: boolean;
  overloaded: boolean;
}

export interface LeaderboardEntry {
  username: string;
  moves: number;
  timeMs: number;
  rank: number;
  isPar: boolean;
}

export interface UserStats {
  username: string;
  streak: number;
  bestStreak: number;
  totalSolved: number;
  parCount: number;
  todayResult: {
    moves: number;
    timeMs: number;
    rank: number;
    percentile: number;
    sharedCommentId?: string;
  } | null;
}

export interface CommunityStats {
  totalSolvers: number;
  parSolvers: number;
  avgMoves: number;
}

export interface InitResponse {
  dayKey: string;
  dayNumber: number;
  postId: string;
  subredditName: string;
  username: string;
  isLocalDemo: boolean;
  userStats: UserStats;
  community: CommunityStats;
  leaderboard: LeaderboardEntry[];
  archiveDays: Array<{ dayKey: string; dayNumber: number; tier: DifficultyTier; par: number; solved: boolean }>;
}

export interface SubmitScoreRequest {
  dayKey: string;
  moves: number;
  timeMs: number;
  rotations: number[];
  isArchive?: boolean;
}

export interface SubmitScoreResponse {
  accepted: boolean;
  verified: boolean;
  alreadyCompleted: boolean;
  rank: number;
  totalSolvers: number;
  percentile: number;
  isPar: boolean;
  userStats: UserStats;
  community: CommunityStats;
  leaderboard: LeaderboardEntry[];
}

export interface ShareCommentRequest {
  dayKey: string;
  scorecardText: string;
}

export interface ShareCommentResponse {
  ok: boolean;
  commentId?: string;
  permalink?: string;
  error?: string;
}
