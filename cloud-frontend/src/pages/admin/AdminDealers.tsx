import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { userAPI, brandingAPI, planAPI, auditAPI } from '../../services/api';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Store, Plus, Pencil, Trash2, Search, Image as ImageIcon, Users, Ban, CheckCircle, History } from 'lucide-react';

const MODES = ['lan', 'cloud', 'multi', 'usb', 'adminOnly'] as const;
type ModeKey = typeof MODES[number];
type ModeLimits = Record<ModeKey, string>;

const emptyModeLimits = (): ModeLimits => ({ lan: '0', cloud: '0', multi: '0', usb: '0', adminOnly: '0' });

interface DealerForm {
  email: string;
  password: string;
  businessName: string;
  phone: string;
  city: string;
  userLimit: string;
  modeLimits: ModeLimits;
  planId: string;
}

const emptyForm: DealerForm = { email: '', password: '', businessName: '', phone: '', city: '', userLimit: '0', modeLimits: emptyModeLimits(), planId: '' };

const modeLimitsToStrings = (ml: any): ModeLimits => {
  const out = emptyModeLimits();
  if (ml && typeof ml === 'object') {
    for (const m of MODES) out[m] = String(ml[m] ?? 0);
  }
  return out;
};

const modeLimitsSummary = (ml: any): string => {
  if (!ml || typeof ml !== 'object') return '—';
  return MODES.map((m) => `${m}:${ml[m] ?? 0}`).join(' ');
};

export const AdminDealers = () => {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState<DealerForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<any | null>(null);
  const [activityDealer, setActivityDealer] = useState<any | null>(null);
  const [activityPage, setActivityPage] = useState(1);
  const [logoFile, setLogoFile] = useState<File | null>(null);

  const { data: plansData } = useQuery({
    queryKey: ['admin-plans-list'],
    queryFn: async () => (await planAPI.getPlans()).data,
  });
  const plans: any[] = plansData?.data || [];
  const planNameById = new Map(plans.map((p: any) => [String(p._id), p.name]));

  // Dealer activity log — audit entries by the dealer + their sub-users.
  const { data: activityData, isLoading: activityLoading } = useQuery({
    queryKey: ['dealer-activity', activityDealer?._id, activityPage],
    queryFn: async () => (await auditAPI.getAuditLogs({ dealerId: activityDealer._id, page: activityPage, limit: 20 })).data,
    enabled: !!activityDealer,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['admin-dealers', search, page],
    queryFn: async () => (await userAPI.getUsers({ role: 'dealer', search: search || undefined, page, limit: 15 })).data,
  });

  const dealers = data?.data || [];
  const totalPages = data?.totalPages || 1;
  const loadDealers = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-dealers'] });
    queryClient.invalidateQueries({ queryKey: ['admin-users'] });
  };

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setLogoFile(null);
    setError('');
    setShowForm(true);
  };

  const openEdit = (dealer: any) => {
    setEditing(dealer);
    setForm({
      email: dealer.email || '',
      password: '',
      businessName: dealer.businessName || '',
      phone: dealer.phone || '',
      city: dealer.city || '',
      userLimit: String(dealer.userLimit ?? 0),
      modeLimits: modeLimitsToStrings(dealer.modeLimits),
      planId: dealer.planId ? String(dealer.planId) : '',
    });
    setLogoFile(null);
    setError('');
    setShowForm(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const payload: any = {
        email: form.email,
        businessName: form.businessName,
        phone: form.phone,
        city: form.city,
        userLimit: parseInt(form.userLimit, 10) || 0,
        modeLimits: Object.fromEntries(MODES.map((m) => [m, parseInt(form.modeLimits[m], 10) || 0])),
      };
      if (form.password) payload.password = form.password;

      let dealerId = editing?._id;
      if (editing) {
        await userAPI.updateUser(editing._id, payload);
      } else {
        payload.role = 'dealer';
        payload.password = form.password;
        const res = await userAPI.createUser(payload);
        dealerId = res.data?.id || res.data?._id;
      }

      // Logo upload is a separate endpoint (multipart).
      if (logoFile && dealerId) {
        await brandingAPI.uploadUserLogo(String(dealerId), logoFile);
      }

      // Plan assignment copies the plan's limits onto the dealer — separate
      // endpoint so the audit trail records which plan was applied.
      if (form.planId && dealerId && form.planId !== (editing?.planId ? String(editing.planId) : '')) {
        await planAPI.assignPlan(form.planId, String(dealerId));
      }

      setShowForm(false);
      loadDealers();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to save dealer');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLogo = async () => {
    if (!editing?._id) return;
    try {
      await brandingAPI.deleteUserLogo(String(editing._id));
      loadDealers();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to remove logo');
    }
  };

  const handleToggleSuspend = async () => {
    if (!suspendTarget) return;
    try {
      if (suspendTarget.suspended) {
        await userAPI.unsuspendUser(suspendTarget._id);
      } else {
        await userAPI.suspendUser(suspendTarget._id);
      }
      loadDealers();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to update suspension');
    } finally {
      setSuspendTarget(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await userAPI.deleteUser(deleteTarget._id);
      loadDealers();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to delete dealer');
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Store className="w-6 h-6" /> Dealers
          </h1>
          <p className="text-gray-600 mt-1">Dealer (sub-admin) accounts with device & customer limits.</p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="w-4 h-4 mr-2" /> Add Dealer
        </Button>
      </div>

      <div className="relative mb-4 max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          type="text"
          placeholder="Search dealers..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {error && <div className="mb-4 p-3 bg-red-50 text-red-700 rounded-lg text-sm">{error}</div>}

      {isLoading ? (
        <div className="text-gray-500">Loading dealers...</div>
      ) : dealers.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-gray-500">No dealers yet. Create your first dealer account.</CardContent></Card>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-5 py-3 font-medium">Dealer</th>
                  <th className="text-left px-5 py-3 font-medium">Contact</th>
                  <th className="text-left px-5 py-3 font-medium">Customer Limit</th>
                  <th className="text-left px-5 py-3 font-medium">Mode Limits</th>
                  <th className="text-left px-5 py-3 font-medium">Logo</th>
                  <th className="text-right px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {dealers.map((d: any) => (
                  <tr key={d._id} className="hover:bg-gray-50">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <Store className="w-4 h-4 text-gray-400" />
                        <span className="font-medium text-gray-900">{d.businessName || d.email}</span>
                        {d.suspended && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-semibold">SUSPENDED</span>
                        )}
                      </div>
                      {d.planId && planNameById.get(String(d.planId)) && (
                        <div className="text-[11px] text-blue-600 mt-0.5">Plan: {planNameById.get(String(d.planId))}</div>
                      )}
                    </td>
                    <td className="px-5 py-3 text-gray-600">{d.email}{d.phone ? ` · ${d.phone}` : ''}{d.city ? ` · ${d.city}` : ''}</td>
                    <td className="px-5 py-3">
                      <span className="inline-flex items-center gap-1 text-gray-700">
                        <Users className="w-4 h-4" /> {d.userLimit > 0 ? d.userLimit : 'Unlimited'}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <span className="text-xs text-gray-600 font-mono" title="lan / cloud / multi / usb / adminOnly device caps (0 = none)">
                        {modeLimitsSummary(d.modeLimits)}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      {d.logoUrl ? (
                        <span className="inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                          Own logo
                        </span>
                      ) : (
                        <span className="text-xs text-gray-400">Not set (global)</span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant={d.suspended ? 'secondary' : 'warning'}
                          onClick={() => setSuspendTarget(d)}
                          title={d.suspended ? 'Unsuspend dealer' : 'Suspend dealer (blocks login + deactivates tree devices)'}
                        >
                          {d.suspended ? <CheckCircle className="w-4 h-4" /> : <Ban className="w-4 h-4" />}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => { setActivityDealer(d); setActivityPage(1); }}
                          title="View dealer activity log"
                        >
                          <History className="w-4 h-4" />
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => openEdit(d)}>
                          <Pencil className="w-4 h-4" />
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => setDeleteTarget(d)}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm text-gray-600">Page {page} of {totalPages}</span>
          <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}

      {/* Create / Edit modal */}
      {showForm && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-6 max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">
              {editing ? 'Edit Dealer' : 'Add Dealer'}
            </h3>
            <div className="space-y-3">
              <Input label="Business Name" value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} />
              <Input label="Email *" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <Input
                label={editing ? 'Password (leave blank to keep)' : 'Password *'}
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                showPasswordToggle
              />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                <Input label="City" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Customer Limit (0 = unlimited)"
                  type="number"
                  min={0}
                  value={form.userLimit}
                  onChange={(e) => setForm({ ...form, userLimit: e.target.value })}
                />
              </div>

              {plans.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Plan Template</label>
                  <select
                    value={form.planId}
                    onChange={(e) => {
                      const planId = e.target.value;
                      const plan = plans.find((p: any) => String(p._id) === planId);
                      // Auto-fill the mode device limits from the plan so the
                      // admin sees exactly what will be applied on save.
                      setForm({
                        ...form,
                        planId,
                        ...(plan?.modeLimits ? { modeLimits: modeLimitsToStrings(plan.modeLimits) } : {}),
                      });
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">— Custom limits (no plan) —</option>
                    {plans.map((p: any) => (
                      <option key={p._id} value={String(p._id)}>{p.name}</option>
                    ))}
                  </select>
                  <p className="text-xs text-gray-400 mt-1">Applying a plan overwrites device/customer/mode limits with the plan's values.</p>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Mode Device Limits (0 = none)</label>
                <div className="grid grid-cols-5 gap-2">
                  {MODES.map((m) => (
                    <div key={m}>
                      <label className="block text-[11px] text-gray-500 mb-0.5 capitalize">{m === 'adminOnly' ? 'Admin Only' : m}</label>
                      <Input
                        type="number"
                        min={0}
                        value={form.modeLimits[m]}
                        onChange={(e) => setForm({ ...form, modeLimits: { ...form.modeLimits, [m]: e.target.value } })}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-xs text-gray-400 mt-1">Max devices the dealer can have per mode across all customer accounts.</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Dealer Logo</label>
                <div className="flex items-center gap-3">
                  {editing?.logoUrl && (
                    <img src={`/api/branding/${editing.logoUrl}`} alt="dealer logo" className="h-10 w-auto border rounded" />
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setLogoFile(e.target.files?.[0] || null)}
                    className="text-sm text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-blue-50 file:text-blue-700 file:text-sm file:font-medium hover:file:bg-blue-100"
                  />
                </div>
                {editing?.logoUrl && (
                  <button type="button" onClick={handleDeleteLogo} className="mt-1 text-xs text-red-600 hover:underline">
                    Remove current logo
                  </button>
                )}
                <p className="text-xs text-gray-400 mt-1 flex items-center gap-1">
                  <ImageIcon className="w-3 h-3" /> Shown in the dealer CMS instead of the default logo.
                </p>
              </div>
            </div>
            {error && <div className="mt-3 p-2 bg-red-50 text-red-700 rounded text-sm">{error}</div>}
            <div className="flex justify-end gap-2 mt-5">
              <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button onClick={handleSave} disabled={saving || !form.email || (!editing && !form.password)}>
                {saving ? 'Saving...' : editing ? 'Update' : 'Create'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Dealer activity log modal */}
      {activityDealer && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl p-6 max-h-[90vh] flex flex-col">
            <h3 className="text-lg font-semibold text-gray-900 mb-1 flex items-center gap-2">
              <History className="w-5 h-5" /> Activity — {activityDealer.businessName || activityDealer.email}
            </h3>
            <p className="text-xs text-gray-500 mb-3">Audit trail for this dealer and their sub-users (last 90 days).</p>
            <div className="flex-1 overflow-y-auto border border-gray-200 rounded-lg">
              {activityLoading ? (
                <div className="p-4 text-sm text-gray-500 text-center">Loading...</div>
              ) : (activityData?.data || []).length === 0 ? (
                <div className="p-4 text-sm text-gray-500 text-center">No activity recorded</div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-500 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium">Time</th>
                      <th className="text-left px-3 py-2 font-medium">Actor</th>
                      <th className="text-left px-3 py-2 font-medium">Action</th>
                      <th className="text-left px-3 py-2 font-medium">Target</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(activityData?.data || []).map((l: any) => (
                      <tr key={l._id}>
                        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{new Date(l.timestamp).toLocaleString()}</td>
                        <td className="px-3 py-2 text-gray-700">{l.actor?.businessName || l.actor?.email || '—'}</td>
                        <td className="px-3 py-2">
                          <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 font-mono text-[10px]">{l.action}</span>
                        </td>
                        <td className="px-3 py-2 text-gray-500 font-mono text-[10px]">{l.targetType}:{String(l.targetId).slice(-8)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {(activityData?.totalPages || 1) > 1 && (
              <div className="flex items-center justify-between mt-3">
                <Button size="sm" variant="secondary" disabled={activityPage <= 1} onClick={() => setActivityPage(activityPage - 1)}>Previous</Button>
                <span className="text-xs text-gray-600">Page {activityPage} of {activityData.totalPages}</span>
                <Button size="sm" variant="secondary" disabled={activityPage >= (activityData?.totalPages || 1)} onClick={() => setActivityPage(activityPage + 1)}>Next</Button>
              </div>
            )}
            <div className="flex justify-end mt-3">
              <Button variant="secondary" onClick={() => setActivityDealer(null)}>Close</Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!suspendTarget}
        title={suspendTarget?.suspended ? 'Unsuspend Dealer' : 'Suspend Dealer'}
        message={suspendTarget?.suspended
          ? `Unsuspend "${suspendTarget?.businessName || suspendTarget?.email}"? Their devices suspended by the suspension will be reactivated.`
          : `Suspend "${suspendTarget?.businessName || suspendTarget?.email}"? Login is blocked immediately and ALL devices in their customer tree are deactivated until unsuspended.`}
        confirmLabel={suspendTarget?.suspended ? 'Unsuspend' : 'Suspend'}
        danger={!suspendTarget?.suspended}
        onConfirm={handleToggleSuspend}
        onCancel={() => setSuspendTarget(null)}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete Dealer"
        message={`Delete dealer "${deleteTarget?.businessName || deleteTarget?.email}"? This removes the dealer account and all customer accounts, unassigns their devices, and deletes their media.`}
        confirmLabel="Delete"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default AdminDealers;
