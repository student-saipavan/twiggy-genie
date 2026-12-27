import express from 'express';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { accountRoutes } from './accounts/routes.js';
import { adminRoutes } from './admin/routes.js';
import { commerceRoutes } from './commerce/routes.js';
import type { OrderClock } from './commerce/orders.js';
import type { GenieInterpreter } from './genie/model.js';
import { genieRoutes } from './genie/routes.js';
import { createWeatherLookup, type WeatherForCity } from './genie/weather.js';
import { groupRoutes } from './groups/routes.js';
import { noStore } from './http.js';
import { mcpEndpoint } from './mcp/endpoint.js';

type AppConfig = {
  secureCookies?: boolean; webOrigins?: readonly string[]; trustProxyHops?: number;
  orderClock?: OrderClock; interpretGenie?: GenieInterpreter; weatherForCity?: WeatherForCity;
};

export function createApp(db: PrismaClient, config: AppConfig = {}) {
  const app = express();
  const { secureCookies = false, webOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000'], trustProxyHops = 0,
    orderClock = () => new Date() } = config;
  app.disable('x-powered-by');
  if (trustProxyHops > 0) app.set('trust proxy', trustProxyHops);
  app.get('/health', noStore, async (_request, response) => {
    try {
      await db.$queryRaw`SELECT 1`;
      response.json({ status: 'ok' });
    } catch {
      response.status(503).json({ status: 'unavailable' });
    }
  });
  app.all('/mcp', noStore, mcpEndpoint(db, webOrigins, orderClock));
  app.use('/api/admin', adminRoutes(db, { secureCookies, webOrigins, clock: orderClock }));
  app.use('/api/genie', genieRoutes(db, {
    webOrigins, clock: orderClock, interpret: config.interpretGenie,
    weatherForCity: config.weatherForCity ?? createWeatherLookup(),
  }));
  app.use('/api/groups', groupRoutes(db, webOrigins, orderClock));
  app.use('/api', accountRoutes(db, { secureCookies, webOrigins }));
  app.use('/api', commerceRoutes(db, webOrigins, orderClock));
  return app;
}
