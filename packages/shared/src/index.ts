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
  text: z.string().trim().min(1).max(500),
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
  isBoundaryFour: boolean;
  isBoundarySix: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  commentary: string | null;
  createdAt: string;
}

export interface BallWsMessage extends BallDto {
  type: 'ball';
}

export interface HealthResponse {
  status: 'ok';
}
