import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { getEnv } from './config/env.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import {
  getRequestHost,
  isOriginAllowed,
  isSameOrigin,
  parseAllowedOrigins,
} from './lib/origins.js';
import { createAdminRouter } from './routes/admin.js';
import { createAskRouter } from './routes/ask.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { healthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { createPushRouter } from './routes/push.js';

const NO_CACHE_FILES = new Set(['index.html', 'sw.js', 'manifest.webmanifest']);

function resolveWebDistDir(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../../../web/dist'),
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), '../web/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

export function createApp(): Express {
  const env = getEnv();
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'", 'ws:', 'wss:', 'https:'],
          manifestSrc: ["'self'"],
          workerSrc: ["'self'"],
        },
      },
    }),
  );
  app.use(compression());

  if (env.NODE_ENV === 'production') {
    app.use('/api', (req, res, next) => {
      const start = Date.now();
      res.on('finish', () => {
        if (req.path === '/health') return;
        console.log(
          JSON.stringify({
            level: 'info',
            type: 'http_request',
            method: req.method,
            path: req.originalUrl,
            status: res.statusCode,
            durationMs: Date.now() - start,
            ip: req.ip,
          }),
        );
      });
      next();
    });
  }

  const allowedOrigins = parseAllowedOrigins(env.CORS_ORIGIN);

  app.use((req, res, next) => {
    const requestHost = getRequestHost(req.headers);
    cors({
      origin: (origin, callback) => {
        if (
          isOriginAllowed(origin, allowedOrigins) ||
          isSameOrigin(origin, requestHost)
        ) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin not allowed by CORS: ${String(origin)}`));
      },
      credentials: true,
    })(req, res, next);
  });
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', healthRouter);
  app.use('/api/auth', createAuthRouter());
  app.use('/api/admin', createAdminRouter());
  app.use('/api/matches', createMatchesRouter());
  app.use('/api/matches', createPredictionsRouter());
  app.use('/api/matches', createChatRouter());
  app.use('/api/matches', createAskRouter());
  app.use('/api/push', createPushRouter());

  // Unknown /api routes must always return JSON 404, never the SPA HTML
  app.use('/api', notFoundHandler);

  const webDistDir = resolveWebDistDir();
  if (webDistDir) {
    app.use(
      express.static(webDistDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const baseName = path.basename(filePath);
          if (NO_CACHE_FILES.has(baseName)) {
            res.setHeader(
              'Cache-Control',
              'no-cache, no-store, must-revalidate',
            );
          } else if (
            filePath.includes(`${path.sep}assets${path.sep}`) ||
            filePath.includes('/assets/')
          ) {
            res.setHeader(
              'Cache-Control',
              'public, max-age=31536000, immutable',
            );
          }
        },
      }),
    );

    const indexHtmlPath = path.join(webDistDir, 'index.html');
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexHtmlPath);
    });
  } else {
    app.use(notFoundHandler);
  }

  app.use(errorHandler);

  return app;
}
