# Targets: "web" (UI and API, no container access) and "services" (worker, gateway, migrations).
# Shared, so that Prisma's migration engine is downloaded for the OpenSSL version it will run with.
FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
USER node
EXPOSE 3000
CMD ["node", "server.js"]

FROM base AS services
ENV NODE_ENV=production
# Only the command-line client. The worker talks to the host's Docker through its socket.
COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json prisma.config.ts ./
COPY prisma ./prisma
COPY starters ./starters
COPY src ./src
COPY --from=build /app/src/generated ./src/generated
USER node
CMD ["node", "--import", "tsx", "src/gateway/index.ts"]
