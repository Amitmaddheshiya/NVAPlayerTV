import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { userAPI, brandingAPI, auditAPI, adminLicenseAPI } from '../../services/api';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Store, Plus, Pencil, Trash2, Search, Image as ImageIcon, Ban, CheckCircle, History, SlidersHorizontal } from 'lucide-react';
import { validatePassword, PASSWORD_REQUIREMENTS } from '../../utils/passwordPolicy';

const MODES = ['lan', 'cloud', 'usb', 'adminOnly'] as const;
// adminOnly devices need no license — it can never be granted/sold.
const GRANT_MODES = ['lan', 'cloud', 'usb'] as const;
type ModeKey = typeof MODES[number];

const MODE_LABELS: Record<ModeKey, string> = {
  lan: 'LAN', cloud: 'Cloud', usb: 'USB', adminOnly: 'Admin',
};

interface DealerForm {
  email: string;
  password: string;
  businessName: string;
  phone: string;
  city: string;
  logoText: string;
}

const emptyForm: DealerForm = { email: '', password: '', businessName: '', phone: '', city: '', logoText: '' };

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
  const [deletePreview, setDeletePreview] = useState<any | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<any | null>(null);
  const [activityDealer, setActivityDealer] = useState<any | null>(null);
  const [activityPage, setActivityPage] = useState(1);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [limitsDealer, setLimitsDealer] = useState<any | null>(null);
  const [slotInputs, setSlotInputs] = useState<Record<string, string>>({});
  const [applyingSlots, setApplyingSlots] = useState(false);

  // Dealer entitlements — free vs purchased vs used per mode.
  const { data: entData, isLoading: entLoading, refetch: refetchEnt } = useQuery({
    queryKey: ['dealer-entitlements', limitsDealer?._id],
    queryFn: async () => (await adminLicenseAPI.getDealerEntitlements(limitsDealer._id)).data,
    enabled: !!limitsDealer,
  });

  // Seed the per-mode slot inputs whenever entitlements (re)load.
  useEffect(() => {
    if (!entData?.modes) return;
    setSlotInputs(Object.fromEntries(
      GRANT_MODES.map((m) => [m, String(entData.modes.find((x: any) => x.mode === m)?.granted ?? 0)]),
    ));
  }, [entData]);

  const handleApplySlots = async () => {
    if (!limitsDealer) return;
    const modeLimits = Object.fromEntries(
      GRANT_MODES.map((m) => [m, Math.max(0, parseInt(slotInputs[m] || '0', 10) || 0)]),
    );
    setApplyingSlots(true);
    try {
      await adminLicenseAPI.setModeLimits(limitsDealer._id, modeLimits);
      refetchEnt();
      loadDealers();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to set limits');
    } finally {
      setApplyingSlots(false);
    }
  };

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
      logoText: dealer.logoText || '',
    });
    setLogoFile(null);
    setError('');
    setShowForm(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    // Password policy — required on create, optional on edit (blank keeps current).
    if (form.password) {
      const passwordError = validatePassword(form.password);
      if (passwordError) {
        setError(passwordError);
        setSaving(false);
        return;
      }
    }
    try {
      const payload: any = {
        email: form.email,
        businessName: form.businessName,
        phone: form.phone,
        city: form.city,
        logoText: form.logoText,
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

  // Fetch the delete preview whenever a dealer is targeted for deletion.
  useEffect(() => {
    setDeletePreview(null);
    if (!deleteTarget?._id) return;
    userAPI.getDeletePreview(deleteTarget._id)
      .then((r) => setDeletePreview(r.data))
      .catch(() => setDeletePreview(null));
  }, [deleteTarget?._id]);

  const deleteMessage = (() => {
    const name = deleteTarget?.businessName || deleteTarget?.email || '';
    if (!deletePreview?.isDealer) {
      return `Delete dealer "${name}"? This removes the dealer account and all customer accounts, unassigns their devices, and deletes their media.`;
    }
    const p = deletePreview;
    const lines = [
      `Delete dealer "${name}"?`,
      `• ${p.licenses?.total || 0} live licenses → transfer to admin (${p.licenses?.active || 0} active keep devices running)`,
      `• ${p.usersTransferred || 0} customers with active devices → move under admin (keep running)`,
      `• ${p.usersDeleted || 0} other customers + dealer account + media → permanently deleted`,
    ];
    return lines.join('\n');
  })();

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
    <div className="p-1.5 sm:p-2 md:p-3 w-full">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-3 sm:mb-4 md:mb-6 gap-2 sm:gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-gray-900 flex items-center gap-2">
            <Store className="w-5 h-5 sm:w-6 sm:h-6" /> Dealers
          </h1>
          <p className="text-gray-600 mt-1 text-xs sm:text-sm">Dealer (sub-admin) accounts with device & customer limits.</p>
        </div>
        <Button onClick={openCreate} className="w-full sm:w-auto text-xs sm:text-sm">
          <Plus className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" /> Add Dealer
        </Button>
      </div>

      <div className="relative mb-3 sm:mb-4 max-w-md">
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
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[720px]">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-5 py-3 font-medium">Dealer</th>
                  <th className="text-left px-5 py-3 font-medium">Contact</th>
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
                    </td>
                    <td className="px-5 py-3 text-gray-600">{d.email}{d.phone ? ` · ${d.phone}` : ''}{d.city ? ` · ${d.city}` : ''}</td>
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
                          onClick={() => setLimitsDealer(d)}
                          title="Manage mode limits & entitlements"
                        >
                          <SlidersHorizontal className="w-4 h-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => { setActivityDealer(d); setActivityPage(1); }}
                          title="View dealer activity log"
                        >
                          <History className="w-4 h-4" />
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => openEdit(d)} title="Edit dealer details">
                          <Pencil className="w-4 h-4" />
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => setDeleteTarget(d)} title="Delete dealer and all their data">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile card list */}
          <div className="md:hidden divide-y divide-gray-100">
            {dealers.map((d: any) => (
              <div key={d._id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-gray-900 flex items-center gap-2 flex-wrap">
                      <Store className="w-4 h-4 text-gray-400 flex-shrink-0" />
                      <span className="truncate">{d.businessName || d.email}</span>
                      {d.suspended && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-semibold">SUSPENDED</span>
                      )}
                    </div>
                    <div className="text-xs text-gray-600 mt-1 break-words">{d.email}{d.phone ? ` · ${d.phone}` : ''}{d.city ? ` · ${d.city}` : ''}</div>
                  </div>
                  {d.logoUrl && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium whitespace-nowrap">Logo</span>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant={d.suspended ? 'secondary' : 'warning'} onClick={() => setSuspendTarget(d)} title={d.suspended ? 'Unsuspend dealer' : 'Suspend dealer (blocks login + deactivates devices)'}>
                    {d.suspended ? <CheckCircle className="w-4 h-4" /> : <Ban className="w-4 h-4" />}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setLimitsDealer(d)} title="Manage granted slots & entitlements">
                    <SlidersHorizontal className="w-4 h-4" />
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => { setActivityDealer(d); setActivityPage(1); }} title="View dealer activity log">
                    <History className="w-4 h-4" />
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => openEdit(d)} title="Edit dealer details">
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setDeleteTarget(d)} title="Delete dealer and all their data">
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))}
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
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-4 sm:p-6 max-h-[90vh] overflow-y-auto">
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
                placeholder={editing ? 'Leave blank to keep current' : PASSWORD_REQUIREMENTS}
                showPasswordToggle
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                <Input label="City" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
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
              <Input
                label="Logo Text"
                value={form.logoText}
                onChange={(e) => setForm({ ...form, logoText: e.target.value })}
                placeholder={form.businessName || 'e.g. Nextview'}
                maxLength={12}
              />
              <p className="text-xs text-gray-400 -mt-2">Animated sidebar text for this dealer's CMS — max 12 characters. Blank = business name, then global text.</p>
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

      {/* Manage Limits drawer */}
      {limitsDealer && (
        <div className="fixed inset-0 z-[90] flex justify-end bg-black/50">
          <div className="bg-white w-full max-w-md h-full overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                <SlidersHorizontal className="w-5 h-5" /> Limits — {limitsDealer.businessName || limitsDealer.email}
              </h3>
              <Button variant="secondary" size="sm" onClick={() => setLimitsDealer(null)}>Close</Button>
            </div>

            {entLoading ? <div className="text-gray-500">Loading...</div> : entData && (
              <>
                <div className="mb-4 p-3 bg-gray-50 rounded-lg text-sm">
                  <div className="flex justify-between"><span className="text-gray-600">Purchased licenses</span><span className="font-semibold">{entData.progress?.licenseCount || 0}</span></div>
                </div>

                <div className="overflow-x-auto">
                <table className="w-full text-sm mb-4 min-w-[420px]">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium">Mode</th>
                      <th className="text-right px-3 py-2 font-medium">Used</th>
                      <th className="text-right px-3 py-2 font-medium">Granted</th>
                      <th className="text-right px-3 py-2 font-medium">Purchased</th>
                      <th className="text-right px-3 py-2 font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {(entData.modes || []).map((m: any) => (
                      <tr key={m.mode}>
                        <td className="px-3 py-2 font-medium">{MODE_LABELS[m.mode as ModeKey] || m.mode}</td>
                        <td className="px-3 py-2 text-right">{m.used}</td>
                        <td className="px-3 py-2 text-right text-gray-500">{m.granted ?? 0}</td>
                        <td className="px-3 py-2 text-right text-blue-600">{m.purchased}</td>
                        <td className="px-3 py-2 text-right font-semibold">{m.effectiveLimit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>

                <div className="border-t pt-4">
                  <h4 className="font-medium text-gray-900 mb-2">Set Granted Slots (absolute per mode)</h4>
                  <p className="text-xs text-gray-400 mb-2">Target number of admin-granted licenses per mode. Increases create grant licenses directly (no order); decreases revoke unused grants. One Apply updates all modes.</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                    {GRANT_MODES.map((m) => (
                      <div key={m}>
                        <label className="block text-[11px] text-gray-500 mb-0.5">{MODE_LABELS[m]}</label>
                        <Input
                          type="number"
                          min={0}
                          value={slotInputs[m] ?? '0'}
                          onChange={(e) => setSlotInputs({ ...slotInputs, [m]: e.target.value })}
                        />
                      </div>
                    ))}
                  </div>
                  <Button size="sm" onClick={handleApplySlots} disabled={applyingSlots}>
                    {applyingSlots ? 'Applying…' : 'Apply'}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Dealer activity log modal */}
      {activityDealer && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl p-4 sm:p-6 max-h-[90vh] flex flex-col">
            <h3 className="text-lg font-semibold text-gray-900 mb-1 flex items-center gap-2">
              <History className="w-5 h-5" /> Activity — {activityDealer.businessName || activityDealer.email}
            </h3>
            <p className="text-xs text-gray-500 mb-3">Audit trail for this dealer and their sub-users (last 90 days).</p>
            <div className="flex-1 overflow-auto border border-gray-200 rounded-lg">
              {activityLoading ? (
                <div className="p-4 text-sm text-gray-500 text-center">Loading...</div>
              ) : (activityData?.data || []).length === 0 ? (
                <div className="p-4 text-sm text-gray-500 text-center">No activity recorded</div>
              ) : (
                <table className="w-full text-xs min-w-[480px]">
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
        message={deleteMessage}
        confirmLabel="Delete"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default AdminDealers;
