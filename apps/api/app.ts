import express from 'express';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { accountRoutes } from './accounts/routes.js';
import { commerceRoutes } from './commerce/routes.js';
import type { OrderClock } from './commerce/orders.js';

type AppConfig = { secureCookies?: boolean; webOrigins?: readonly string[]; trustProxyHops?: number; orderClock?: OrderClock };

export function createApp(db: PrismaClient, config: AppConfig = {}) {
  const app = express();
  const { secureCookies = false, webOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000'], trustProxyHops = 0 } = config;
  app.disable('x-powered-by');
  if (trustProxyHops > 0) app.set('trust proxy', trustProxyHops);
  app.get('/health', (_request, response) => response.json({ status: 'ok' }));
  app.use('/api', accountRoutes(db, { secureCookies, webOrigins }));
  app.use('/api', commerceRoutes(db, webOrigins, config.orderClock));
  return app;
}
