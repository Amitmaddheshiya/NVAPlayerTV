import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import Plan from '../models/Plan';
import User from '../models/User';
import AuditLog from '../models/AuditLog';
import { sanitizeModeLimits } from '../utils/dealerModeQuota';
import { cacheDelPattern } from '../config/redis';

/**
 * Plan template CRUD + dealer assignment. Admin-only (routes enforce
 * adminOnly). Assigning a plan copies its limits onto the dealer's User doc
 * — plans are templates, not live bindings.
 */

const sanitizePlanInput = (body: any): { ok: true; data: any } | { ok: false; error: string } => {
  const name = String(body?.name || '').trim();
  if (!name) return { ok: false, error: 'Plan name is required' };
  if (name.length > 80) return { ok: false, error: 'Plan name too long (max 80 chars)' };

  const deviceLimit = Math.max(0, parseInt(body?.deviceLimit, 10) || 0);
  const userLimit = Math.max(0, parseInt(body?.userLimit, 10) || 0);

  let modeLimits: Record<string, number> | undefined;
  if (body?.modeLimits !== undefined) {
    const sanitized = sanitizeModeLimits(body.modeLimits);
    if (sanitized === null) {
      return { ok: false, error: 'Invalid modeLimits. Each mode must be a non-negative integer.' };
    }
    modeLimits = sanitized;
  }

  return {
    ok: true,
    data: {
      name,
      description: String(body?.description || '').trim().slice(0, 500),
      deviceLimit,
      userLimit,
      ...(modeLimits ? { modeLimits } : {}),
      isActive: body?.isActive === undefined ? true : !!body.isActive,
    },
  };
};

export const getPlans = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { includeInactive } = req.query;
    const filter: any = {};
    if (includeInactive !== 'true') filter.isActive = true;
    const plans = await Plan.find(filter).sort({ name: 1 }).lean();
    res.json({ data: plans });
  } catch (error) {
    console.error('Get plans error:', error);
    res.status(500).json({ error: 'Failed to fetch plans' });
  }
};

export const createPlan = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const parsed = sanitizePlanInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const plan = await Plan.create({ ...parsed.data, createdBy: req.userId });

    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'create_plan',
        targetType: 'user',
        targetId: String(plan._id),
        details: { name: plan.name, deviceLimit: plan.deviceLimit, userLimit: plan.userLimit, modeLimits: plan.modeLimits },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }
    res.status(201).json(plan);
  } catch (error: any) {
    if (error?.code === 11000) {
      res.status(400).json({ error: 'A plan with this name already exists' });
      return;
    }
    console.error('Create plan error:', error);
    res.status(500).json({ error: 'Failed to create plan' });
  }
};

export const updatePlan = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const existing = await Plan.findById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }
    const parsed = sanitizePlanInput({ ...existing.toObject(), ...req.body, name: req.body?.name ?? existing.name });
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const previous = { deviceLimit: existing.deviceLimit, userLimit: existing.userLimit, modeLimits: existing.modeLimits, isActive: existing.isActive };
    Object.assign(existing, parsed.data);
    await existing.save();

    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'update_plan',
        targetType: 'user',
        targetId: req.params.id,
        details: { name: existing.name, previous, updated: parsed.data },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }
    res.json(existing);
  } catch (error: any) {
    if (error?.code === 11000) {
      res.status(400).json({ error: 'A plan with this name already exists' });
      return;
    }
    console.error('Update plan error:', error);
    res.status(500).json({ error: 'Failed to update plan' });
  }
};

export const deletePlan = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const plan = await Plan.findById(req.params.id);
    if (!plan) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }
    // Dealers keep their copied limits — only the planId reference is cleared
    // so dashboards stop showing a dangling plan name.
    await User.updateMany({ planId: plan._id }, { $unset: { planId: 1 } });
    await plan.deleteOne();

    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'delete_plan',
        targetType: 'user',
        targetId: req.params.id,
        details: { name: plan.name },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Delete plan error:', error);
    res.status(500).json({ error: 'Failed to delete plan' });
  }
};

/**
 * POST /plans/:id/assign { userId } — copy plan limits onto a dealer account.
 * Only dealers can hold plans; assigning to a non-dealer is rejected.
 */
export const assignPlan = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const plan = await Plan.findById(req.params.id);
    if (!plan) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }
    if (!plan.isActive) {
      res.status(400).json({ error: 'Cannot assign an inactive plan' });
      return;
    }
    const userId = String(req.body?.userId || '');
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      res.status(400).json({ error: 'Valid userId is required' });
      return;
    }
    const dealer = await User.findById(userId);
    if (!dealer) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (dealer.role !== 'dealer') {
      res.status(400).json({ error: 'Plans can only be assigned to dealer accounts' });
      return;
    }

    const previous = {
      planId: dealer.planId ? String(dealer.planId) : null,
      deviceLimit: dealer.deviceLimit,
      userLimit: dealer.userLimit,
      modeLimits: dealer.modeLimits || null,
    };

    dealer.planId = plan._id;
    dealer.deviceLimit = plan.deviceLimit;
    dealer.userLimit = plan.userLimit;
    dealer.modeLimits = { ...plan.modeLimits };
    await dealer.save();

    await cacheDelPattern('users:*');
    await cacheDelPattern('dq:*');

    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'assign_plan',
        targetType: 'user',
        targetId: userId,
        details: { planId: String(plan._id), planName: plan.name, previous, assigned: { deviceLimit: plan.deviceLimit, userLimit: plan.userLimit, modeLimits: plan.modeLimits } },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }
    res.json({ success: true, plan: { id: plan._id, name: plan.name }, dealer: { id: dealer._id, deviceLimit: dealer.deviceLimit, userLimit: dealer.userLimit, modeLimits: dealer.modeLimits } });
  } catch (error) {
    console.error('Assign plan error:', error);
    res.status(500).json({ error: 'Failed to assign plan' });
  }
};

/**
 * POST /plans/:id/assign-bulk { userIds: [] } — assign the same plan to
 * multiple dealers in one call. Per-dealer failures are reported, not fatal.
 */
export const assignPlanBulk = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const plan = await Plan.findById(req.params.id);
    if (!plan) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }
    if (!plan.isActive) {
      res.status(400).json({ error: 'Cannot assign an inactive plan' });
      return;
    }
    const userIds: string[] = Array.isArray(req.body?.userIds) ? req.body.userIds.map(String) : [];
    if (!userIds.length) {
      res.status(400).json({ error: 'userIds array is required' });
      return;
    }
    if (userIds.length > 200) {
      res.status(400).json({ error: 'Too many dealers in one bulk assignment (max 200)' });
      return;
    }

    const dealers = await User.find({ _id: { $in: userIds.filter((id) => mongoose.Types.ObjectId.isValid(id)) }, role: 'dealer' });
    const foundIds = new Set(dealers.map((d) => String(d._id)));
    const results: { userId: string; ok: boolean; error?: string }[] = [];

    for (const dealer of dealers) {
      dealer.planId = plan._id;
      dealer.deviceLimit = plan.deviceLimit;
      dealer.userLimit = plan.userLimit;
      dealer.modeLimits = { ...plan.modeLimits };
      await dealer.save();
      results.push({ userId: String(dealer._id), ok: true });
    }
    for (const id of userIds) {
      if (!foundIds.has(id)) {
        results.push({ userId: id, ok: false, error: 'Not a dealer account' });
      }
    }

    await cacheDelPattern('users:*');
    await cacheDelPattern('dq:*');

    const assigned = results.filter((r) => r.ok).length;
    if (req.userId && assigned > 0) {
      await AuditLog.create({
        userId: req.userId,
        action: 'assign_plan',
        targetType: 'user',
        targetId: String(plan._id),
        details: { planId: String(plan._id), planName: plan.name, bulk: true, assignedCount: assigned, failed: results.filter((r) => !r.ok) },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }
    res.json({ success: true, plan: { id: plan._id, name: plan.name }, assigned, failed: results.length - assigned, results });
  } catch (error) {
    console.error('Bulk assign plan error:', error);
    res.status(500).json({ error: 'Failed to bulk assign plan' });
  }
};
