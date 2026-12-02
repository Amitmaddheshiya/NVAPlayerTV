import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import AuditLog from '../models/AuditLog';
import User from '../models/User';

/**
 * Audit log read endpoint (admin-only). Powers the dealer activity viewer —
 * `dealerId` expands to the dealer + their sub-users so the admin sees
 * everything the dealer's account did. `userId` filters a single actor.
 */
export const getAuditLogs = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (req.userRole !== 'admin') {
      res.status(403).json({ error: 'Admin access required' });
      return;
    }

    const { userId, dealerId, action, targetType, from, to } = req.query;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '25'), 10) || 25));

    const filter: any = {};

    // Actor filter — dealerId expands to dealer + their sub-users.
    if (dealerId) {
      const dealerIdStr = String(dealerId);
      if (!mongoose.Types.ObjectId.isValid(dealerIdStr)) {
        res.status(400).json({ error: 'Invalid dealerId' });
        return;
      }
      const subUsers = await User.find({ parentId: dealerIdStr }).select('_id').lean();
      const actorIds = [dealerIdStr, ...subUsers.map((u: any) => String(u._id))];
      filter.userId = { $in: actorIds.map((id) => new mongoose.Types.ObjectId(id)) };
    } else if (userId) {
      const ids = String(userId).split(',').map((s) => s.trim()).filter(Boolean);
      const valid = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));
      if (!valid.length) {
        res.status(400).json({ error: 'Invalid userId' });
        return;
      }
      filter.userId = valid.length === 1 ? new mongoose.Types.ObjectId(valid[0]) : { $in: valid.map((id) => new mongoose.Types.ObjectId(id)) };
    }

    if (action && typeof action === 'string') filter.action = action;
    if (targetType && typeof targetType === 'string') filter.targetType = targetType;
    if (from || to) {
      filter.timestamp = {};
      if (from) {
        const d = new Date(String(from));
        if (!isNaN(d.getTime())) filter.timestamp.$gte = d;
      }
      if (to) {
        const d = new Date(String(to));
        if (!isNaN(d.getTime())) filter.timestamp.$lte = d;
      }
      if (Object.keys(filter.timestamp).length === 0) delete filter.timestamp;
    }

    const [logs, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('userId', 'email businessName role')
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    res.json({
      data: logs.map((l: any) => ({
        ...l,
        actor: l.userId ? { id: l.userId._id, email: l.userId.email, businessName: l.userId.businessName, role: l.userId.role } : null,
        userId: l.userId?._id || l.userId,
      })),
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error('Get audit logs error:', error);
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
};
