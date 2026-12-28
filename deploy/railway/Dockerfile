FROM node:22-bookworm-slim AS api
WORKDIR /app
COPY backend/ ./
RUN npm ci --no-audit --no-fund && npm run build && npm prune --omit=dev --no-audit --no-fund
FROM node:22-bookworm-slim AS web
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 SKILLLOOP_STANDALONE=1
ARG NEXT_PUBLIC_TEST_MAIL=1
ENV NEXT_PUBLIC_TEST_MAIL=$NEXT_PUBLIC_TEST_MAIL
COPY frontend/ ./
RUN npm ci --no-audit --no-fund && npm run build
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /api
COPY --from=api /app/ ./
COPY --from=web --chown=node:node /app/.next/standalone /web/
COPY --from=web --chown=node:node /app/.next/static /web/.next/static/
COPY launch.cjs ./
USER node
EXPOSE 8080
CMD ["node","launch.cjs"]
