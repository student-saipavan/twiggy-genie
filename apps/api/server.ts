import 'dotenv/config';
import { openDatabase } from '../../src/db.js';
import { createApp } from './app.js';
import { runtimeApiConfig } from './runtime-config.js';

const port = Number(process.env.PORT ?? 3001);
const config = runtimeApiConfig(process.env);
const db = openDatabase();
const server = createApp(db, config)
  .listen(port, '0.0.0.0', () => console.log(`Twiggy API listening on port ${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => void db.$disconnect()));
}
