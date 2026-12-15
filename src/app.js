// Builds the Express app: middleware first, then routes, then the error handler.
// server.js starts it; the tests start it on a random port.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import apiRoutes from './routes/index.js';
import { loadUser } from './middleware/auth.js';
import { requestLogger } from './middleware/logger.js';
import { apiNotFound, errorHandler } from './middleware/errorHandler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Render runs the app behind a proxy (needed for https links)

  // 1. Third-party middleware: security headers
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
        },
      },
    }),
  );
  // 2. Built-in middleware: JSON bodies
  app.use(express.json({ limit: '6mb' })); // room for a payment-proof screenshot (checked to 2.5 MB) or two QR pictures (1.5 MB each)
  app.use(cookieParser());
  // 3. Custom middleware: who is logged in, and a request log
  app.use(loadUser);
  app.use(requestLogger);

  // 4. Routes
  app.use('/api', apiRoutes);
  app.use('/api', apiNotFound);
  app.use(express.static(publicDir, { extensions: ['html'] }));
  app.get('/architecture', (req, res) => res.sendFile(path.join(publicDir, 'architecture.html')));

  // 5. Error-handling middleware (always last)
  app.use(errorHandler);
  return app;
}
