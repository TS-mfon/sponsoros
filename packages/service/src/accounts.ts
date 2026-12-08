import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { MongoServerError } from 'mongodb';
import { z } from 'zod';
import { ServiceError } from './chain.js';
import type { Database } from './database.js';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const signupInput = z.object({ email, password: z.string().min(12).max(128) }).strict();
export const loginInput = signupInput.extend({ password: z.string().min(1).max(128) });

interface AccountRecord {
  _id: string;
  email: string;
  password_salt: string;
  password_hash: string;
  created_at: Date;
}

const keyLength = 32;
const saltLength = 16;
const scryptOptions = { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const accounts = (db: Database) => db.collection<AccountRecord>('accounts');
const profile = ({ _id, email }: Pick<AccountRecord, '_id' | 'email'>) => ({ id: _id, email });

function passwordKey(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keyLength, scryptOptions, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function createAccount(db: Database, input: z.output<typeof signupInput>) {
  const salt = randomBytes(saltLength);
  const hash = await passwordKey(input.password, salt);
  const record: AccountRecord = {
    _id: randomUUID(), email: input.email, password_salt: salt.toString('hex'),
    password_hash: hash.toString('hex'), created_at: new Date(),
  };
  try {
    await accounts(db).insertOne(record);
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    throw new ServiceError(409, 'ACCOUNT_EXISTS', 'An account already uses this email. Sign in to continue.');
  }
  return profile(record);
}

export async function authenticateAccount(db: Database, input: z.output<typeof loginInput>) {
  const record = await accounts(db).findOne({ email: input.email });
  const salt = record ? Buffer.from(record.password_salt, 'hex') : Buffer.alloc(saltLength);
  const expected = record ? Buffer.from(record.password_hash, 'hex') : Buffer.alloc(keyLength);
  const actual = await passwordKey(input.password, salt);
  if (!timingSafeEqual(actual, expected) || !record) {
    throw new ServiceError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.');
  }
  return profile(record);
}

export async function getAccount(db: Database, id: string) {
  const record = await accounts(db).findOne({ _id: id }, { projection: { email: 1 } });
  return record && profile(record);
}
