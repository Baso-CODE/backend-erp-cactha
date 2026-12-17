FROM oven/bun:1.4.5

WORKDIR /app

RUN apt-get update && apt-get install -y \
    python3 \
    make \
    g++ \
    openssl \
    libstdc++-12-dev \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock ./

RUN bun install --frozen-lockfile

# Cache Prisma generation independently of application-only changes.
COPY prisma.config.ts ./
COPY prisma/schema.prisma ./prisma/schema.prisma

RUN DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy" \
    bunx prisma generate

RUN groupadd --system catha \
    && useradd --system \
        --gid catha \
        --create-home \
        --home-dir /home/catha \
        --shell /usr/sbin/nologin \
        catha

# Copy application source last to preserve dependency and Prisma layers.
COPY . .

RUN test ! -e /app/.env \
    && test ! -e /app/.git

ENV NODE_ENV=production
ENV HOME=/home/catha

USER catha

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD ["bun", "scripts/healthcheck.mjs"]

CMD ["bun", "src/index.ts"]