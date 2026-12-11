import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { config } from '../../../config';

/**
 * Hash a plain text password
 */
export const hashPassword = async (plainPassword: string): Promise<string> => {
  return bcrypt.hash(plainPassword, config.bcrypt.saltRounds);
};

/**
 * Compare plain password with hash
 */
export const comparePassword = async (
  plainPassword: string,
  hashedPassword: string
): Promise<boolean> => {
  return bcrypt.compare(plainPassword, hashedPassword);
};

/**
 * Hash a token (refresh / reset) before storing in DB.
 * SHA-256 is used instead of bcrypt because bcrypt only looks at the first
 * 72 bytes, and JWTs of the same user share a long identical prefix.
 */
export const hashToken = async (token: string): Promise<string> => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

/**
 * Compare token with stored hash (constant time)
 */
export const compareToken = async (
  token: string,
  hashedToken: string
): Promise<boolean> => {
  const candidate = Buffer.from(await hashToken(token), 'hex');
  const stored = Buffer.from(hashedToken || '', 'hex');
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
};

/**
 * Generate a random URL-safe token
 */
export const generateRandomToken = (bytes = 32): string =>
  crypto.randomBytes(bytes).toString('hex');
