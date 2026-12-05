# One image holds all services; docker-compose picks the command for each.
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY apps/ingest/package.json apps/ingest/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
ARG API_URL=http://api:4000
# Public-application Esri key for the optional Arabic basemap; baked into the web bundle by design.
ARG NEXT_PUBLIC_ESRI_API_KEY=
ENV API_URL=$API_URL NEXT_PUBLIC_ESRI_API_KEY=$NEXT_PUBLIC_ESRI_API_KEY NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm run build -w @awcit/web

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app /app
USER node
