import { playerSchema, type Player } from '@krikbuzz/shared';
import { PrismaClient } from '@prisma/client';
import { ensureConfiguredAdmin } from '../src/services/adminAccount.js';

const TEAM_A_PLAYERS: Player[] = [
  { id: 'mum-1', name: 'Aarav Kulkarni', role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'mum-2', name: 'Rohan Deshmukh', role: 'batter', battingStyle: 'LHB', bowlingStyle: null },
  { id: 'mum-3', name: 'Kabir Malhotra', role: 'batter', battingStyle: 'RHB', bowlingStyle: 'Right-arm offbreak' },
  { id: 'mum-4', name: 'Vikramaditya Nair', role: 'wicket_keeper', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'mum-5', name: 'Siddharth Rao', role: 'all_rounder', battingStyle: 'LHB', bowlingStyle: 'Left-arm medium' },
  { id: 'mum-6', name: 'Devansh Patil', role: 'all_rounder', battingStyle: 'RHB', bowlingStyle: 'Right-arm legbreak' },
  { id: 'mum-7', name: 'Pranav Joshi', role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'mum-8', name: 'Harshvardhan Iyer', role: 'all_rounder', battingStyle: 'LHB', bowlingStyle: 'Slow left-arm orthodox' },
  { id: 'mum-9', name: 'Zaid Qureshi', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm fast' },
  { id: 'mum-10', name: 'Neel Chatterjee', role: 'bowler', battingStyle: 'LHB', bowlingStyle: 'Left-arm fast-medium' },
  { id: 'mum-11', name: 'Tarun Bhosale', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm legbreak' },
];

const TEAM_B_PLAYERS: Player[] = [
  { id: 'blr-1', name: 'Karthik Gowda', role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'blr-2', name: 'Ishaan Verma', role: 'batter', battingStyle: 'LHB', bowlingStyle: null },
  { id: 'blr-3', name: 'Reyansh Hegde', role: 'batter', battingStyle: 'RHB', bowlingStyle: 'Right-arm medium' },
  { id: 'blr-4', name: 'Arjun Menon', role: 'wicket_keeper', battingStyle: 'LHB', bowlingStyle: null },
  { id: 'blr-5', name: 'Yashwant Shetty', role: 'all_rounder', battingStyle: 'RHB', bowlingStyle: 'Right-arm fast-medium' },
  { id: 'blr-6', name: 'Samarth Kapoor', role: 'all_rounder', battingStyle: 'LHB', bowlingStyle: 'Slow left-arm orthodox' },
  { id: 'blr-7', name: 'Raghavendra Bhat', role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'blr-8', name: 'Mayank Tiwari', role: 'all_rounder', battingStyle: 'RHB', bowlingStyle: 'Right-arm offbreak' },
  { id: 'blr-9', name: 'Omkar Kulkarni', role: 'bowler', battingStyle: 'LHB', bowlingStyle: 'Left-arm fast' },
  { id: 'blr-10', name: 'Varun Krishnan', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm fast' },
  { id: 'blr-11', name: 'Chetan Subramanian', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm legbreak' },
];

async function seed(): Promise<void> {
  const prisma = new PrismaClient();

  try {
    const validatedTeamA = TEAM_A_PLAYERS.map((p) => playerSchema.parse(p));
    const validatedTeamB = TEAM_B_PLAYERS.map((p) => playerSchema.parse(p));

    if (validatedTeamA.length !== 11 || validatedTeamB.length !== 11) {
      throw new Error('Each seeded team must have exactly 11 players');
    }

    const adminResult = await ensureConfiguredAdmin(prisma);

    const demoMatch = await prisma.match.upsert({
      where: { id: 'demo' },
      update: {
        title: 'Mumbai Mavericks vs Bengaluru Blazers',
        format: 'T20',
        teamAName: 'Mumbai Mavericks',
        teamAShort: 'MUM',
        teamAPlayers: validatedTeamA,
        teamBName: 'Bengaluru Blazers',
        teamBShort: 'BLR',
        teamBPlayers: validatedTeamB,
      },
      create: {
        id: 'demo',
        title: 'Mumbai Mavericks vs Bengaluru Blazers',
        format: 'T20',
        status: 'live',
        teamAName: 'Mumbai Mavericks',
        teamAShort: 'MUM',
        teamAPlayers: validatedTeamA,
        teamBName: 'Bengaluru Blazers',
        teamBShort: 'BLR',
        teamBPlayers: validatedTeamB,
        oversPerInnings: 20,
        currentCycle: 1,
        currentInnings: 1,
        lastSeq: 0,
        isSimulatorRunning: false,
      },
    });

    if (adminResult.skipped) {
      console.warn(
        '[seed] Admin account skipped: ADMIN_PASSWORD must be a strong non-default value in production',
      );
    } else {
      console.log(
        `[seed] Admin user ready: ${adminResult.email} (created=${String(adminResult.created)}, updated=${String(adminResult.updated)})`,
      );
    }
    console.log(
      `[seed] Demo match ready: ${demoMatch.id} (${demoMatch.teamAShort} vs ${demoMatch.teamBShort}, 11 players each)`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

seed().catch((err: unknown) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
