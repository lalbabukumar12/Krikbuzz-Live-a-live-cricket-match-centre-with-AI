import {
  adminChatQuerySchema,
  createMatchSchema,
  updateMatchSchema,
  updateUserRoleSchema,
  type AdminChatMessageDto,
  type AdminMatchDto,
  type AdminOverviewDto,
  type AdminUserDto,
  type Player,
  type UserDto,
} from '@krikbuzz/shared';
import { Role, type Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
import { getEnv } from '../config/env.js';
import {
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  asyncHandler,
} from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { MATCH_SELECT, toMatchDto, type MatchRow } from '../services/matchMapper.js';
import { matchSimulator } from '../services/simulator.js';

const SQUAD_TEMPLATE: ReadonlyArray<
  Pick<Player, 'role' | 'battingStyle' | 'bowlingStyle'>
> = [
  { role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { role: 'batter', battingStyle: 'LHB', bowlingStyle: null },
  { role: 'batter', battingStyle: 'RHB', bowlingStyle: 'Right-arm offbreak' },
  { role: 'wicket_keeper', battingStyle: 'RHB', bowlingStyle: null },
  { role: 'all_rounder', battingStyle: 'LHB', bowlingStyle: 'Left-arm medium' },
  { role: 'all_rounder', battingStyle: 'RHB', bowlingStyle: 'Right-arm legbreak' },
  { role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { role: 'all_rounder', battingStyle: 'LHB', bowlingStyle: 'Slow left-arm orthodox' },
  { role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm fast' },
  { role: 'bowler', battingStyle: 'LHB', bowlingStyle: 'Left-arm fast-medium' },
  { role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm legbreak' },
];

const DEMO_MATCH_ID = 'demo';

function buildDefaultSquad(shortCode: string): Player[] {
  const prefix = shortCode.toLowerCase();
  return SQUAD_TEMPLATE.map((template, index) => ({
    id: `${prefix}-${String(index + 1)}`,
    name: `${shortCode} Player ${String(index + 1)}`,
    role: template.role,
    battingStyle: template.battingStyle,
    bowlingStyle: template.bowlingStyle,
  }));
}

function slugifyMatchId(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'match';
}

async function generateUniqueMatchId(title: string): Promise<string> {
  const base = slugifyMatchId(title);
  for (let suffix = 1; suffix <= 50; suffix += 1) {
    const suffixText = suffix === 1 ? '' : `-${String(suffix)}`;
    const candidate = `${base.slice(0, 40 - suffixText.length)}${suffixText}`;
    const existing = await prisma.match.findUnique({
      where: { id: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }
  throw new ConflictError(
    'Could not generate a unique match id; provide an explicit id',
  );
}

function logAdminAction(
  req: Request,
  action: string,
  details: Record<string, unknown>,
): void {
  console.log(
    JSON.stringify({
      level: 'info',
      type: 'admin_action',
      adminId: req.user?.id ?? null,
      action,
      ...details,
    }),
  );
}

const ADMIN_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  createdAt: true,
  _count: { select: { predictions: true, chatMessages: true } },
} as const;

interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: Date;
  _count: { predictions: number; chatMessages: number };
}

function toAdminUserDto(row: AdminUserRow): AdminUserDto {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.createdAt.toISOString(),
    counts: {
      predictions: row._count.predictions,
      chatMessages: row._count.chatMessages,
    },
  };
}

type AdminMatchRow = MatchRow & {
  _count: { balls: number; predictions: number; chatMessages: number };
};

async function toAdminMatchDto(row: AdminMatchRow): Promise<AdminMatchDto> {
  const scoreboard = await matchSimulator.getScoreboard(row.id);
  return {
    ...toMatchDto(row, scoreboard),
    counts: {
      balls: row._count.balls,
      predictions: row._count.predictions,
      chatMessages: row._count.chatMessages,
    },
  };
}

function toAdminChatMessageDto(row: {
  id: string;
  matchId: string;
  userId: string;
  text: string;
  createdAt: Date;
  user: { name: string; email: string };
  match: { title: string };
}): AdminChatMessageDto {
  return {
    id: row.id,
    matchId: row.matchId,
    matchTitle: row.match.title,
    userId: row.userId,
    userName: row.user.name,
    userEmail: row.user.email,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createAdminRouter(): Router {
  const env = getEnv();
  const router = Router();

  router.use(requireAuth, requireRole('admin'));

  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      const admin = req.user;
      if (!admin) {
        throw new UnauthorizedError('Authentication required');
      }

      const [matches, liveMatches, users, admins, chatMessages, balls] =
        await Promise.all([
          prisma.match.count(),
          prisma.match.count({ where: { status: 'live' } }),
          prisma.user.count(),
          prisma.user.count({ where: { role: Role.admin } }),
          prisma.chatMessage.count(),
          prisma.ball.count(),
        ]);

      const adminDto: UserDto = {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
      };

      const overview: AdminOverviewDto = {
        admin: adminDto,
        counts: { matches, liveMatches, users, admins, chatMessages, balls },
      };
      res.status(200).json(overview);
    }),
  );

  router.get(
    '/matches',
    asyncHandler(async (_req, res) => {
      const rows = await prisma.match.findMany({
        orderBy: { createdAt: 'asc' },
        select: {
          ...MATCH_SELECT,
          _count: { select: { balls: true, predictions: true, chatMessages: true } },
        },
      });
      const matches = await Promise.all(rows.map(toAdminMatchDto));
      res.status(200).json({ matches });
    }),
  );

  router.post(
    '/matches',
    asyncHandler(async (req, res) => {
      const input = createMatchSchema.parse(req.body);

      let matchId: string;
      if (input.id) {
        const existing = await prisma.match.findUnique({
          where: { id: input.id },
          select: { id: true },
        });
        if (existing) {
          throw new ConflictError(`A match with id "${input.id}" already exists`);
        }
        matchId = input.id;
      } else {
        matchId = await generateUniqueMatchId(input.title);
      }

      const teamAPlayers = input.teamAPlayers ?? buildDefaultSquad(input.teamAShort);
      const teamBPlayers = input.teamBPlayers ?? buildDefaultSquad(input.teamBShort);

      const created = await prisma.match.create({
        data: {
          id: matchId,
          title: input.title,
          format: input.format,
          status: input.status,
          teamAName: input.teamAName,
          teamAShort: input.teamAShort,
          teamAPlayers: teamAPlayers satisfies Prisma.InputJsonValue,
          teamBName: input.teamBName,
          teamBShort: input.teamBShort,
          teamBPlayers: teamBPlayers satisfies Prisma.InputJsonValue,
          oversPerInnings: input.oversPerInnings,
          currentCycle: 1,
          currentInnings: 1,
          lastSeq: 0,
          isSimulatorRunning: false,
        },
        select: {
          ...MATCH_SELECT,
          _count: { select: { balls: true, predictions: true, chatMessages: true } },
        },
      });

      logAdminAction(req, 'match.create', { matchId: created.id });
      const match = await toAdminMatchDto(created);
      res.status(201).json({ match });
    }),
  );

  router.patch(
    '/matches/:id',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }

      const input = updateMatchSchema.parse(req.body);
      const existing = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true, lastSeq: true },
      });
      if (!existing) {
        throw new NotFoundError('Match not found');
      }

      if (input.oversPerInnings !== undefined && existing.lastSeq > 0) {
        throw new ConflictError(
          'Overs per innings can only be changed before the first delivery',
        );
      }
      if (
        matchId === DEMO_MATCH_ID &&
        input.status !== undefined &&
        input.status !== 'live'
      ) {
        throw new ConflictError(
          'The demo match is driven by the simulator and must stay live',
        );
      }

      const updated = await prisma.match.update({
        where: { id: matchId },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.format !== undefined ? { format: input.format } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.oversPerInnings !== undefined
            ? { oversPerInnings: input.oversPerInnings }
            : {}),
        },
        select: {
          ...MATCH_SELECT,
          _count: { select: { balls: true, predictions: true, chatMessages: true } },
        },
      });

      if (input.oversPerInnings !== undefined) {
        matchSimulator.clearCache(matchId);
      }

      logAdminAction(req, 'match.update', {
        matchId,
        fields: Object.keys(input).filter(
          (key) => input[key as keyof typeof input] !== undefined,
        ),
      });

      const match = await toAdminMatchDto(updated);
      res.status(200).json({ match });
    }),
  );

  router.delete(
    '/matches/:id',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }
      if (matchId === DEMO_MATCH_ID) {
        throw new ConflictError('The demo match cannot be deleted');
      }

      const existing = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!existing) {
        throw new NotFoundError('Match not found');
      }

      await prisma.match.delete({ where: { id: matchId } });
      matchSimulator.clearCache(matchId);
      logAdminAction(req, 'match.delete', { matchId });
      res.status(200).json({ id: matchId, deleted: true });
    }),
  );

  router.get(
    '/chat',
    asyncHandler(async (req, res) => {
      const { matchId } = adminChatQuerySchema.parse(req.query);

      if (matchId) {
        const match = await prisma.match.findUnique({
          where: { id: matchId },
          select: { id: true },
        });
        if (!match) {
          throw new NotFoundError('Match not found');
        }
      }

      const rows = await prisma.chatMessage.findMany({
        where: matchId ? { matchId } : {},
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: {
          user: { select: { name: true, email: true } },
          match: { select: { title: true } },
        },
      });

      const messages = rows.map(toAdminChatMessageDto);
      res.status(200).json({ messages });
    }),
  );

  router.delete(
    '/chat/:id',
    asyncHandler(async (req, res) => {
      const messageId = req.params.id;
      if (!messageId) {
        throw new NotFoundError('Chat message not found');
      }

      const existing = await prisma.chatMessage.findUnique({
        where: { id: messageId },
        select: { id: true, matchId: true },
      });
      if (!existing) {
        throw new NotFoundError('Chat message not found');
      }

      await prisma.chatMessage.delete({ where: { id: messageId } });
      logAdminAction(req, 'chat.delete', {
        messageId,
        matchId: existing.matchId,
      });
      res.status(200).json({ id: messageId, deleted: true });
    }),
  );

  router.get(
    '/users',
    asyncHandler(async (_req, res) => {
      const rows = await prisma.user.findMany({
        orderBy: { createdAt: 'asc' },
        take: 200,
        select: ADMIN_USER_SELECT,
      });
      const users = rows.map(toAdminUserDto);
      res.status(200).json({ users });
    }),
  );

  router.patch(
    '/users/:id/role',
    asyncHandler(async (req, res) => {
      const targetId = req.params.id;
      const actor = req.user;
      if (!actor) {
        throw new UnauthorizedError('Authentication required');
      }
      if (!targetId) {
        throw new NotFoundError('User not found');
      }

      const input = updateUserRoleSchema.parse(req.body);
      const target = await prisma.user.findUnique({
        where: { id: targetId },
        select: { id: true, email: true, role: true },
      });
      if (!target) {
        throw new NotFoundError('User not found');
      }

      if (
        input.role !== Role.admin &&
        target.email === env.ADMIN_EMAIL.trim().toLowerCase()
      ) {
        throw new ConflictError(
          'The configured admin account role is managed by server configuration',
        );
      }
      if (target.id === actor.id && input.role !== Role.admin) {
        throw new ConflictError('You cannot remove your own admin role');
      }
      if (target.role === Role.admin && input.role !== Role.admin) {
        const adminCount = await prisma.user.count({
          where: { role: Role.admin },
        });
        if (adminCount <= 1) {
          throw new ConflictError('At least one admin must remain');
        }
      }

      const updated = await prisma.user.update({
        where: { id: target.id },
        data: { role: input.role },
        select: ADMIN_USER_SELECT,
      });

      logAdminAction(req, 'user.role', {
        userId: target.id,
        role: input.role,
      });
      res.status(200).json({ user: toAdminUserDto(updated) });
    }),
  );

  return router;
}
