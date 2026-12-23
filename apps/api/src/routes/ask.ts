import { askMatchSchema } from '@krikbuzz/shared';
import { Router } from 'express';
import {
  NotFoundError,
  TooManyRequestsError,
  asyncHandler,
} from '../lib/errors.js';
import { chatRateLimiter } from '../lib/rateLimit.js';
import { answerMatchQuestion } from '../services/askService.js';

const ASK_LIMIT = 30;
const ASK_WINDOW_MS = 60_000;

export function createAskRouter(): Router {
  const router = Router();

  router.post(
    '/:id/ask',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }

      const input = askMatchSchema.parse(req.body);
      const rateKey = req.user?.id
        ? `ask:user:${req.user.id}`
        : `ask:ip:${req.ip ?? 'unknown'}`;

      const rate = await chatRateLimiter.consume(
        rateKey,
        ASK_LIMIT,
        ASK_WINDOW_MS,
      );
      if (!rate.allowed) {
        res.set('Retry-After', String(rate.retryAfterSeconds));
        throw new TooManyRequestsError(
          `Too many questions. Try again in ${String(rate.retryAfterSeconds)}s.`,
        );
      }

      const { answer } = await answerMatchQuestion({
        matchId,
        question: input.question,
      });

      res.status(200).json({ answer });
    }),
  );

  return router;
}
