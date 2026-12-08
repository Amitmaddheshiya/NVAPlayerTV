import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import compression from 'compression';
import env from './config/env';
import { errorHandler, notFound } from './middleware/error.middleware';
import { fileAccessAuth } from './middleware/fileAccess.middleware';
import { rateLimit } from './middleware/rateLimit.middleware';
import { maintenanceGuard } from './middleware/maintenance.middleware';
import { getStorageService } from './config/storage';

import authRoutes from './routes/auth.routes';
import deviceRoutes from './routes/device.routes';
import mediaRoutes from './routes/media.routes';
import scheduleRoutes from './routes/schedule.routes';
import groupRoutes from './routes/group.routes';
import userRoutes from './routes/user.routes';
import globalConfigRoutes from './routes/globalConfig.routes';
import dealerRoutes from './routes/dealer.routes';
import dealerLicenseRoutes from './routes/dealerLicense.routes';
import adminLicenseRoutes from './routes/adminLicense.routes';
import auditRoutes from './routes/audit.routes';
import publicActivationRoutes from './routes/publicActivation.routes';
import { serveBranding } from './controllers/branding.controller';

// Express app WITHOUT server listen, socket init or background jobs —
// index.ts wires those up; tests import this directly with supertest.
const app = express();

// Security headers. CSP and CORP are disabled: this is a JSON API + media
// redirect service — the SPA is served separately and media responses must
// stay embeddable/redirectable for the TV app and CDN signed URLs.
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));

app.use(cors({
  origin: [...new Set([
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5174',
    env.FRONTEND_URL,
    ...env.CORS_ORIGINS,
  ])],
  credentials: true,
}));
app.use(compression({ threshold: 1024 }));
// 1mb: measured max stored config is <1KB, but schedule profiles embed full
// config snapshots (up to 20 per device) which can approach the 100kb default.
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Apply rate limiting to all API routes
app.use('/api', rateLimit());

// Maintenance mode: blocks non-admin mutations while GETs and device
// traffic keep flowing (see middleware for the exact rules).
app.use('/api', maintenanceGuard);

// Serve uploaded files with authentication. Local files go through
// express.static (Range-capable); S3 files 302-redirect to a short-lived
// signed URL (S3 presign or CloudFront) so bytes never transit EC2.
const localMediaStatic = express.static(path.join(process.cwd(), 'uploads'));

const serveMediaFile: express.RequestHandler = async (req, res, next) => {
  const storageType = String((req as any).mediaStorageType || '');
  const filePath = String((req as any).mediaFilePath || '');
  if (storageType === 's3' && filePath) {
    try {
      const storage = getStorageService('s3');
      if (storage.getDeliveryUrl) {
        const deliveryUrl = await storage.getDeliveryUrl(filePath);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.redirect(302, deliveryUrl);
      }
    } catch (error) {
      console.error('Media delivery URL error:', error);
      return res.status(502).json({ error: 'Media delivery failed' });
    }
  }
  return localMediaStatic(req, res, next);
};

app.use('/api/media/file', fileAccessAuth, serveMediaFile);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/devices', deviceRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/schedules', scheduleRoutes);
app.use('/api/groups', groupRoutes);
app.use('/api/users', userRoutes);
app.use('/api/config', globalConfigRoutes);
app.use('/api/dealer', dealerRoutes);
app.use('/api/dealer', dealerLicenseRoutes);
app.use('/api/admin', adminLicenseRoutes);
app.use('/api/public/activate', publicActivationRoutes);
app.use('/api/audit-logs', auditRoutes);

// Public branding assets (CMS logos) — no auth so plain <img> tags work.
app.get('/api/branding/:key', serveBranding);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date() });
});

// API health with real DB status — used by the admin dashboard System
// Health card. Public but exposes only readiness booleans, no data.
app.get('/api/health', async (req, res) => {
  const mongoose = (await import('mongoose')).default;
  const state = mongoose.connection.readyState; // 1 = connected
  res.status(state === 1 ? 200 : 503).json({
    status: state === 1 ? 'ok' : 'degraded',
    db: state === 1 ? 'connected' : 'disconnected',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Error handling
app.use(notFound);
app.use(errorHandler);

export default app;
