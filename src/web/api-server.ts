import express, { Application } from 'express';
import cors from 'cors';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../config/config.js';
import { errorHandler } from './middleware/error-handler.js';

// Import routes
import { createNofoRouter } from './routes/nofo.js';
import { createDocsRouter } from './routes/docs.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Create and configure Express application
 */
export function createApp(): Application {
  const app = express();

  // On Vercel the app sits behind its proxy: trust the first hop so the rate limiters see the caller's address.
  if (process.env.VERCEL) app.set('trust proxy', 1);

  // Middleware
  app.use(cors({
    origin: process.env.CORS_ORIGINS?.split(',') || '*',
    credentials: true,
  }));
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Logging middleware
  app.use((req, res, next) => {
    logger.info(`${req.method} ${req.path}`);
    next();
  });

  // Serve static files from public directory
  const publicPath = join(__dirname, '../../public');
  app.use(express.static(publicPath));
  logger.info(`Serving static files from ${publicPath}`);

  // Project documentation (README.md, CLAUDE.md and the markdown files in docs/), read-only.
  app.use('/docs', createDocsRouter());

  // Find grants and Assess: reads locally ingested packages and calls the language model; has its own rate limits.
  app.use('/api/nofo', createNofoRouter());

  // Error handling middleware (must be last)
  app.use(errorHandler);

  // 404 handler for undefined routes
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: `Route ${req.method} ${req.path} not found`,
      code: 'NOT_FOUND',
    });
  });

  return app;
}

/**
 * Start the Express server
 */
export function startServer(port: number = 3000): void {
  const app = createApp();

  app.listen(port, () => {
    logger.info(`GrantFlow running on http://localhost:${port}`);
    logger.info(`API endpoints: http://localhost:${port}/api/nofo/*`);
    logger.info(`Web interface: http://localhost:${port}/`);
  });
}
