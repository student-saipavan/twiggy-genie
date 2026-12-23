import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

const parameters = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const keyBytes = 64;
const saltBytes = 16;
const version = 'scrypt-v1';
const dummySalt = randomBytes(saltBytes);
const dummyKey = randomBytes(keyBytes);

export async function hashPassword(password: string) {
  const salt = randomBytes(saltBytes);
  const key = await derive(password, salt, keyBytes, parameters);
  return `${version}:${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string | null | undefined) {
  const [algorithm, salt, key] = storedHash?.split(':', 3) ?? [];
  const validHash = algorithm === version && /^[a-f0-9]{32}$/.test(salt) && /^[a-f0-9]{128}$/.test(key);
  const expected = validHash ? Buffer.from(key, 'hex') : dummyKey;
  const actual = await derive(password, validHash ? Buffer.from(salt, 'hex') : dummySalt, keyBytes, parameters);
  return timingSafeEqual(actual, expected) && validHash;
}
