import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import env from '../config/env';
import GlobalConfig from '../models/GlobalConfig';

/**
 * Maintenance mode guard — mounted on /api before the routers.
 *
 * When GlobalConfig.maintenanceMode is ON:
 *  - GET/HEAD/OPTIONS always pass (dashboards stay readable, players keep
 *    polling config/heartbeat).
 *  - /api/auth/* passes through — the login controller itself rejects
 *    non-admin logins with the maintenance message.
 *  - Device tokens (role 'device') pass — screens must keep working.
 *  - Admin tokens pass — admins need full access to disable maintenance.
 *  - Everything else (user/dealer/sub-user mutations AND unauthenticated
 *    writes) gets 503 with the admin-configured message.
 */
export const maintenanceGuard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    if (req.path.startsWith('/auth')) {
      next();
      return;
    }

    const config: any = await (GlobalConfig as any).getConfig();
    if (!config?.maintenanceMode) {
      next();
      return;
    }

    const token = req.header('Authorization')?.replace(/^Bearer\s+/i, '');
    let role: string | undefined;
    if (token) {
      try {
        role = (jwt.verify(token, env.JWT_SECRET) as { role?: string }).role;
      } catch {
        role = undefined;
      }
    }

    if (role === 'admin' || role === 'device') {
      next();
      return;
    }

    res.status(503).json({
      error: config.maintenanceMessage || 'System is under maintenance. Please try again later.',
      maintenance: true,
    });
  } catch (error) {
    // Fail open — a config read failure must never take the API down.
    console.error('Maintenance guard error:', error);
    next();
  }
};
