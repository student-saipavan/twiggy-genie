import { openDatabase } from '../src/db.js';

const now = new Date();
const retentionCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
const db = openDatabase();

try {
  const [users, sessions] = await db.$transaction([
    db.user.deleteMany({
      where: { email: null, createdAt: { lte: retentionCutoff }, sessions: { none: { expiresAt: { gt: now } } } },
    }),
    db.authSession.deleteMany({ where: { expiresAt: { lte: now } } }),
  ]);
  console.log(`Removed ${users.count} expired eval user(s) and ${sessions.count} expired session(s).`);
} finally {
  await db.$disconnect();
}
