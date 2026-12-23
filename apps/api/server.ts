import 'dotenv/config';
import { openDatabase } from '../../src/db.js';
import { createApp } from './app.js';
import { configuredInterpreter } from './genie/model.js';

const secureCookies = process.env.NODE_ENV === 'production';
const webOrigins = process.env.TWIGGY_WEB_ORIGIN
  ? [new URL(process.env.TWIGGY_WEB_ORIGIN).origin]
  : undefined;
if (secureCookies && (!webOrigins || !webOrigins[0].startsWith('https://'))) {
  throw new Error('Set TWIGGY_WEB_ORIGIN to the HTTPS Genie URL in production.');
}

const trustProxyHops = Number(process.env.TWIGGY_TRUST_PROXY_HOPS ?? 0);
if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops < 0) {
  throw new Error('TWIGGY_TRUST_PROXY_HOPS must be a non-negative integer.');
}

const port = Number(process.env.PORT ?? 3001);
const db = openDatabase();
const server = createApp(db, { secureCookies, webOrigins, trustProxyHops, interpretGenie: configuredInterpreter(process.env) })
  .listen(port, '0.0.0.0', () => console.log(`Twiggy API listening on port ${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => void db.$disconnect()));
}
