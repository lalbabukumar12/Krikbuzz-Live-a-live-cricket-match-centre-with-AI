FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

RUN npm ci --ignore-scripts

COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web

RUN npm run db:generate
RUN npm run build --workspace=@krikbuzz/shared && npm run build --workspace=@krikbuzz/api && npm run build --workspace=@krikbuzz/web

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup -S krikbuzz && adduser -S krikbuzz -G krikbuzz

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/packages/shared ./packages/shared
COPY --from=builder /app/apps/api ./apps/api
COPY --from=builder /app/apps/web/dist ./apps/web/dist

RUN chown -R krikbuzz:krikbuzz /app
USER krikbuzz

EXPOSE 4000

CMD ["sh", "-c", "if [ -n \"$RENDER_EXTERNAL_URL\" ]; then export CORS_ORIGIN=\"$RENDER_EXTERNAL_URL\"; fi; npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma && node apps/api/dist/index.js"]
