import { z } from 'zod';

export const USER_ROLES = ['fan', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const MATCH_STATUSES = ['scheduled', 'live', 'completed'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export const EXTRAS_TYPES = ['wide', 'no_ball', 'bye', 'leg_bye'] as const;
export type ExtrasType = (typeof EXTRAS_TYPES)[number];

export const WICKET_TYPES = [
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
] as const;
export type WicketType = (typeof WICKET_TYPES)[number];

export const playerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.enum(['batter', 'bowler', 'all_rounder', 'wicket_keeper']),
  battingStyle: z.enum(['RHB', 'LHB']),
  bowlingStyle: z.string().nullable(),
});
export type Player = z.infer<typeof playerSchema>;

export const signupSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80),
});
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const createPredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1),
  bucket: z.enum(PREDICTION_BUCKETS),
});
export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;

export const createChatMessageSchema = z.object({
  text: z.string().trim().min(1).max(300),
});
export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;

export const askMatchSchema = z.object({
  question: z.string().trim().min(1).max(500),
});
export type AskMatchInput = z.infer<typeof askMatchSchema>;

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: UserDto;
}

export interface MatchDto {
  id: string;
  title: string;
  format: string;
  status: MatchStatus;
  teamAName: string;
  teamAShort: string;
  teamAPlayers: Player[];
  teamBName: string;
  teamBShort: string;
  teamBPlayers: Player[];
  oversPerInnings: number;
  currentCycle: number;
  currentInnings: number;
  lastSeq: number;
  isSimulatorRunning: boolean;
  scoreboard: ScoreboardSnapshot;
  createdAt: string;
  updatedAt: string;
}

export interface BallExtras {
  type: ExtrasType;
  runs: number;
}

export interface BallWicket {
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
}

export interface InningsSummarySnapshot {
  battingTeamShort: string;
  runs: number;
  wickets: number;
  overs: string;
}

export interface ScoreboardSnapshot {
  matchId: string;
  cycle: number;
  innings: number;
  battingTeam: string;
  battingTeamShort: string;
  bowlingTeam: string;
  bowlingTeamShort: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  requiredRunRate: number | null;
  isInningsComplete: boolean;
  isMatchComplete: boolean;
  resultText: string | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  lastSeq: number;
  innings1Score: InningsSummarySnapshot | null;
}

export interface BallDto {
  id: string;
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extrasType: ExtrasType | null;
  extras: BallExtras | null;
  isBoundaryFour: boolean;
  isBoundarySix: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  wicket: BallWicket;
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  commentary: string | null;
  scoreboard: ScoreboardSnapshot;
  createdAt: string;
}

export interface BallWsMessage extends BallDto {
  type: 'ball';
}

export const PREDICTION_STATUSES = ['pending', 'scored', 'void'] as const;
export type PredictionStatus = (typeof PREDICTION_STATUSES)[number];

export interface PredictionWindow {
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  isOpen: boolean;
}

export interface PredictionDto {
  id: string;
  matchId: string;
  userId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  pointsAwarded: number | null;
  actualRuns: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correctCount: number;
}

export interface PredictionWindowWsMessage {
  type: 'prediction_window';
  matchId: string;
  window: PredictionWindow | null;
}

export interface PredictionResultWsMessage {
  type: 'prediction_result';
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  actualRuns: number;
  actualBucket: PredictionBucket;
  results: Array<{
    userId: string;
    bucket: PredictionBucket;
    pointsAwarded: number;
    status: PredictionStatus;
  }>;
}

export interface LeaderboardWsMessage {
  type: 'leaderboard';
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  time: string;
}

export interface ChatWsMessage {
  type: 'chat';
  matchId: string;
  id: string;
  name: string;
  text: string;
  time: string;
}

export interface CommentaryWsMessage {
  type: 'commentary';
  matchId: string;
  seq: number;
  text: string;
}

export interface InningsSummaryDto {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  summary: string;
  highlights: [string, string, string];
  createdAt: string;
}

export interface InningsSummaryWsMessage {
  type: 'innings_summary';
  matchId: string;
  summary: InningsSummaryDto;
}

export type MatchWsEvent =
  | BallWsMessage
  | PredictionWindowWsMessage
  | PredictionResultWsMessage
  | LeaderboardWsMessage
  | ChatWsMessage
  | CommentaryWsMessage
  | InningsSummaryWsMessage;

export interface HealthResponse {
  status: 'ok';
}
