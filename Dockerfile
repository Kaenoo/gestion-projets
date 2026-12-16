FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
RUN npm install -g prisma@6.12.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/node_modules/@node-rs ./node_modules/@node-rs
COPY prisma ./prisma
COPY --chmod=755 docker/entrypoint.sh ./entrypoint.sh
RUN mkdir -p uploads/avatars && chown -R node:node uploads
USER node
EXPOSE 3000
ENTRYPOINT ["./entrypoint.sh"]
