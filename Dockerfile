# syntax=docker/dockerfile:1.7
#
# Ein Image für den ganzen Planner: das Backend liefert die gebaute PWA unter
# derselben Herkunft wie die API aus (FRONTEND_DIR). Beim Start laufen zuerst
# die Migrationen, dann die Anwendung.
#
#   docker build -t planner:local .
#
# Betrieb und Stack: docs/betrieb.md, ops/deploy/docker-compose.yml.

# Node 24 ist LTS und bringt corepack noch mit (Node 26 nicht mehr).
# Debian statt Alpine: argon2 liefert vorgebaute Binärdateien für glibc.
ARG NODE_IMAGE=node:24-trixie-slim

# ─── Bau ──────────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS build

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true
# pnpm-Version aus "packageManager" in package.json.
RUN corepack enable

WORKDIR /src

# Erst nur die Manifeste: solange sich Abhängigkeiten nicht ändern, bleibt
# diese Schicht im Cache und `pnpm install` läuft nicht erneut.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .

# Reihenfolge wie `pnpm build`: shared → backend → frontend.
RUN pnpm --filter @planner/shared build \
 && pnpm --filter @planner/backend build

# Der API-Vertrag (backend/openapi.json → frontend/src/api/schema.d.ts) ist
# nicht eingecheckt und entsteht hier. Der Emitter braucht keine Datenbank;
# die Werte unten erfüllen nur die Konfigurationsprüfung und verlassen diese
# Bau-Stufe nie.
RUN cd backend \
 && DATABASE_URL=postgres://bau:bau@127.0.0.1:1/bau \
    PUBLIC_BASE_URL=http://localhost \
    JWT_ACCESS_SECRET=nur-fuer-den-openapi-export-a \
    JWT_REFRESH_SECRET=nur-fuer-den-openapi-export-b \
    ANTHROPIC_API_KEY= \
    node dist/openapi/emit.js \
 && cd .. \
 && pnpm --filter @planner/frontend api:types \
 && pnpm --filter @planner/frontend build

# Nur Laufzeitabhängigkeiten des Backends (samt @planner/shared mit seinem
# dist/) in ein eigenes Verzeichnis.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @planner/backend deploy --prod --legacy /out \
 && rm -rf /out/src /out/test /out/scripts \
 # TypeORM zieht ts-node samt TypeScript und SWC als optionale Peers mit; zur
 # Laufzeit braucht sie niemand (Migrationen liegen kompiliert vor).
 && rm -rf /out/node_modules/.pnpm/typescript@* /out/node_modules/.pnpm/ts-node@* \
           /out/node_modules/.pnpm/@swc+* /out/node_modules/.pnpm/@types+* \
 # deploy hat backend/dist schon mitkopiert. Eindeutig aus dem Bau übernehmen;
 # ein cp in das bestehende Verzeichnis ergäbe sonst dist/dist.
 && rm -rf /out/dist \
 && cp -r backend/dist /out/dist \
 && cp -r frontend/dist /out/public \
 && find /out/dist \( -name '*.spec.js' -o -name '*.map' \) -delete

# ─── Laufzeit ─────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS runtime

# tini als PID 1: reicht SIGTERM sauber weiter und räumt Zombie-Prozesse ab.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    API_PORT=3000 \
    FRONTEND_DIR=/app/public \
    UPLOAD_DIR=/data/uploads

WORKDIR /app

# Dateien gehören root und sind für den Dienstbenutzer nur lesbar.
COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
COPY --from=build /out/public ./public

RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node

EXPOSE 3000

# Gesund heisst: Datenbank erreichbar UND keine Migration ausstehend.
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.API_PORT||3000)+'/api/v1/health').then(r=>r.json()).then(b=>process.exit(b.status==='ok'&&b.migrations?0:1)).catch(()=>process.exit(1))"]

# Migrationen zuerst; scheitern sie, startet die Anwendung nicht.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "node dist/database/migrate.js && exec node dist/main.js"]
