import { config } from '../../../config';

/**
 * Simple console logger (picked up by the container/PM2 logs).
 * Never pass passwords, tokens or full request bodies to it.
 */
const ts = () => new Date().toISOString();

export const logger = {
  info: (message: string, ...args: unknown[]): void => {
    console.log(`${ts()} [INFO] ${message}`, ...args);
  },
  warn: (message: string, ...args: unknown[]): void => {
    console.warn(`${ts()} [WARN] ${message}`, ...args);
  },
  error: (message: string, ...args: unknown[]): void => {
    console.error(`${ts()} [ERROR] ${message}`, ...args);
  },
  debug: (message: string, ...args: unknown[]): void => {
    if (config.nodeEnv === 'development') {
      console.debug(`${ts()} [DEBUG] ${message}`, ...args);
    }
  },
};
