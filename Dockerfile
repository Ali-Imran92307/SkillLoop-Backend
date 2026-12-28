FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY listings/package.json ./listings/
COPY trust/package.json ./trust/
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY trust/src ./trust/src
COPY listings/src ./listings/src
RUN npm run build && test -f dist/trust/src/batch.js && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY src/*.sql ./src/
COPY listings/schema.sql ./listings/
COPY trust/schema.sql ./trust/
COPY deploy/seed.cjs ./deploy/
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/listings?limit=1').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/src/main.js"]
