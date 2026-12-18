# One image holds all services; docker-compose picks the command for each.
FROM node:24-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/protocols/package.json packages/protocols/
COPY apps/ingest/package.json apps/ingest/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
ARG API_URL=http://api:4000
# The lab image raises the protocols it is about to exercise from catalogued to enabled, and only
# inside this image: `catalogued` cannot take a device, and `tested` would be a claim the lab has not
# produced yet. Empty by default, so a production build is untouched.
ARG LAB_ENABLE_PROTOCOLS=""
ENV API_URL=$API_URL NEXT_TELEMETRY_DISABLED=1
RUN if [ -n "$LAB_ENABLE_PROTOCOLS" ]; then node scripts/protocols/lab-manifests.mjs --enable "$LAB_ENABLE_PROTOCOLS"; fi
RUN npm run build && npm run build -w @awcit/web

FROM node:24-bookworm-slim
# postgresql-client is for the scripts under scripts/db: the retention job, the deploy preflight and the
# identity report all read the database through psql, and without it they fail inside the image while
# working on the host.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates postgresql-client \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app /app
USER node
