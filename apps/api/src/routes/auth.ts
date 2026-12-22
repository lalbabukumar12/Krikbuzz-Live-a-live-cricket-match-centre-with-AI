import { loginSchema, signupSchema, type UserDto } from '@krikbuzz/shared';
import { Prisma, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { getEnv } from '../config/env.js';
import { ConflictError, UnauthorizedError, asyncHandler } from '../lib/errors.js';
import { signAuthToken } from '../lib/jwt.js';
import { prisma } from '../lib/prisma.js';

function toUserDto(user: {
  id: string;
  email: string;
  name: string;
  role: Role;
}): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export function createAuthRouter(): Router {
  const env = getEnv();
  const router = Router();

  const authRateLimiter = rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    limit: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many authentication attempts, please try again later',
        code: 'TOO_MANY_REQUESTS',
      });
    },
  });

  router.post(
    '/signup',
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const input = signupSchema.parse(req.body);
      const normalizedEmail = input.email.toLowerCase();

      const existing = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictError('An account with this email already exists');
      }

      const passwordHash = await bcrypt.hash(input.password, 10);

      let createdUser: {
        id: string;
        email: string;
        name: string;
        role: Role;
      };

      try {
        createdUser = await prisma.user.create({
          data: {
            email: normalizedEmail,
            passwordHash,
            name: input.name,
            role: Role.fan,
          },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
          },
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          throw new ConflictError('An account with this email already exists');
        }
        throw err;
      }

      const user = toUserDto(createdUser);
      const token = signAuthToken(user);

      res.status(201).json({ token, user });
    }),
  );

  router.post(
    '/login',
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const input = loginSchema.parse(req.body);
      const normalizedEmail = input.email.toLowerCase();

      const found = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          passwordHash: true,
        },
      });

      const isPasswordValid = found
        ? await bcrypt.compare(input.password, found.passwordHash)
        : false;

      if (!found || !isPasswordValid) {
        throw new UnauthorizedError('Invalid email or password');
      }

      const user = toUserDto(found);
      const token = signAuthToken(user);

      res.status(200).json({ token, user });
    }),
  );

  return router;
}
