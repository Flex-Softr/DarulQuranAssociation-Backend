import crypto from 'crypto';
import { config } from '../../../config';

/**
 * AES-256-GCM encryption for secrets stored in the database (gateway passwords).
 * The key is derived from PAYMENT_ENCRYPTION_KEY, or JWT_ACCESS_SECRET when that is not set.
 * If the key changes, stored secrets can no longer be read and must be entered again.
 */
const key = Buffer.from(
  crypto.hkdfSync('sha256', config.paymentEncryptionKey, 'darulquran', 'payment-gateway-secrets', 32)
);

export const encryptSecret = (plain: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64')))
    .join(':');
};

/** Returns null when the value was tampered with or encrypted with another key */
export const decryptSecret = (value: string): string | null => {
  try {
    const [version, iv, tag, data] = value.split(':');
    if (version !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), { authTagLength: 16 });
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
};
