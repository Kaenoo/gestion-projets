FROM node:26-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
  && apt-get upgrade -y --no-install-recommends \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000

# Outil Prisma CLI minimal pour exécuter `prisma migrate deploy` au démarrage,
# puis suppression de npm/yarn/corepack (surface d'attaque réduite et 0 CVE node-tar).
RUN npm install -g prisma@6.12.0 \
  && npm cache clean --force \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
            /usr/local/lib/node_modules/corepack /usr/local/bin/corepack \
            /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Utilisateur dédié non-root `nextjs` (sans shell interactif, UID 1000 conservé pour compatibilité volume).
RUN groupmod -n nodejs node \
  && usermod -l nextjs -d /home/nextjs -m -s /usr/sbin/nologin node

COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/node_modules/@node-rs ./node_modules/@node-rs
COPY prisma ./prisma
COPY --chmod=755 docker/entrypoint.sh ./entrypoint.sh

RUN mkdir -p uploads/avatars uploads/tasks \
  && chown -R nextjs:nodejs uploads

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["./entrypoint.sh"]
