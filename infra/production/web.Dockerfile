# Versi web Chatara, disajikan oleh Caddy yang juga mengurus HTTPS.
FROM node:24-alpine AS build
RUN npm install --global pnpm@12.31.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/client-core/package.json packages/client-core/
COPY packages/crypto/package.json packages/crypto/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter "@chatara/web..."
COPY packages packages
COPY assets/logo assets/logo
COPY apps/web apps/web
# Isi halaman privasi dan syarat layanan
ARG VITE_OPERATOR VITE_CONTACT VITE_LEGAL_DATE VITE_SERVER_COUNTRY VITE_SMS_SERVICE
RUN pnpm --filter @chatara/web build

FROM caddy:2-alpine
COPY infra/production/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
