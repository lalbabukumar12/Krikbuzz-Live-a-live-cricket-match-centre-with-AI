import type { UserDto, UserRole } from '@krikbuzz/shared';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { z } from 'zod';
import { getEnv } from '../config/env.js';

const tokenPayloadSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  role: z.enum(['fan', 'admin']),
});

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
}

export function signAuthToken(user: Pick<UserDto, 'id' | 'email' | 'role'>): string {
  const env = getEnv();
  const payload: AuthTokenPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
  };

  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  };

  return jwt.sign(payload, env.JWT_SECRET, options);
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  const env = getEnv();
  const decoded = jwt.verify(token, env.JWT_SECRET);
  return tokenPayloadSchema.parse(decoded);
}
