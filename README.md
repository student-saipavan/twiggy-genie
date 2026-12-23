# Twiggy Genie

Twiggy Genie is a food ordering project for India AI Open. This first milestone sets up the Next.js frontend, Express API, and PostgreSQL catalogue. Ordering and login are still in development.

## Run locally

Use Node.js 22.12+ in the 22.x line, or Node.js 24+. Run the commands from the repository root. Copy `.env.example` to `.env`. To use the included local PostgreSQL database, start Docker before running Compose. For an existing PostgreSQL database, set `DATABASE_URL` in `.env` and skip Compose. Prisma migrations can also use `DIRECT_DATABASE_URL` if the application URL goes through a pooler.

```sh
npm ci
docker compose up -d --wait postgres
npm run db:generate
npm run db:migrate
npm run db:seed
```

Run `npm run dev:web` and `npm run dev:api` in separate terminals. Genie opens at `http://localhost:3000`. The API health check is at `http://localhost:3001/health`.

The seed command downloads the official archive, checks its structure and original IDs, and imports 120 restaurants and 3,000 dishes in one transaction. Running it again inserts only missing IDs. It also validates the 40 sample intents for later use by the eval runner. Set `TWIGGY_DATASET_ZIP` to a downloaded archive path to seed without downloading it again.

See [dataset notes](docs/dataset.md) for fields, availability, and expected eval outcomes.
