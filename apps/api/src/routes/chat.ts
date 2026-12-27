import {
  createChatMessageSchema,
  type ChatMessageDto,
  type ChatWsMessage,
} from '@krikbuzz/shared';
import { Router } from 'express';
import {
  NotFoundError,
  TooManyRequestsError,
  UnauthorizedError,
  UnprocessableEntityError,
  asyncHandler,
} from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { ballPubSub, safePublishEvent } from '../lib/pubsub.js';
import { chatRateLimiter } from '../lib/rateLimit.js';
import { requireAuth } from '../middleware/auth.js';
import { moderateChatMessage } from '../services/moderation.js';

const CHAT_LIMIT = 5;
const CHAT_WINDOW_MS = 10_000;

export function createChatRouter(): Router {
  const router = Router();

  router.get(
    '/:id/chat',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }

      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!match) {
        throw new NotFoundError('Match not found');
      }

      const rows = await prisma.chatMessage.findMany({
        where: { matchId: match.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          user: {
            select: { name: true },
          },
        },
      });

      const messages: ChatMessageDto[] = rows.reverse().map((row) => ({
        id: row.id,
        matchId: row.matchId,
        userId: row.userId,
        name: row.user.name,
        text: row.text,
        time: row.createdAt.toISOString(),
      }));

      res.status(200).json({ messages });
    }),
  );

  router.post(
    '/:id/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const userId = req.user?.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }
      if (!userId) {
        throw new UnauthorizedError('Authentication required');
      }

      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!match) {
        throw new NotFoundError('Match not found');
      }

      const input = createChatMessageSchema.parse(req.body);

      const rate = await chatRateLimiter.consume(
        `chat:user:${userId}`,
        CHAT_LIMIT,
        CHAT_WINDOW_MS,
      );
      if (!rate.allowed) {
        res.set('Retry-After', String(rate.retryAfterSeconds));
        throw new TooManyRequestsError(
          `Rate limit exceeded. Try again in ${String(rate.retryAfterSeconds)}s.`,
        );
      }

      const moderation = await moderateChatMessage(input.text);
      if (!moderation.allowed) {
        throw new UnprocessableEntityError(
          'Message blocked by moderation. Please keep fan chat respectful.',
        );
      }

      const created = await prisma.chatMessage.create({
        data: {
          matchId: match.id,
          userId,
          text: input.text,
        },
        include: {
          user: {
            select: { name: true },
          },
        },
      });

      const time = created.createdAt.toISOString();
      const messageDto: ChatMessageDto = {
        id: created.id,
        matchId: created.matchId,
        userId: created.userId,
        name: created.user.name,
        text: created.text,
        time,
      };

      const wsEvent: ChatWsMessage = {
        type: 'chat',
        matchId: created.matchId,
        id: created.id,
        name: created.user.name,
        text: created.text,
        time,
      };

      await safePublishEvent(ballPubSub, wsEvent);

      res.status(201).json({ message: messageDto });
    }),
  );

  return router;
}
