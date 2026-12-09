import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminLicenseAPI } from '../../services/api';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useToast } from '../../components/ui/Toast';
import { Package, Plus, Pencil, Trash2, Medal, Award, Crown, Save, Power, RotateCcw } from 'lucide-react';

const MODES = ['usb', 'lan', 'cloud', 'adminOnly'] as const;
const BILLING = ['one_time', 'annual', 'yearly'] as const;

const emptyForm = {
  sku: '', name: '', mode: 'cloud' as string, billingType: 'one_time' as string,
  mrp: '0', silver: '0', gold: '0', platinum: '0', graceDays: '7', validityDays: '0', sortOrder: '0',
};

export const AdminProducts = () => {
  const queryClient = useQueryClient();
  const { success, error: toastError } = useToast();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [tierForm, setTierForm] = useState({ silver: '10', gold: '25', platinum: '50', refundDeductionPct: '30' });
  const [tierSaving, setTierSaving] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-products'],
    queryFn: async () => (await adminLicenseAPI.getProducts({ includeInactive: true })).data,
  });
  const products = data?.products || [];

  const tiersQuery = useQuery({
    queryKey: ['admin-tier-thresholds'],
    queryFn: async () => (await adminLicenseAPI.getTierThresholds()).data,
  });
  const tierThresholds = tiersQuery.data?.thresholds;
  const refundDeductionPct = tiersQuery.data?.refundDeductionPct;

  // Sync fetched thresholds into the form once loaded.
  useEffect(() => {
    if (tierThresholds) {
      setTierForm({
        silver: String(tierThresholds.silver ?? 10),
        gold: String(tierThresholds.gold ?? 25),
        platinum: String(tierThresholds.platinum ?? 50),
        refundDeductionPct: String(refundDeductionPct ?? 30),
      });
    }
  }, [tierThresholds, refundDeductionPct]);

  const handleSaveTiers = async () => {
    setTierSaving(true);
    try {
      await adminLicenseAPI.updateTierThresholds({
        silver: parseInt(tierForm.silver, 10) || 0,
        gold: parseInt(tierForm.gold, 10) || 0,
        platinum: parseInt(tierForm.platinum, 10) || 0,
        refundDeductionPct: Math.min(100, Math.max(0, Number(tierForm.refundDeductionPct) || 0)),
      });
      success('Tier thresholds & refund settings updated');
      queryClient.invalidateQueries({ queryKey: ['admin-tier-thresholds'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to update tiers');
    } finally {
      setTierSaving(false);
    }
  };

  const openCreate = () => { setEditing(null); setForm(emptyForm); setShowForm(true); };
  const openEdit = (p: any) => {
    setEditing(p);
    setForm({
      sku: p.sku, name: p.name, mode: p.mode, billingType: p.billingType,
      mrp: String(p.mrp), silver: String(p.dealerDiscounts?.silver || 0),
      gold: String(p.dealerDiscounts?.gold || 0), platinum: String(p.dealerDiscounts?.platinum || 0),
      graceDays: String(p.graceDays), validityDays: String(p.validityDays), sortOrder: String(p.sortOrder || 0),
    });
    setShowForm(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = {
        sku: form.sku, name: form.name, mode: form.mode, billingType: form.billingType,
        mrp: parseInt(form.mrp, 10) || 0,
        dealerDiscounts: { silver: parseInt(form.silver, 10) || 0, gold: parseInt(form.gold, 10) || 0, platinum: parseInt(form.platinum, 10) || 0 },
        graceDays: parseInt(form.graceDays, 10) || 0,
        validityDays: parseInt(form.validityDays, 10) || 0,
        sortOrder: parseInt(form.sortOrder, 10) || 0,
      };
      if (editing) await adminLicenseAPI.updateProduct(editing._id, payload);
      else await adminLicenseAPI.createProduct(payload);
      success(editing ? 'Product updated' : 'Product created');
      setShowForm(false);
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (p: any) => {
    try {
      await adminLicenseAPI.updateProduct(p._id, { isActive: !p.isActive });
      success(p.isActive ? 'Product deactivated' : 'Product activated');
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to update status');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await adminLicenseAPI.deleteProduct(deleteTarget._id);
      success('Product deleted permanently');
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to delete');
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="p-1.5 sm:p-2 md:p-3 w-full">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-3 sm:mb-4 md:mb-6 gap-2 sm:gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-gray-900 flex items-center gap-2">
            <Package className="w-5 h-5 sm:w-6 sm:h-6" /> Products & Pricing
          </h1>
          <p className="text-gray-600 mt-1 text-xs sm:text-sm">License catalog — MRP, dealer discounts, validity.</p>
        </div>
        <Button onClick={openCreate} className="w-full sm:w-auto text-xs sm:text-sm"><Plus className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" /> Add Product</Button>
      </div>

      {/* Tier thresholds — license counts that unlock silver/gold/platinum */}
      <Card className="mb-6">
        <div className="p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-1">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2">
              <Medal className="w-4 h-4 text-amber-600" /> Dealer Tier Thresholds
            </h2>
            <Button size="sm" onClick={handleSaveTiers} disabled={tierSaving} className="w-full sm:w-auto">
              <Save className="w-4 h-4 mr-1" /> {tierSaving ? 'Saving...' : 'Save'}
            </Button>
          </div>
          <p className="text-xs text-gray-500 mb-4">
            Valid purchased licenses needed to reach each tier. Discounts per product are set in the table below.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-xl">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-600 mb-2"><Medal className="w-4 h-4" /> Silver</div>
              <Input type="number" min={0} value={tierForm.silver} onChange={(e) => setTierForm({ ...tierForm, silver: e.target.value })} placeholder="Licenses" />
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 mb-2"><Award className="w-4 h-4" /> Gold</div>
              <Input type="number" min={0} value={tierForm.gold} onChange={(e) => setTierForm({ ...tierForm, gold: e.target.value })} placeholder="Licenses" />
            </div>
            <div className="rounded-xl border border-purple-200 bg-purple-50 p-3">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-purple-700 mb-2"><Crown className="w-4 h-4" /> Platinum</div>
              <Input type="number" min={0} value={tierForm.platinum} onChange={(e) => setTierForm({ ...tierForm, platinum: e.target.value })} placeholder="Licenses" />
            </div>
          </div>
          <div className="mt-4 max-w-xs">
            <div className="rounded-xl border border-red-200 bg-red-50 p-3">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-red-700 mb-2"><RotateCcw className="w-4 h-4" /> Refund Deduction</div>
              <Input type="number" min={0} max={100} value={tierForm.refundDeductionPct} onChange={(e) => setTierForm({ ...tierForm, refundDeductionPct: e.target.value })} placeholder="%" />
              <p className="text-[11px] text-gray-500 mt-1.5">% deducted from a license's purchase price on refund (unused licenses only, within 7 days of payment).</p>
            </div>
          </div>
          {tierThresholds && (
            <p className="text-[11px] text-gray-400 mt-2">
              Current: Silver ≥{tierThresholds.silver}, Gold ≥{tierThresholds.gold}, Platinum ≥{tierThresholds.platinum} licenses
            </p>
          )}
        </div>
      </Card>

      {isLoading ? <div className="text-gray-500">Loading...</div> : (
        <Card>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[860px]">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-5 py-3 font-medium">SKU</th>
                  <th className="text-left px-5 py-3 font-medium">Name</th>
                  <th className="text-left px-5 py-3 font-medium">Mode</th>
                  <th className="text-left px-5 py-3 font-medium">Billing</th>
                  <th className="text-right px-5 py-3 font-medium">MRP</th>
                  <th className="text-right px-5 py-3 font-medium">Silver</th>
                  <th className="text-right px-5 py-3 font-medium">Gold</th>
                  <th className="text-right px-5 py-3 font-medium">Platinum</th>
                  <th className="text-left px-5 py-3 font-medium">Validity</th>
                  <th className="text-left px-5 py-3 font-medium">Status</th>
                  <th className="text-right px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {products.map((p: any) => (
                  <tr key={p._id} className="hover:bg-gray-50">
                    <td className="px-5 py-3 font-mono text-xs">{p.sku}</td>
                    <td className="px-5 py-3 font-medium">{p.name}</td>
                    <td className="px-5 py-3 text-gray-600">{p.mode}</td>
                    <td className="px-5 py-3 text-gray-600">{p.billingType}</td>
                    <td className="px-5 py-3 text-right font-medium">₹{p.mrp.toLocaleString()}</td>
                    <td className="px-5 py-3 text-right text-gray-600">{p.dealerDiscounts?.silver || 0}%</td>
                    <td className="px-5 py-3 text-right text-gray-600">{p.dealerDiscounts?.gold || 0}%</td>
                    <td className="px-5 py-3 text-right text-gray-600">{p.dealerDiscounts?.platinum || 0}%</td>
                    <td className="px-5 py-3 text-gray-600 text-xs">{p.validityDays > 0 ? `${p.validityDays}d` : 'Lifetime'}</td>
                    <td className="px-5 py-3">
                      <span className={`text-xs font-medium ${p.isActive ? 'text-green-600' : 'text-gray-400'}`}>{p.isActive ? 'Active' : 'Inactive'}</span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="secondary" onClick={() => openEdit(p)} title="Edit product"><Pencil className="w-4 h-4" /></Button>
                        <Button
                          size="sm"
                          variant={p.isActive ? 'warning' : 'secondary'}
                          onClick={() => handleToggleActive(p)}
                          title={p.isActive ? 'Deactivate product (hidden from new purchases)' : 'Activate product'}
                        >
                          <Power className="w-4 h-4" />
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => setDeleteTarget(p)} title="Permanently delete product"><Trash2 className="w-4 h-4" /></Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile card list */}
          <div className="md:hidden divide-y divide-gray-100">
            {products.map((p: any) => (
              <div key={p._id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-gray-900">{p.name}</div>
                    <div className="text-[11px] text-gray-400 font-mono mt-0.5">{p.sku}</div>
                  </div>
                  <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${p.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                    {p.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                  <span className="uppercase font-medium">{p.mode}</span>
                  <span>{p.billingType}</span>
                  <span className="font-semibold text-gray-900">MRP ₹{p.mrp.toLocaleString()}</span>
                  <span>{p.validityDays > 0 ? `${p.validityDays}d validity` : 'Lifetime'}</span>
                </div>
                <div className="mt-2 flex gap-3 text-xs">
                  <span className="text-slate-600">Silver {p.dealerDiscounts?.silver || 0}%</span>
                  <span className="text-amber-600">Gold {p.dealerDiscounts?.gold || 0}%</span>
                  <span className="text-purple-600">Platinum {p.dealerDiscounts?.platinum || 0}%</span>
                </div>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => openEdit(p)} className="flex-1"><Pencil className="w-4 h-4 mr-1" /> Edit</Button>
                  <Button size="sm" variant={p.isActive ? 'warning' : 'secondary'} onClick={() => handleToggleActive(p)} className="flex-1">
                    <Power className="w-4 h-4 mr-1" /> {p.isActive ? 'Deactivate' : 'Activate'}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setDeleteTarget(p)} className="flex-1"><Trash2 className="w-4 h-4 mr-1" /> Delete</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {showForm && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-lg p-4 sm:p-6 max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">{editing ? 'Edit Product' : 'Add Product'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="SKU *" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })} disabled={!!editing} />
              <Input label="Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Mode</label>
                <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                  {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Billing</label>
                <select value={form.billingType} onChange={(e) => setForm({ ...form, billingType: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                  {BILLING.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              <Input label="MRP (₹)" type="number" value={form.mrp} onChange={(e) => setForm({ ...form, mrp: e.target.value })} />
              <Input label="Validity (days, 0=lifetime)" type="number" value={form.validityDays} onChange={(e) => setForm({ ...form, validityDays: e.target.value })} />
              <Input label="Grace Days" type="number" value={form.graceDays} onChange={(e) => setForm({ ...form, graceDays: e.target.value })} />
              <Input label="Sort Order" type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} />
            </div>
            <div className="mt-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">Dealer Discounts (%)</label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input label="Silver" type="number" value={form.silver} onChange={(e) => setForm({ ...form, silver: e.target.value })} />
                <Input label="Gold" type="number" value={form.gold} onChange={(e) => setForm({ ...form, gold: e.target.value })} />
                <Input label="Platinum" type="number" value={form.platinum} onChange={(e) => setForm({ ...form, platinum: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button onClick={handleSave} disabled={saving || !form.sku || !form.name}>{saving ? 'Saving...' : 'Save'}</Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete Product Permanently"
        message={`Are you sure? "${deleteTarget?.name}" will be permanently deleted. This cannot be undone. (Products with existing licenses cannot be deleted — deactivate them instead.)`}
        confirmLabel="Delete Forever"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default AdminProducts;
