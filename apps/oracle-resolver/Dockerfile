# Build from repository root:
#   docker build -f apps/oracle-resolver/Dockerfile -t predict-pulse-resolver .
FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/oracle-resolver/package.json apps/oracle-resolver/package.json
COPY apps/web/package.json apps/web/package.json

RUN npm ci

COPY packages/shared packages/shared
COPY apps/oracle-resolver apps/oracle-resolver

RUN npm run build:shared && npm run build:resolver

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/oracle-resolver/package.json ./apps/oracle-resolver/package.json
COPY --from=builder /app/apps/oracle-resolver/dist ./apps/oracle-resolver/dist
COPY --from=builder /app/apps/oracle-resolver/data ./apps/oracle-resolver/data

EXPOSE 8787
CMD ["node", "apps/oracle-resolver/dist/src/index.js"]
