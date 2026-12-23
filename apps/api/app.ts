import express from 'express';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { accountRoutes } from './accounts/routes.js';
import { commerceRoutes } from './commerce/routes.js';
import type { OrderClock } from './commerce/orders.js';
import type { GenieInterpreter } from './genie/model.js';
import { genieRoutes } from './genie/routes.js';
import { noStore } from './http.js';
import { mcpEndpoint } from './mcp/endpoint.js';

type AppConfig = {
  secureCookies?: boolean; webOrigins?: readonly string[]; trustProxyHops?: number;
  orderClock?: OrderClock; interpretGenie?: GenieInterpreter;
};

export function createApp(db: PrismaClient, config: AppConfig = {}) {
  const app = express();
  const { secureCookies = false, webOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000'], trustProxyHops = 0,
    orderClock = () => new Date() } = config;
  app.disable('x-powered-by');
  if (trustProxyHops > 0) app.set('trust proxy', trustProxyHops);
  app.get('/health', (_request, response) => response.json({ status: 'ok' }));
  app.all('/mcp', noStore, mcpEndpoint(db, webOrigins, orderClock));
  app.use('/api/genie', genieRoutes(db, { webOrigins, clock: orderClock, interpret: config.interpretGenie }));
  app.use('/api', accountRoutes(db, { secureCookies, webOrigins }));
  app.use('/api', commerceRoutes(db, webOrigins, orderClock));
  return app;
}
