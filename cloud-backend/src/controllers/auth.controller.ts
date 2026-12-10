import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../models/User';
import GlobalConfig from '../models/GlobalConfig';
import env from '../config/env';
import { cacheSet } from '../config/redis';
import { AuthRequest, hasSuspendedAncestor } from '../middleware/auth.middleware';
import { resolveAccountType } from './user.controller';
import { validatePassword } from '../utils/passwordPolicy';

export const register = async (req: Request, res: Response): Promise<void> => {
  try {
    // Public self-signup is disabled by default — dealers/admins create
    // accounts. Set ALLOW_PUBLIC_REGISTER=true in env to reopen it.
    if (!env.ALLOW_PUBLIC_REGISTER) {
      res.status(403).json({ error: 'Public registration is disabled. Contact your administrator for an account.' });
      return;
    }

    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const passwordError = validatePassword(password);
    if (passwordError) {
      res.status(400).json({ error: passwordError });
      return;
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      res.status(400).json({ error: 'User already exists' });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = new User({
      email: normalizedEmail,
      password: hashedPassword,
      // Public signup must never grant administrator privileges. Development
      // admin access is provisioned by config/testAdmin.ts instead.
      role: 'user',
    });

    await user.save();

    res.status(201).json({ message: 'User registered successfully' });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    // Lowercase email to match schema lowercase requirement
    const normalizedEmail = String(email).toLowerCase();

    // Global config drives lockout thresholds and JWT lifetime. Fetched once
    // (30s cached) — also reused for the maintenance-mode check below.
    const config: any = await (GlobalConfig as any).getConfig();
    const maxAttempts = Math.max(1, Number(config?.loginMaxAttempts) || 5);
    const lockoutMinutes = Math.max(1, Number(config?.loginLockoutMinutes) || 15);
    const sessionTimeoutHours = Math.min(8760, Math.max(1, Number(config?.sessionTimeoutHours) || 168));
    const sessionIdleMinutes = Math.max(0, Number(config?.sessionIdleMinutes ?? 30));

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    // Account lockout: too many failed attempts freezes the account for
    // lockoutMinutes. Checked BEFORE password verify so a locked account
    // cannot be probed further. Admin/dealer password resets clear these
    // fields (see updateUser / updateDealerCustomer / updateSubUser).
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const retryAfterSeconds = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000);
      res.status(423).json({
        error: `Too many failed login attempts. Account locked. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s), or contact your administrator.`,
        lockedUntil: user.lockedUntil.toISOString(),
        retryAfterSeconds,
      });
      return;
    }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
      if (user.failedLoginAttempts >= maxAttempts) {
        user.lockedUntil = new Date(Date.now() + lockoutMinutes * 60 * 1000);
        user.failedLoginAttempts = 0;
      }
      await user.save();
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    // Successful login clears any prior failed-attempt state.
    if (user.failedLoginAttempts || user.lockedUntil) {
      user.failedLoginAttempts = 0;
      user.lockedUntil = undefined;
      await user.save();
    }

    if ((user as any).suspended) {
      res.status(403).json({ error: 'This account has been suspended. Contact your administrator.' });
      return;
    }
    // Ancestor suspension: sub-users and dealer customers cannot log in
    // while the account above them (parent customer or dealer) is suspended.
    if (user.parentId && await hasSuspendedAncestor(user.parentId)) {
      res.status(403).json({ error: 'A parent account has been suspended. Contact your administrator.' });
      return;
    }

    // Maintenance mode: admins keep access so they can disable it; every
    // other role is locked out until the admin turns it off.
    if (user.role !== 'admin') {
      if (config?.maintenanceMode) {
        res.status(503).json({
          error: config.maintenanceMessage || 'System is under maintenance. Please try again later.',
          maintenance: true,
        });
        return;
      }
    }

    const token = jwt.sign(
      { userId: user._id.toString(), role: user.role },
      env.JWT_SECRET,
      { expiresIn: `${sessionTimeoutHours}h` }
    );

    res.json({
      token,
      session: {
        timeoutHours: sessionTimeoutHours,
        idleMinutes: sessionIdleMinutes,
      },
      user: {
        id: user._id,
        email: user.email,
        role: user.role,
        parentId: user.parentId || null,
        isSubUser: user.role === 'sub-user',
        permissions: user.permissions || null,
        subUserLimit: user.subUserLimit || 0,
        deviceLimit: user.deviceLimit || 0,
        userLimit: user.userLimit || 0,
        logoUrl: user.logoUrl || null,
        accountType: await resolveAccountType(user),
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
};

// Blacklist the presented token until its natural expiry so logout actually
// invalidates the session server-side (JWTs are otherwise valid until exp).
export const logout = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');
    if (token) {
      const decoded = jwt.decode(token) as { exp?: number } | null;
      const ttlSeconds = decoded?.exp
        ? Math.max(1, decoded.exp - Math.floor(Date.now() / 1000))
        : 7 * 24 * 3600;
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      await cacheSet(`revoked:${tokenHash}`, '1', ttlSeconds);
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Logout failed' });
  }
};
