# Server Chatara. Kodenya dijalankan langsung sebagai TypeScript, jadi tidak ada langkah build.
FROM node:24-alpine AS deps
RUN npm install --global pnpm@12.31.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --prod --filter "@chatara/server..."

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app/apps/server
COPY --from=deps /app /app
COPY packages/shared/src /app/packages/shared/src
COPY apps/server/drizzle ./drizzle
COPY apps/server/src ./src
USER node
CMD ["node", "src/index.ts"]
