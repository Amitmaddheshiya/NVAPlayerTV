import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../models/User';
import GlobalConfig from '../models/GlobalConfig';
import env from '../config/env';
import { cacheSet } from '../config/redis';
import { AuthRequest } from '../middleware/auth.middleware';
import { resolveAccountType } from './user.controller';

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
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    if ((user as any).suspended) {
      res.status(403).json({ error: 'This account has been suspended. Contact your administrator.' });
      return;
    }

    // Maintenance mode: admins keep access so they can disable it; every
    // other role is locked out until the admin turns it off.
    if (user.role !== 'admin') {
      const config: any = await (GlobalConfig as any).getConfig();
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
      { expiresIn: '7d' }
    );

    res.json({
      token,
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
