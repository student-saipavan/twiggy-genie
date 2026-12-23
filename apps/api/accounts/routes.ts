import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { ZodType } from 'zod';
import { Prisma, type PrismaClient } from '../../../src/generated/prisma/client.js';
import { hashPassword, verifyPassword } from './passwords.js';
import {
  accountSelect, accountView, makeSession, resolveAccountSession, revokeBrowserSession, sessionCookie, webSessionMs,
} from './sessions.js';
import { evalProfileSchema, loginSchema, signupSchema, updateProfileSchema } from './validation.js';

class AccountError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

function accepted<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields = Object.fromEntries(result.error.issues.map((issue) => [issue.path.join('.') || 'body', issue.message]));
  throw new AccountError(400, 'INVALID_INPUT', 'Check the fields and try again.', fields);
}

function sendError(response: Response, error: AccountError) {
  response.status(error.status).json({
    error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
  });
}

const accountErrors: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) return next(error);
  if (error instanceof AccountError) return sendError(response, error);
  if (error?.type === 'entity.parse.failed') {
    return sendError(response, new AccountError(400, 'INVALID_JSON', 'Send a valid JSON object.'));
  }
  if (error?.type === 'entity.too.large') {
    return sendError(response, new AccountError(413, 'REQUEST_TOO_LARGE', 'Send a JSON body smaller than 8 KB.'));
  }
  if (error?.type === 'encoding.unsupported' || error?.type === 'charset.unsupported') {
    return sendError(response, new AccountError(415, 'JSON_ENCODING_REQUIRED', 'Send uncompressed UTF-8 JSON.'));
  }

  const requestId = randomUUID();
  console.error('Account operation failed', { requestId, kind: error instanceof Error ? error.name : 'UnknownError' });
  response.status(500).json({ error: { code: 'ACCOUNT_UNAVAILABLE', message: 'Account service is unavailable. Try again.', requestId } });
};

function requestLimit(windowMs: number, limit: number) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_request, response) => sendError(response, new AccountError(429, 'RATE_LIMITED', 'Too many requests. Wait before trying again.')),
  });
}

const requireJson: RequestHandler = (request, _response, next) => {
  if (!request.is('application/json')) return next(new AccountError(415, 'JSON_REQUIRED', 'Send Content-Type: application/json.'));
  next();
};

export function accountRoutes(db: PrismaClient, config: { secureCookies: boolean; webOrigins: readonly string[] }) {
  const router = express.Router();
  const origins = new Set(config.webOrigins);
  const cookieOptions = { httpOnly: true, secure: config.secureCookies, sameSite: 'lax', path: '/' } as const;
  const accountRequestLimit = requestLimit(15 * 60 * 1000, 20);
  const loginRequestLimit = requestLimit(15 * 60 * 1000, 40);
  const evalRequestLimit = requestLimit(10 * 60 * 1000, 120);
  const json = express.json({ limit: '8kb', strict: true, inflate: false });

  const checkOrigin: RequestHandler = (request, _response, next) => {
    const origin = request.get('Origin');
    if (origin && !origins.has(origin)) return next(new AccountError(403, 'ORIGIN_NOT_ALLOWED', 'Open Twiggy directly to change your account.'));
    next();
  };

  const noStore: RequestHandler = (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  };

  const authenticated = async (request: express.Request) => {
    const session = await resolveAccountSession(db, request);
    if (!session) throw new AccountError(401, 'AUTH_REQUIRED', 'Sign in or provide a valid bearer token.');
    return session;
  };

  router.use(['/auth', '/profile', '/eval'], noStore);

  router.post('/auth/signup', accountRequestLimit, checkOrigin, requireJson, json, async (request, response) => {
    const { email, password, profile } = accepted(signupSchema, request.body);
    const session = makeSession('web');
    const passwordHash = await hashPassword(password);

    try {
      const user = await db.user.create({
        data: { email, passwordHash, profile: { create: profile }, sessions: { create: session.data } },
        select: accountSelect,
      });
      response.cookie(sessionCookie, session.token, { ...cookieOptions, maxAge: webSessionMs });
      response.status(201).json({ user: accountView(user) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AccountError(409, 'EMAIL_IN_USE', 'This email is already registered. Sign in instead.');
      }
      throw error;
    }
  });

  router.post('/auth/login', loginRequestLimit, checkOrigin, requireJson, json, async (request, response) => {
    const { email, password } = accepted(loginSchema, request.body);
    const user = await db.user.findUnique({ where: { email }, select: { ...accountSelect, passwordHash: true } });
    if (!(await verifyPassword(password, user?.passwordHash)) || !user) {
      throw new AccountError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }

    const session = makeSession('web');
    await db.authSession.create({ data: { ...session.data, userId: user.id } });
    response.cookie(sessionCookie, session.token, { ...cookieOptions, maxAge: webSessionMs });
    response.json({ user: accountView(user) });
  });

  router.post('/auth/logout', checkOrigin, requireJson, json, async (request, response) => {
    await revokeBrowserSession(db, request);
    response.clearCookie(sessionCookie, cookieOptions);
    response.status(204).end();
  });

  router.get('/profile', async (request, response) => {
    response.json({ user: (await authenticated(request)).user });
  });

  router.patch('/profile', checkOrigin, requireJson, json, async (request, response) => {
    const { user } = await authenticated(request);
    const data = accepted(updateProfileSchema, request.body);
    const profile = await db.profile.update({ where: { userId: user.id }, data });
    response.json({ user: accountView({ id: user.id, email: user.email, profile }) });
  });

  router.post('/eval/token', evalRequestLimit, checkOrigin, requireJson, json, async (request, response) => {
    const profile = accepted(evalProfileSchema, request.body);
    const session = makeSession('eval');
    await db.user.create({
      data: { profile: { create: profile }, sessions: { create: session.data } },
      select: { id: true },
    });
    response.json({ token: session.token });
  });

  router.use(accountErrors);
  return router;
}
