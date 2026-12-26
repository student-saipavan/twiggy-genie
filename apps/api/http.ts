import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { ZodType } from 'zod';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { resolveAccountSession } from './accounts/sessions.js';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields?: Record<string, string>) {
    super(message);
  }
}

export function accepted<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields = Object.fromEntries(result.error.issues.map((issue) => [issue.path.join('.') || 'body', issue.message]));
  throw new ApiError(400, 'INVALID_INPUT', 'Check the fields and try again.', fields);
}

export function sendError(response: Response, error: ApiError) {
  response.status(error.status).json({
    error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
  });
}

export function requestLimit(windowMs: number, limit: number) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_request, response) => sendError(response, new ApiError(429, 'RATE_LIMITED', 'Too many requests. Wait before trying again.')),
  });
}

export function apiErrors(unavailableCode: string, unavailableMessage: string): ErrorRequestHandler {
  return (error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof ApiError) return sendError(response, error);
    if (error?.type === 'entity.parse.failed') {
      return sendError(response, new ApiError(400, 'INVALID_JSON', 'Send a valid JSON object.'));
    }
    if (error?.type === 'entity.too.large') {
      return sendError(response, new ApiError(413, 'REQUEST_TOO_LARGE', 'Send a JSON body smaller than 8 KB.'));
    }
    if (error?.type === 'encoding.unsupported' || error?.type === 'charset.unsupported') {
      return sendError(response, new ApiError(415, 'JSON_ENCODING_REQUIRED', 'Send uncompressed UTF-8 JSON.'));
    }

    const requestId = randomUUID();
    const databaseCode = typeof error?.code === 'string' && /^P\d{4}$/.test(error.code) ? error.code : undefined;
    console.error('Twiggy API operation failed', { requestId, kind: error instanceof Error ? error.name : 'UnknownError', databaseCode });
    response.status(500).json({ error: { code: unavailableCode, message: unavailableMessage, requestId } });
  };
}

export const requireJson: RequestHandler = (request, _response, next) => {
  if (!request.is('application/json')) return next(new ApiError(415, 'JSON_REQUIRED', 'Send Content-Type: application/json.'));
  next();
};

export const jsonBody = express.json({ limit: '8kb', strict: true, inflate: false });

export function requireOrigin(webOrigins: readonly string[]): RequestHandler {
  const origins = new Set(webOrigins);
  return (request, _response, next) => {
    const origin = request.get('Origin');
    if (origin && !origins.has(origin)) return next(new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'Open Twiggy directly to make this change.'));
    next();
  };
}

export const noStore: RequestHandler = (_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store');
  next();
};

export async function authenticated(db: PrismaClient, request: express.Request) {
  const session = await resolveAccountSession(db, request);
  if (!session) throw new ApiError(401, 'AUTH_REQUIRED', 'Sign in or provide a valid bearer token.');
  return session;
}
