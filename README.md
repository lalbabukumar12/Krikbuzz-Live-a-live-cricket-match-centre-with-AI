# Krikbuzz Live

Real-time AI-powered cricket match centre built as a TypeScript monorepo.

## Workspace Structure

- `apps/api` — Express + WebSocket API with Prisma (PostgreSQL) and Redis
- `apps/web` — React + Vite + Tailwind CSS mobile-first client
- `packages/shared` — Shared TypeScript types and Zod schemas
- `docs/SPEC.md` — Full project specification and architecture decisions

## Prerequisites

- Node.js >= 20 and npm >= 10
- Docker & Docker Compose (or local PostgreSQL 16+ and Redis 7+)

## Quick Start

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables**

   ```bash
   cp .env.example .env
   ```

   Edit `.env` if you want to customize database credentials, admin credentials, or set `GEMINI_API_KEY`.

3. **Start PostgreSQL and Redis**

   ```bash
   docker compose up -d
   ```

4. **Generate Prisma client, run migrations, and seed the database**

   ```bash
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```

5. **Run development servers**

   ```bash
   npm run dev
   ```

   - API: `http://localhost:4000` (`GET /api/health` -> `{"status":"ok"}`)
   - Web: `http://localhost:5173`

## Useful Scripts

- `npm run build` — Build `packages/shared`, `apps/api`, and `apps/web`
- `npm run lint` — Run ESLint across the monorepo
- `npm run typecheck` — Typecheck all workspaces with strict TypeScript
- `npm run test` — Run tests across all workspaces
- `npm run db:generate` — Generate Prisma client
- `npm run db:migrate` — Apply Prisma migrations in development
- `npm run db:seed` — Seed the `demo` match (two 11-player teams) and admin user
