import { Request, Response, NextFunction } from 'express';
import env from '../config/env';

// Simple in-memory rate limiter (for production, use Redis)
const requestCounts = new Map<string, { count: number; resetTime: number }>();

export const rateLimit = (windowMs: number = env.RATE_LIMIT_WINDOW_MS, maxRequests: number = env.RATE_LIMIT_MAX_REQUESTS) => {
  return (req: Request, res: Response, next: NextFunction) => {
    // Disable rate limiting in development mode
    if (env.NODE_ENV === 'development') {
      return next();
    }

    // These routes authenticate a device token in their route middleware.
    // A shared office/venue NAT can carry thousands of TVs, so an IP-wide
    // quota would incorrectly block healthy heartbeats and media-list reads.
    // Activation is public for first-time pairing, so rate-limit it by device
    // ID instead of putting every device behind one shared IP counter.
    const pathname = req.path;
    if (/^\/devices\/[^/]+\/heartbeat$/.test(pathname) || pathname === '/media/media-list') {
      return next();
    }
    // Media file streaming: players issue many sequential Range requests per
    // video, and multiple TVs behind one NAT share the IP counter — a fixed
    // quota would 429 mid-playback. The route is already protected by
    // fileAccessAuth (device/user token), so abuse is still gated.
    if (pathname.startsWith('/media/file/')) {
      return next();
    }
    const activationMatch = pathname.match(/^\/devices\/([^/]+)\/activation$/);
    const healthMatch = pathname.match(/^\/devices\/([^/]+)\/health$/);
    const identity = activationMatch || healthMatch
      ? `device:${decodeURIComponent((activationMatch || healthMatch)![1])}`
      : (req.ip || 'unknown');
    const key = `${identity}:${pathname}`;
    const now = Date.now();

    // Get or create rate limit entry for this IP
    let entry = requestCounts.get(key);

    // Reset if window expired
    if (!entry || now > entry.resetTime) {
      entry = { count: 0, resetTime: now + windowMs };
      requestCounts.set(key, entry);
    }

    // Increment count
    entry.count++;

    // Check if limit exceeded
    if (entry.count > maxRequests) {
      const resetTime = new Date(entry.resetTime).toISOString();
      res.setHeader('Retry-After', Math.ceil((entry.resetTime - now) / 1000).toString());
      res.status(429).json({
        error: 'Too many requests',
        message: `Rate limit exceeded. Try again after ${resetTime}`,
        retryAfter: Math.ceil((entry.resetTime - now) / 1000),
      });
      return;
    }

    // Set rate limit headers
    res.setHeader('X-RateLimit-Limit', maxRequests.toString());
    res.setHeader('X-RateLimit-Remaining', (maxRequests - entry.count).toString());
    res.setHeader('X-RateLimit-Reset', new Date(entry.resetTime).toISOString());

    next();
  };
};

// Stricter limiter for unauthenticated credential endpoints (login/register).
// The global limiter allows 100 req/15min/IP/path — far too loose for password
// guessing. 20/15min per IP per path still allows shared-office NAT logins
// while cutting brute-force throughput ~5x. Applies on top of the global
// limiter; both must pass.
export const authRateLimit = rateLimit(env.RATE_LIMIT_WINDOW_MS, 20);

// Per-USER limiter for authenticated self-service endpoints (profile update,
// password change). Keyed by userId — not IP — so offices sharing one NAT
// don't share a quota, and one abusive account can't hide behind others.
// Disabled in development like the global limiter.
export const userScopedRateLimit = (windowMs: number, maxRequests: number) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (env.NODE_ENV === 'development') {
      return next();
    }
    const userId = (req as any).userId || req.ip || 'unknown';
    const key = `user:${userId}:${req.path}`;
    const now = Date.now();

    let entry = requestCounts.get(key);
    if (!entry || now > entry.resetTime) {
      entry = { count: 0, resetTime: now + windowMs };
      requestCounts.set(key, entry);
    }
    entry.count++;

    if (entry.count > maxRequests) {
      res.setHeader('Retry-After', Math.ceil((entry.resetTime - now) / 1000).toString());
      res.status(429).json({
        error: 'Too many requests',
        message: 'Rate limit exceeded. Please try again later.',
        retryAfter: Math.ceil((entry.resetTime - now) / 1000),
      });
      return;
    }
    next();
  };
};

// Clean up expired entries periodically (every 5 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of requestCounts.entries()) {
    if (now > entry.resetTime) {
      requestCounts.delete(key);
    }
  }
}, 5 * 60 * 1000);
