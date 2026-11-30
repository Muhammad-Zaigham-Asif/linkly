# syntax=docker/dockerfile:1

# ---- Stage 1: install production dependencies only ----------------------------
FROM node:24.11.1-alpine3.22 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

# ---- Stage 2: minimal runtime image -------------------------------------------
FROM node:24.11.1-alpine3.22 AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app

# npm/yarn are not needed at runtime; removing them shrinks the attack surface
# (and the number of findings Trivy has to report).
# Also pull in Alpine security fixes released after the base image was built,
# so Trivy (stage 10) does not fail on already-fixed OS CVEs.
# hadolint ignore=DL3017,DL3018
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
    /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src

# Built-in non-root user (uid 1000) from the official Node image
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
    CMD ["wget", "-qO-", "http://127.0.0.1:3000/api/health"]

CMD ["node", "src/index.js"]
