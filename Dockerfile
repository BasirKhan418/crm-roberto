# syntax=docker/dockerfile:1
# ROBY HUB production image (docs/deployment/DEPLOYMENT.md §5.3). One image runs the web app, the five workers and the
# cron scheduler (docker-compose.example.yml picks the command). The build needs NO secret: runtime configuration
# comes from the environment. NEXT_PUBLIC_* values are inlined into the browser bundle, so they are build args.

ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_APP_URL=""
ARG NEXT_PUBLIC_SITE_URL=""
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY=""
ARG NEXT_PUBLIC_ENABLE_SW=""
# Build stamp (client report 18 Dec 2026): the image has no .git, so pass the commit, e.g.
#   docker build --build-arg BUILD_ID=$(git rev-parse --short=8 HEAD) .
# It is shown in the app's sidebar and in GET /api/health ("dev" when omitted).
ARG BUILD_ID=""
ENV BUILD_ID=$BUILD_ID
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_VAPID_PUBLIC_KEY=$NEXT_PUBLIC_VAPID_PUBLIC_KEY \
    NEXT_PUBLIC_ENABLE_SW=$NEXT_PUBLIC_ENABLE_SW
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build && rm -rf .next/cache

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app
# The workers and the scheduler log the same build id at start.
ARG BUILD_ID=""
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    BUILD_ID=$BUILD_ID
# Non-root user. The workers run TypeScript sources through tsx, so the sources and node_modules (incl. dev tools)
# ship in the image; tests, docs and env files are excluded by .dockerignore.
RUN groupadd --system --gid 1001 roby && useradd --system --uid 1001 --gid roby --home-dir /app roby
COPY --from=build --chown=roby:roby /app /app
# OCR language data (tender scans, expense receipts) is read from the working directory, the pdf.js worker from
# public/vendor: fail the build if either is missing.
RUN test -f /app/eng.traineddata && test -f /app/fra.traineddata && test -f /app/public/vendor/pdf.worker.min.mjs
USER roby
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "exec node_modules/.bin/next start --port ${PORT} --keepAliveTimeout 65000"]
