# syntax=docker/dockerfile:1

# ---- Stage 1: build the static bundle -----------------------------------------
FROM node:24.11.1-alpine3.22 AS build
ARG APP_VERSION=dev
WORKDIR /app
COPY scripts ./scripts
COPY public ./public
RUN APP_VERSION="${APP_VERSION}" node scripts/build.js

# ---- Stage 2: serve with unprivileged nginx -----------------------------------
FROM nginxinc/nginx-unprivileged:1.28.0-alpine3.21 AS runtime
# Apply Alpine security fixes released after the base image was built, so Trivy
# (stage 10) does not fail on already-fixed OS CVEs; then drop back to uid 101.
USER root
# hadolint ignore=DL3017,DL3018
RUN apk upgrade --no-cache
COPY --chown=101:101 nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build --chown=101:101 /app/dist /usr/share/nginx/html

# nginx-unprivileged already runs as uid 101; stated explicitly for reviewers/Hadolint
USER 101
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD ["wget", "-qO-", "http://127.0.0.1:8080/healthz"]
