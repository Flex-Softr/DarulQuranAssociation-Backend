import express from 'express';
import 'express-async-errors'; // Must be imported before routes to catch async errors
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import expressMongoSanitize from 'express-mongo-sanitize';
import { corsMiddleware } from './modules/common/middleware/cors.middleware';
import { apiLimiter } from './modules/common/middleware/rate-limit.middleware';
import { errorMiddleware } from './modules/common/middleware/error.middleware';
import { logger } from './modules/common/utils/logger';
import { discardFailedUploads } from './modules/uploads/cleanup';
import routes from './routes';
import { config } from './config';
const app = express();

// Trust proxy - the API runs behind one nginx reverse proxy.
// Trusting exactly one hop lets express-rate-limit see the real client IP (X-Forwarded-For)
// without letting clients spoof it. Override with TRUST_PROXY if the topology differs.
app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : 1);
app.disable('x-powered-by');

// Security middleware
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: config.nodeEnv === 'production' ? undefined : false,
  })
); // Sets various HTTP headers for security
app.use(corsMiddleware); // Dynamic CORS configuration

// Body parsing middleware
app.use(express.json({ limit: '1mb' })); // Parse JSON bodies (files go through multer)
app.use(express.urlencoded({ extended: true, limit: '1mb' })); // Parse URL-encoded bodies
app.use(cookieParser()); // Parse cookies
// Must run AFTER the body parsers, otherwise req.body is not sanitized
app.use(expressMongoSanitize()); // Prevents NoSQL injection attacks

// Rate limiting
// Note: In production with several instances, use a shared (Redis) store
app.use('/api/v1', apiLimiter);

// Health check endpoint
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: config.nodeEnv,
  });
});

// API routes
app.use('/api/v1', discardFailedUploads);
app.use('/api/v1', routes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    status: 'error',
    message: 'Route not found',
  });
});

app.use(errorMiddleware);

export default app;

