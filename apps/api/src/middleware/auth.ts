import type { UserRole } from '@krikbuzz/shared';
import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js';
import { verifyAuthToken } from '../lib/jwt.js';
import { prisma } from '../lib/prisma.js';

interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthenticatedUser;
  }
}

export function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    next(new UnauthorizedError('Missing or invalid authorization header'));
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next(new UnauthorizedError('Missing bearer token'));
    return;
  }

  let userId: string;
  try {
    userId = verifyAuthToken(token).sub;
  } catch {
    next(new UnauthorizedError('Invalid or expired token'));
    return;
  }

  // Role and account state are read from the database on every request so a
  // role change or deleted account takes effect immediately instead of when
  // the JWT expires.
  void prisma.user
    .findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, role: true },
    })
    .then((user) => {
      if (!user) {
        next(new UnauthorizedError('Account no longer exists'));
        return;
      }
      req.user = user;
      next();
    })
    .catch(next);
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new ForbiddenError('Insufficient permissions'));
      return;
    }

    next();
  };
}
