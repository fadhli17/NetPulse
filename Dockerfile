FROM oven/bun:1.2-alpine

RUN apk add --no-cache iputils

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN bun install

COPY packages ./packages
COPY apps ./apps
COPY tsconfig.json ./

RUN bun run build

ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATABASE_PATH=/app/data/monitor.db

EXPOSE 3000

CMD ["bun", "dist/api/server.js"]
