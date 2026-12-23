import 'dotenv/config';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { NextServer, NextServerOptions } from 'next/dist/server/next.js';
import { openDatabase } from '../src/db.js';
import { createApp } from './api/app.js';
import { runtimeApiConfig } from './api/runtime-config.js';

const port = Number(process.env.PORT ?? 3000);
const hostname = '0.0.0.0';
const config = runtimeApiConfig(process.env, true);
const createNextServer = createRequire(import.meta.url)('next') as (options: NextServerOptions) => Pick<
  NextServer, 'prepare' | 'getRequestHandler' | 'close'
>;
const web = createNextServer({ dev: false, dir: fileURLToPath(new URL('./web', import.meta.url)), hostname, port });
await web.prepare();

const db = openDatabase();
const app = createApp(db, config);
const renderPage = web.getRequestHandler();
app.use('/api', (_request, response) => response.status(404).json({
  error: { code: 'NOT_FOUND', message: 'That API route does not exist.' },
}));
app.use((request, response) => renderPage(request, response));

const server = app.listen(port, hostname, () => console.log(`Twiggy Genie listening on port ${port}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => void Promise.allSettled([db.$disconnect(), web.close()]));
  });
}
