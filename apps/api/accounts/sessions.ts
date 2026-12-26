import { createHash, randomBytes } from 'node:crypto';
import type { Request } from 'express';
import type { Prisma, PrismaClient, SessionKind } from '../../../src/generated/prisma/client.js';
import { cities, type AccountView } from '../../../src/profile-options.js';

export const sessionCookie = 'twiggy_session';
export const webSessionMs = 7 * 24 * 60 * 60 * 1000;
const bearerSessionMs = 6 * 60 * 60 * 1000;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export const accountSelect = {
  id: true,
  email: true,
  profile: { select: { address: true, city: true, diet: true, allergens: true, budget: true, deliveryLat: true, deliveryLng: true } },
} satisfies Prisma.UserSelect;

type AccountRow = Prisma.UserGetPayload<{ select: typeof accountSelect }>;
export type AccountSession = { kind: SessionKind; user: AccountView };

export function accountView(user: AccountRow): AccountView {
  const { profile } = user;
  const city = cities.find((name) => name === profile?.city);
  if (!profile || !city) throw new Error('Account is missing a valid profile.');
  const { address, diet, allergens, budget, deliveryLat, deliveryLng } = profile;
  const location = deliveryLat !== null && deliveryLng !== null ? { delivery_location: { lat: deliveryLat, lng: deliveryLng } } : {};
  return { id: user.id, email: user.email, profile: { address, city, diet, allergens, budget, ...location } };
}

export const hashSessionToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function createSessionToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashSessionToken(token) };
}

export function makeSession(kind: SessionKind, now = Date.now()) {
  const { token, tokenHash } = createSessionToken();
  return {
    token,
    data: { tokenHash, kind, expiresAt: new Date(now + (kind === 'web' ? webSessionMs : bearerSessionMs)) },
  };
}

export function readSessionCookie(request: Request, name: string) {
  const entry = request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  const token = entry?.slice(name.length + 1);
  return token && tokenPattern.test(token) ? token : undefined;
}

export function accountMcpAuthorization(request: Request) {
  const token = readSessionCookie(request, sessionCookie);
  return request.headers.authorization ?? (token ? `Bearer ${token}` : undefined);
}

async function lookupSession(db: PrismaClient, token?: string, kind?: SessionKind): Promise<AccountSession | null> {
  if (!token || !tokenPattern.test(token)) return null;

  const session = await db.authSession.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    select: { kind: true, expiresAt: true, user: { select: accountSelect } },
  });
  if (!session || session.expiresAt <= new Date() || (kind && session.kind !== kind)) return null;
  return { kind: session.kind, user: accountView(session.user) };
}

export function resolveBearerSession(db: PrismaClient, authorization?: string) {
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
  return lookupSession(db, token);
}

export function resolveBrowserSession(db: PrismaClient, request: Request) {
  return lookupSession(db, readSessionCookie(request, sessionCookie), 'web');
}

export async function resolveAccountSession(db: PrismaClient, request: Request) {
  if (request.headers.authorization === undefined) return resolveBrowserSession(db, request);
  const session = await resolveBearerSession(db, request.headers.authorization);
  return session?.kind === 'mcp' ? null : session;
}

export async function revokeBrowserSession(db: PrismaClient, request: Request) {
  const token = readSessionCookie(request, sessionCookie);
  if (!token) return;
  const where = { tokenHash: hashSessionToken(token), kind: 'web' as const };
  await db.$transaction(async (tx) => {
    const session = await tx.authSession.findUnique({ where, select: { userId: true, expiresAt: true } });
    if (!session) return;
    const removed = await tx.authSession.deleteMany({ where });
    if (removed.count && session.expiresAt > new Date()) {
      await tx.userActivity.create({ data: { userId: session.userId, type: 'SIGNED_OUT' } });
    }
  });
}
