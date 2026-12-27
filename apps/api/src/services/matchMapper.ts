import type {
  MatchDto,
  MatchStatus,
  Player,
  ScoreboardSnapshot,
} from '@krikbuzz/shared';

export interface MatchRow {
  id: string;
  title: string;
  format: string;
  status: MatchStatus;
  teamAName: string;
  teamAShort: string;
  teamAPlayers: unknown;
  teamBName: string;
  teamBShort: string;
  teamBPlayers: unknown;
  oversPerInnings: number;
  currentCycle: number;
  currentInnings: number;
  lastSeq: number;
  isSimulatorRunning: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const MATCH_SELECT = {
  id: true,
  title: true,
  format: true,
  status: true,
  teamAName: true,
  teamAShort: true,
  teamAPlayers: true,
  teamBName: true,
  teamBShort: true,
  teamBPlayers: true,
  oversPerInnings: true,
  currentCycle: true,
  currentInnings: true,
  lastSeq: true,
  isSimulatorRunning: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function toMatchDto(
  row: MatchRow,
  scoreboard: ScoreboardSnapshot,
): MatchDto {
  return {
    id: row.id,
    title: row.title,
    format: row.format,
    status: row.status,
    teamAName: row.teamAName,
    teamAShort: row.teamAShort,
    teamAPlayers: row.teamAPlayers as Player[],
    teamBName: row.teamBName,
    teamBShort: row.teamBShort,
    teamBPlayers: row.teamBPlayers as Player[],
    oversPerInnings: row.oversPerInnings,
    currentCycle: row.currentCycle,
    currentInnings: row.currentInnings,
    lastSeq: row.lastSeq,
    isSimulatorRunning: row.isSimulatorRunning,
    scoreboard,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
