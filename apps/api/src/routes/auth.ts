import { loginSchema, signupSchema, type UserDto } from '@krikbuzz/shared';
import { Prisma, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { getEnv, isAdminSignInConfigured } from '../config/env.js';
import {
  ConflictError,
  ForbiddenError,
  ServiceUnavailableError,
  UnauthorizedError,
  asyncHandler,
} from '../lib/errors.js';
import { signAuthToken } from '../lib/jwt.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';

const ADMIN_LOGIN_WINDOW_MS = 15 * 60_000;
const ADMIN_LOGIN_MAX_ATTEMPTS = 10;

// Compared against when an email is unknown so failed lookups cost the same
// time as a wrong password.
const TIMING_GUARD_HASH = bcrypt.hashSync(
  'krikbuzz-timing-guard-not-a-real-account',
  10,
);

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

  const adminLoginRateLimiter = rateLimit({
    windowMs: ADMIN_LOGIN_WINDOW_MS,
    limit: ADMIN_LOGIN_MAX_ATTEMPTS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many admin sign-in attempts, please try again later',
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

      if (normalizedEmail === env.ADMIN_EMAIL.trim().toLowerCase()) {
        throw new ConflictError('This email address is reserved');
      }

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

      const isPasswordValid = await bcrypt.compare(
        input.password,
        found?.passwordHash ?? TIMING_GUARD_HASH,
      );

      if (!found || !isPasswordValid) {
        throw new UnauthorizedError('Invalid email or password');
      }

      if (found.role === Role.admin && !isAdminSignInConfigured(env)) {
        throw new ServiceUnavailableError(
          'Admin sign-in is disabled until ADMIN_PASSWORD is set to a strong secret',
          'ADMIN_SIGN_IN_DISABLED',
        );
      }

      const user = toUserDto(found);
      const token = signAuthToken(user);

      res.status(200).json({ token, user });
    }),
  );

  router.post(
    '/admin/login',
    adminLoginRateLimiter,
    asyncHandler(async (req, res) => {
      if (!isAdminSignInConfigured(env)) {
        throw new ServiceUnavailableError(
          'Admin sign-in is disabled until ADMIN_PASSWORD is set to a strong secret',
          'ADMIN_SIGN_IN_DISABLED',
        );
      }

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

      const isPasswordValid = await bcrypt.compare(
        input.password,
        found?.passwordHash ?? TIMING_GUARD_HASH,
      );

      if (!found || !isPasswordValid) {
        throw new UnauthorizedError('Invalid email or password');
      }

      if (found.role !== Role.admin) {
        throw new ForbiddenError('This account does not have admin access');
      }

      const user = toUserDto(found);
      const token = signAuthToken(user);

      res.status(200).json({ token, user });
    }),
  );

  router.get('/me', requireAuth, (req, res) => {
    if (!req.user) {
      res.status(401).json({
        error: 'Authentication required',
        code: 'UNAUTHORIZED',
      });
      return;
    }

    const user: UserDto = {
      id: req.user.id,
      email: req.user.email,
      name: req.user.name,
      role: req.user.role,
    };
    res.status(200).json({ user });
  });

  return router;
}
