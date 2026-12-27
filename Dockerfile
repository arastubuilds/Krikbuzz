FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY web/package.json web/

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY server server
COPY web web
RUN pnpm build

FROM base
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --filter @krikbuzz/server
COPY server/migrations server/migrations
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
USER node
WORKDIR /app/server
EXPOSE 4000
# Run node directly, so it gets the stop signal and can finish the ball it is on.
CMD ["node", "dist/index.js"]
