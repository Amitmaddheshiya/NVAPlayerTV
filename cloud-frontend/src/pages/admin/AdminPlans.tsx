import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { planAPI, userAPI } from '../../services/api';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Layers, Plus, Pencil, Trash2, Power, UserCheck } from 'lucide-react';

const MODES = ['lan', 'cloud', 'multi', 'usb', 'adminOnly'] as const;
type ModeKey = typeof MODES[number];
type ModeLimits = Record<ModeKey, string>;

const emptyModeLimits = (): ModeLimits => ({ lan: '0', cloud: '0', multi: '0', usb: '0', adminOnly: '0' });

interface PlanForm {
  name: string;
  description: string;
  userLimit: string;
  isActive: boolean;
  modeLimits: ModeLimits;
}

const emptyForm: PlanForm = {
  name: '', description: '', userLimit: '0', isActive: true, modeLimits: emptyModeLimits(),
};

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

export const AdminPlans = () => {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState<PlanForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [assignTarget, setAssignTarget] = useState<any | null>(null);
  const [selectedDealerIds, setSelectedDealerIds] = useState<Set<string>>(new Set());
  const [assigning, setAssigning] = useState(false);
  const [assignResult, setAssignResult] = useState('');

  const { data: dealersData } = useQuery({
    queryKey: ['admin-dealers-bulk'],
    queryFn: async () => (await userAPI.getUsers({ role: 'dealer', limit: 200 })).data,
    enabled: !!assignTarget,
  });
  const dealers: any[] = dealersData?.data || [];

  const { data, isLoading } = useQuery({
    queryKey: ['admin-plans'],
    queryFn: async () => (await planAPI.getPlans({ includeInactive: true })).data,
  });

  const plans = data?.data || [];
  const loadPlans = () => queryClient.invalidateQueries({ queryKey: ['admin-plans'] });

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setError('');
    setShowForm(true);
  };

  const openEdit = (plan: any) => {
    setEditing(plan);
    setForm({
      name: plan.name || '',
      description: plan.description || '',
      userLimit: String(plan.userLimit ?? 0),
      isActive: plan.isActive !== false,
      modeLimits: modeLimitsToStrings(plan.modeLimits),
    });
    setError('');
    setShowForm(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: form.name,
        description: form.description,
        userLimit: parseInt(form.userLimit, 10) || 0,
        isActive: form.isActive,
        modeLimits: Object.fromEntries(MODES.map((m) => [m, parseInt(form.modeLimits[m], 10) || 0])),
      };
      if (editing) {
        await planAPI.updatePlan(editing._id, payload);
      } else {
        await planAPI.createPlan(payload);
      }
      setShowForm(false);
      loadPlans();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to save plan');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (plan: any) => {
    try {
      await planAPI.updatePlan(plan._id, { isActive: !plan.isActive });
      loadPlans();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to update plan');
    }
  };

  const openAssign = (plan: any) => {
    setAssignTarget(plan);
    setSelectedDealerIds(new Set());
    setAssignResult('');
  };

  const toggleDealer = (id: string) => {
    setSelectedDealerIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleBulkAssign = async () => {
    if (!assignTarget || selectedDealerIds.size === 0) return;
    setAssigning(true);
    setAssignResult('');
    try {
      const res = await planAPI.assignPlanBulk(assignTarget._id, Array.from(selectedDealerIds));
      const d = res.data || {};
      setAssignResult(`Assigned to ${d.assigned ?? 0} dealer(s)${d.failed ? `, ${d.failed} failed` : ''}`);
      setSelectedDealerIds(new Set());
      loadPlans();
    } catch (e: any) {
      setAssignResult(e?.response?.data?.error || 'Bulk assignment failed');
    } finally {
      setAssigning(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await planAPI.deletePlan(deleteTarget._id);
      loadPlans();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to delete plan');
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Layers className="w-6 h-6" /> Plan Templates
          </h1>
          <p className="text-gray-600 mt-1">Reusable dealer entitlement presets — assign to dealers from the Dealers page.</p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="w-4 h-4 mr-2" /> New Plan
        </Button>
      </div>

      {error && <div className="mb-4 p-3 bg-red-50 text-red-700 rounded-lg text-sm">{error}</div>}

      {isLoading ? (
        <div className="text-gray-500">Loading plans...</div>
      ) : plans.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-gray-500">No plans yet. Create Basic / Pro / Enterprise style presets.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {plans.map((p: any) => (
            <Card key={p._id} className={!p.isActive ? 'opacity-60' : ''}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <h3 className="font-semibold text-gray-900">{p.name}</h3>
                    {p.description && <p className="text-xs text-gray-500 mt-0.5">{p.description}</p>}
                  </div>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${p.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-500'}`}>
                    {p.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <div className="text-xs text-gray-600 space-y-1 mb-3">
                  <div>Customers: <span className="font-medium">{p.userLimit > 0 ? p.userLimit : 'Unlimited'}</span></div>
                  <div className="font-mono text-[10px] text-gray-400" title="lan / cloud / multi / usb / adminOnly caps">{modeLimitsSummary(p.modeLimits)}</div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => handleToggleActive(p)} title={p.isActive ? 'Deactivate' : 'Activate'}>
                    <Power className="w-4 h-4" />
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => openEdit(p)}>
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => openAssign(p)} title="Assign to dealers">
                    <UserCheck className="w-4 h-4" />
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setDeleteTarget(p)}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create / Edit modal */}
      {showForm && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">
              {editing ? 'Edit Plan' : 'New Plan'}
            </h3>
            <div className="space-y-3">
              <Input label="Plan Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Pro" />
              <Input label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Short plan description" />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Customer Limit (0 = unlimited)"
                  type="number" min={0}
                  value={form.userLimit}
                  onChange={(e) => setForm({ ...form, userLimit: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Mode Device Limits (0 = none)</label>
                <div className="grid grid-cols-5 gap-2">
                  {MODES.map((m) => (
                    <div key={m}>
                      <label className="block text-[11px] text-gray-500 mb-0.5 capitalize">{m === 'adminOnly' ? 'Admin Only' : m}</label>
                      <Input
                        type="number" min={0}
                        value={form.modeLimits[m]}
                        onChange={(e) => setForm({ ...form, modeLimits: { ...form.modeLimits, [m]: e.target.value } })}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-xs text-gray-400 mt-1">Max devices per mode across all of the dealer's customer accounts.</p>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  className="rounded border-gray-300"
                />
                Active (assignable to dealers)
              </label>
            </div>
            {error && <div className="mt-3 p-2 bg-red-50 text-red-700 rounded text-sm">{error}</div>}
            <div className="flex justify-end gap-2 mt-5">
              <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button onClick={handleSave} disabled={saving || !form.name.trim()}>
                {saving ? 'Saving...' : editing ? 'Update' : 'Create'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk assign modal */}
      {assignTarget && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-6 max-h-[90vh] flex flex-col">
            <h3 className="text-lg font-semibold text-gray-900 mb-1">Assign "{assignTarget.name}"</h3>
            <p className="text-xs text-gray-500 mb-3">Select dealers — the plan's limits overwrite their current device/customer/mode caps.</p>
            <div className="flex-1 overflow-y-auto border border-gray-200 rounded-lg divide-y divide-gray-100 mb-3">
              {dealers.length === 0 ? (
                <div className="p-4 text-sm text-gray-500 text-center">No dealers found</div>
              ) : (
                dealers.map((d: any) => (
                  <label key={d._id} className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedDealerIds.has(String(d._id))}
                      onChange={() => toggleDealer(String(d._id))}
                      className="rounded border-gray-300"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-gray-900 truncate">{d.businessName || d.email}</div>
                      <div className="text-xs text-gray-500 truncate">{d.email}</div>
                    </div>
                    {d.planId && String(d.planId) === String(assignTarget._id) && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">current</span>
                    )}
                  </label>
                ))
              )}
            </div>
            {assignResult && <div className="mb-2 text-sm text-gray-700">{assignResult}</div>}
            <div className="flex justify-between items-center">
              <span className="text-xs text-gray-500">{selectedDealerIds.size} selected</span>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setAssignTarget(null)}>Close</Button>
                <Button onClick={handleBulkAssign} disabled={assigning || selectedDealerIds.size === 0}>
                  {assigning ? 'Assigning...' : 'Assign Plan'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete Plan"
        message={`Delete plan "${deleteTarget?.name}"? Dealers already assigned keep their current limits — only the plan reference is removed.`}
        confirmLabel="Delete"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default AdminPlans;
