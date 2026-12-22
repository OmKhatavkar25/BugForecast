# Build context is the repository root:  docker build -f server/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json server/tsconfig.build.json ./
COPY server/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
# git is the only extra runtime dependency: repositories are mined with the Git CLI.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 10001 --create-home --shell /usr/sbin/nologin app \
 && mkdir -p /workspace && chown 10001:10001 /workspace
ENV NODE_ENV=production
WORKDIR /app
# The compiled server resolves ../../../ml/artifacts, ../../../shared and ../../../fixtures relative to dist/config.
COPY --from=build /app/server/node_modules ./server/node_modules
COPY --from=build /app/server/dist ./server/dist
COPY server/package.json ./server/package.json
COPY shared ./shared
COPY ml/artifacts/model.onnx ml/artifacts/metadata.json ml/artifacts/evaluation.json ./ml/artifacts/
COPY fixtures ./fixtures
USER 10001
WORKDIR /app/server
EXPOSE 5000
CMD ["node", "dist/index.js"]
