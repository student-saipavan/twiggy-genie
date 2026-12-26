import { Prisma } from '../src/generated/prisma/client.js';
import { openDatabase } from '../src/db.js';
import { hashPassword } from '../apps/api/accounts/passwords.js';
import { signupSchema } from '../apps/api/accounts/validation.js';

const input = signupSchema.pick({ email: true, password: true }).safeParse({
  email: process.env.TWIGGY_ADMIN_EMAIL,
  password: process.env.TWIGGY_ADMIN_PASSWORD,
});

if (!input.success) {
  console.error('Set TWIGGY_ADMIN_EMAIL and a TWIGGY_ADMIN_PASSWORD of 12–128 characters.');
  process.exitCode = 1;
} else {
  const db = openDatabase();
  try {
    await db.admin.create({ data: { email: input.data.email, passwordHash: await hashPassword(input.data.password) } });
    console.log('Admin account created. Sign in at /admin.');
  } catch (error) {
    const duplicate = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
    console.error(duplicate ? 'An admin account already uses that email.' : 'Could not create the admin. Verify the database connection and migrations.');
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
