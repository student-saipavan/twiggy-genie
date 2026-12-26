import express from 'express';
import { Prisma, type PrismaClient } from '../../../src/generated/prisma/client.js';
import { accepted, ApiError, apiErrors, authenticated, jsonBody, noStore, requestLimit, requireJson, requireOrigin } from '../http.js';
import { hashPassword, verifyPassword } from './passwords.js';
import {
  accountSelect, accountView, makeSession, resolveBrowserSession, revokeBrowserSession, sessionCookie, webSessionMs,
} from './sessions.js';
import { evalProfileSchema, loginSchema, signupSchema, updateProfileSchema } from './validation.js';

export function accountRoutes(db: PrismaClient, config: { secureCookies: boolean; webOrigins: readonly string[] }) {
  const router = express.Router();
  const checkOrigin = requireOrigin(config.webOrigins);
  const cookieOptions = { httpOnly: true, secure: config.secureCookies, sameSite: 'lax', path: '/' } as const;
  const accountRequestLimit = requestLimit(15 * 60 * 1000, 20);
  const loginRequestLimit = requestLimit(15 * 60 * 1000, 40);
  const evalRequestLimit = requestLimit(10 * 60 * 1000, 120);
  const mcpTokenRequestLimit = requestLimit(15 * 60 * 1000, 20);

  router.use(['/auth', '/profile', '/eval'], noStore);

  router.post('/auth/signup', accountRequestLimit, checkOrigin, requireJson, jsonBody, async (request, response) => {
    const { email, password, profile: { delivery_location, ...profile } } = accepted(signupSchema, request.body);
    const session = makeSession('web');
    const passwordHash = await hashPassword(password);

    try {
      const user = await db.user.create({
        data: {
          email, passwordHash,
          profile: { create: { ...profile, deliveryLat: delivery_location?.lat, deliveryLng: delivery_location?.lng } },
          sessions: { create: session.data },
          activity: { create: { type: 'ACCOUNT_CREATED' } },
        },
        select: accountSelect,
      });
      response.cookie(sessionCookie, session.token, { ...cookieOptions, maxAge: webSessionMs });
      response.status(201).json({ user: accountView(user) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ApiError(409, 'EMAIL_IN_USE', 'This email is already registered. Sign in instead.');
      }
      throw error;
    }
  });

  router.post('/auth/login', loginRequestLimit, checkOrigin, requireJson, jsonBody, async (request, response) => {
    const { email, password } = accepted(loginSchema, request.body);
    const user = await db.user.findUnique({ where: { email }, select: { ...accountSelect, passwordHash: true } });
    if (!(await verifyPassword(password, user?.passwordHash)) || !user) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }

    const session = makeSession('web');
    await db.$transaction([
      db.authSession.create({ data: { ...session.data, userId: user.id } }),
      db.userActivity.create({ data: { userId: user.id, type: 'SIGNED_IN' } }),
    ]);
    response.cookie(sessionCookie, session.token, { ...cookieOptions, maxAge: webSessionMs });
    response.json({ user: accountView(user) });
  });

  router.post('/auth/logout', checkOrigin, requireJson, jsonBody, async (request, response) => {
    await revokeBrowserSession(db, request);
    response.clearCookie(sessionCookie, cookieOptions);
    response.status(204).end();
  });

  router.post('/auth/mcp-token', mcpTokenRequestLimit, checkOrigin, requireJson, jsonBody, async (request, response) => {
    const account = await resolveBrowserSession(db, request);
    if (!account) throw new ApiError(401, 'AUTH_REQUIRED', 'Sign in to create an MCP token.');
    const session = makeSession('mcp');
    await db.$transaction([
      db.authSession.create({ data: { ...session.data, userId: account.user.id } }),
      db.userActivity.create({ data: { userId: account.user.id, type: 'MCP_TOKEN_CREATED' } }),
    ]);
    response.json({ token: session.token, expires_at: session.data.expiresAt.toISOString() });
  });

  router.get('/profile', async (request, response) => {
    response.json({ user: (await authenticated(db, request)).user });
  });

  router.patch('/profile', checkOrigin, requireJson, jsonBody, async (request, response) => {
    const { user } = await authenticated(db, request);
    const { delivery_location, ...fields } = accepted(updateProfileSchema, request.body);
    const addressChanged = (fields.address !== undefined && fields.address !== user.profile.address)
      || (fields.city !== undefined && fields.city !== user.profile.city);
    const previousPin = user.profile.delivery_location;
    const unchangedPin = delivery_location && delivery_location.lat === previousPin?.lat && delivery_location.lng === previousPin?.lng;
    const location = addressChanged && (delivery_location === undefined || unchangedPin) ? null : delivery_location;
    const data = location === undefined ? fields : { ...fields, deliveryLat: location?.lat ?? null, deliveryLng: location?.lng ?? null };
    const [profile] = await db.$transaction([
      db.profile.update({ where: { userId: user.id }, data }),
      ...(user.email ? [db.userActivity.create({ data: { userId: user.id, type: 'PROFILE_UPDATED' } })] : []),
    ]);
    response.json({ user: accountView({ id: user.id, email: user.email, profile }) });
  });

  router.post('/eval/token', evalRequestLimit, checkOrigin, requireJson, jsonBody, async (request, response) => {
    const profile = accepted(evalProfileSchema, request.body);
    const session = makeSession('eval');
    await db.user.create({
      data: { profile: { create: profile }, sessions: { create: session.data } },
      select: { id: true },
    });
    response.json({ token: session.token });
  });

  router.use(apiErrors('ACCOUNT_UNAVAILABLE', 'Account service is unavailable. Try again.'));
  return router;
}
