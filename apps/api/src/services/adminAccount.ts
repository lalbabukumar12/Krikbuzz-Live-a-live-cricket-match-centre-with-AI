import { Role, type PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { getEnv, isAdminSignInConfigured } from '../config/env.js';
import { prisma as sharedPrisma } from '../lib/prisma.js';

const BCRYPT_ROUNDS = 10;

export interface EnsureAdminResult {
  email: string;
  created: boolean;
  updated: boolean;
  skipped: boolean;
}

/**
 * Makes sure the operator-configured admin account (ADMIN_EMAIL /
 * ADMIN_PASSWORD / ADMIN_NAME) exists and can sign in. Safe to call on every
 * boot: the stored hash is only rewritten when the configured password no
 * longer matches.
 */
export async function ensureConfiguredAdmin(
  client: PrismaClient = sharedPrisma,
): Promise<EnsureAdminResult> {
  const env = getEnv();
  const email = env.ADMIN_EMAIL.trim().toLowerCase();

  if (!isAdminSignInConfigured(env)) {
    return { email, created: false, updated: false, skipped: true };
  }

  const existing = await client.user.findUnique({
    where: { email },
    select: { id: true, role: true, name: true, passwordHash: true },
  });

  if (!existing) {
    const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, BCRYPT_ROUNDS);
    await client.user.create({
      data: {
        email,
        name: env.ADMIN_NAME,
        passwordHash,
        role: Role.admin,
      },
    });
    return { email, created: true, updated: false, skipped: false };
  }

  const passwordMatches = await bcrypt.compare(
    env.ADMIN_PASSWORD,
    existing.passwordHash,
  );
  const needsRole = existing.role !== Role.admin;
  const needsName = existing.name !== env.ADMIN_NAME;
  const needsPassword = !passwordMatches;

  if (!needsRole && !needsName && !needsPassword) {
    return { email, created: false, updated: false, skipped: false };
  }

  await client.user.update({
    where: { id: existing.id },
    data: {
      role: Role.admin,
      name: env.ADMIN_NAME,
      ...(needsPassword
        ? { passwordHash: await bcrypt.hash(env.ADMIN_PASSWORD, BCRYPT_ROUNDS) }
        : {}),
    },
  });

  return { email, created: false, updated: true, skipped: false };
}
