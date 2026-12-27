# NostrFace relay + Gitea coordinator for StartOS.
# Builds the upstream NostrFace core library and relay (pinned commit), then
# the coordinator (gateway + Gitea sync) on top of them. Pure JavaScript: no
# native addons, no BitTorrent engine (this app never seeds, by design).

FROM node:22-bookworm-slim AS build
ARG NOSTRFACE_REPO=https://github.com/nostrface/nostrface
ARG NOSTRFACE_COMMIT=a7e0fff6c9c33f985b74e42a9088ab34f7be016e
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable && corepack prepare pnpm@10.34.10 --activate

WORKDIR /opt/nf
RUN git clone "$NOSTRFACE_REPO" upstream \
    && git -C upstream checkout "$NOSTRFACE_COMMIT" \
    && rm -rf upstream/.git

WORKDIR /opt/nf/upstream
# Build with dev dependencies, then reinstall production-only ones.
# (`pnpm prune --prod` drops the core library's runtime deps, so don't use it.)
ENV CI=true
RUN pnpm install --frozen-lockfile --ignore-scripts \
        --filter @nostrface/core --filter @nostrface/relay \
    && pnpm --filter @nostrface/core --filter @nostrface/relay build \
    && rm -rf node_modules packages/*/node_modules server/*/node_modules apps/*/node_modules \
    && pnpm install --prod --frozen-lockfile --ignore-scripts \
        --filter @nostrface/core --filter @nostrface/relay

WORKDIR /opt/nf/coordinator
COPY coordinator/package.json coordinator/package-lock.json ./
COPY coordinator/src ./src
COPY coordinator/test ./test
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm test

FROM node:22-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/nf /opt/nf
RUN ln -s /opt/nf/coordinator/src/main.js /usr/local/bin/coordinator \
    && ln -s /opt/nf/upstream/server/relay/dist/index.js /usr/local/bin/nf-relay \
    && chmod +x /opt/nf/coordinator/src/main.js /opt/nf/upstream/server/relay/dist/index.js \
    && mkdir -p /data
ENV NODE_ENV=production
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["coordinator", "gateway"]
