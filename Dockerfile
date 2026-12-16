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

COPY . .

RUN DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy" \
    bunx prisma generate

RUN groupadd --system catha \
    && useradd --system \
        --gid catha \
        --create-home \
        --home-dir /home/catha \
        --shell /usr/sbin/nologin \
        catha

RUN test ! -e /app/.env \
    && test ! -e /app/.git

ENV NODE_ENV=production
ENV HOME=/home/catha

USER catha

EXPOSE 8000

CMD ["bun", "src/index.ts"]