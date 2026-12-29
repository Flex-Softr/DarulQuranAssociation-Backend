import fs from 'fs';
import os from 'os';
import path from 'path';

// Loaded before anything else, so the tests never see the settings in .env.
// The database name is fixed: the tests empty it.
const server = (process.env.TEST_MONGO_SERVER || 'mongodb://127.0.0.1:27017').replace(/\/+$/, '');
Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGO_URI: `${server}/darulquran_automated_tests`,
  JWT_ACCESS_SECRET: 'test-access-secret-test-access-secret',
  JWT_REFRESH_SECRET: 'test-refresh-secret-test-refresh-secret',
  SSLCOMMERZ_STORE_ID: 'test',
  SSLCOMMERZ_STORE_PASSWORD: 'test',
  BASE_URL: 'http://localhost:5999',
  BACKEND_URL: 'http://localhost:5999',
  CORS_ORIGIN: '*',
  UPLOAD_DIR: path.relative(process.cwd(), fs.mkdtempSync(path.join(os.tmpdir(), 'uploads-'))),
  SMTP_HOST: '',
});
