import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export function openDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set DATABASE_URL before connecting to PostgreSQL.');

  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}
