import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { RequestHandler, Response } from 'express';
import type { PrismaClient } from '../../../src/generated/prisma/client.js';
import { resolveBearerSession } from '../accounts/sessions.js';
import type { OrderClock } from '../commerce/orders.js';
import { createTwiggyTools } from './tools.js';

const maxRequestBodySize = 16 * 1024;

function rejectRequest(response: Response, status: number, code: string, message: string) {
  response.status(status).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message, data: { code } } });
}

export function mcpEndpoint(db: PrismaClient, webOrigins: readonly string[], clock: OrderClock): RequestHandler {
  const origins = new Set(webOrigins);
  return async (request, response) => {
    const origin = request.get('Origin');
    if (origin !== undefined && !origins.has(origin)) {
      return rejectRequest(response, 403, 'ORIGIN_NOT_ALLOWED', 'This request origin is not allowed.');
    }

    try {
      const authorization = request.get('Authorization');
      const session = await resolveBearerSession(db, authorization);
      if (!session) {
        response.setHeader('WWW-Authenticate', authorization === undefined
          ? 'Bearer realm="Twiggy MCP"'
          : 'Bearer realm="Twiggy MCP", error="invalid_token"');
        return rejectRequest(response, 401, 'AUTH_REQUIRED', 'Provide a valid Twiggy bearer token.');
      }

      const handler = createMcpHandler(() => createTwiggyTools(db, session, clock), { maxRequestBodySize });
      try {
        await toNodeHandler(handler, { maxRequestBodySize })(request, response);
      } finally {
        await handler.close();
      }
    } catch (error) {
      console.error('Twiggy MCP request failed', { kind: error instanceof Error ? error.name : 'UnknownError' });
      if (!response.headersSent) rejectRequest(response, 500, 'MCP_UNAVAILABLE', 'Twiggy MCP is unavailable. Try again.');
      else if (!response.writableEnded) response.end();
    }
  };
}
