import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminLicenseAPI } from '../../services/api';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { Pagination } from '../../components/admin/Pagination';
import { KeyRound, Search, Trash2 } from 'lucide-react';

const STATUS_META: Record<string, { label: string; color: string }> = {
  unused: { label: 'Unused', color: 'text-blue-600' },
  active: { label: 'Active', color: 'text-green-600' },
  expired: { label: 'Expired', color: 'text-gray-500' },
  revoked: { label: 'Revoked', color: 'text-red-500' },
  suspended: { label: 'Suspended', color: 'text-orange-500' },
};
const SOURCE_META: Record<string, string> = {
  purchased: 'Purchased',
  comp: 'Comp',
  grant: 'Grant',
};
const PER_PAGE = 50;

export const AdminLicenses = () => {
  const queryClient = useQueryClient();
  const { success, error: toastError } = useToast();
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-licenses', statusFilter, search, page],
    queryFn: async () =>
      (await adminLicenseAPI.getLicenses({
        status: statusFilter === 'all' ? undefined : statusFilter,
        search: search || undefined,
        page,
        limit: PER_PAGE,
      })).data,
  });
  const licenses = data?.licenses || [];
  const total = data?.total || 0;
  const totalPages = data?.totalPages || 0;
  const statusCounts = data?.statusCounts || {};

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allPageSelected = licenses.length > 0 && licenses.every((l: any) => selectedIds.has(l._id));
  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) licenses.forEach((l: any) => next.delete(l._id));
      else licenses.forEach((l: any) => next.add(l._id));
      return next;
    });
  };

  const handleDelete = async () => {
    if (!selectedIds.size) return;
    setDeleting(true);
    try {
      const res = await adminLicenseAPI.deleteLicenses(Array.from(selectedIds));
      const { deleted = 0, skipped = [], missing = 0 } = res.data || {};
      const skippedCount = Array.isArray(skipped) ? skipped.length : skipped;
      if (deleted > 0) {
        success(`${deleted} license(s) deleted${skippedCount ? `, ${skippedCount} protected (active/bound)` : ''}`);
      } else {
        toastError('No licenses deleted — all selected are active or bound to devices');
      }
      if (missing) toastError(`${missing} license(s) not found`);
      setDeleteOpen(false);
      setSelectedIds(new Set());
      queryClient.invalidateQueries({ queryKey: ['admin-licenses'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to delete licenses');
    } finally {
      setDeleting(false);
    }
  };

  const statusTabs = ['all', 'unused', 'active', 'expired', 'revoked', 'suspended'];

  return (
    <div className="p-1.5 sm:p-2 md:p-3 w-full">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-3 sm:mb-4 md:mb-6 gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-gray-900 flex items-center gap-2">
            <KeyRound className="w-5 h-5 sm:w-6 sm:h-6" /> Licenses
          </h1>
          <p className="text-gray-600 mt-1 text-xs sm:text-sm">
            All license keys across dealers. Only unused/revoked/expired keys can be deleted — active keys are always protected.
          </p>
        </div>
        <form
          onSubmit={(e) => { e.preventDefault(); setSearch(searchInput.trim()); setPage(1); setSelectedIds(new Set()); }}
          className="flex items-center gap-2 w-full sm:w-auto"
        >
          <div className="relative flex-1 sm:flex-none">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search license key..."
              className="pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <Button type="submit" size="sm" variant="secondary">Search</Button>
          {search && (
            <Button type="button" size="sm" variant="secondary" onClick={() => { setSearch(''); setSearchInput(''); setPage(1); }}>
              Clear
            </Button>
          )}
        </form>
      </div>

      <div className="flex flex-wrap gap-2 mb-3">
        {statusTabs.map((s) => (
          <Button key={s} size="sm" variant={statusFilter === s ? 'primary' : 'secondary'} onClick={() => { setStatusFilter(s); setPage(1); setSelectedIds(new Set()); }}>
            {s === 'all' ? `All (${total})` : `${STATUS_META[s]?.label || s} (${statusCounts[s] || 0})`}
          </Button>
        ))}
      </div>

      {selectedIds.size > 0 && (
        <Card className="mb-3 border-red-200 bg-red-50">
          <div className="p-3 flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-red-800">{selectedIds.size} selected</span>
            <Button size="sm" variant="danger" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="w-4 h-4 mr-1" /> Delete Selected
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setSelectedIds(new Set())}>Clear</Button>
          </div>
        </Card>
      )}

      {isLoading ? <div className="text-gray-500">Loading...</div> : (
        <Card>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="px-4 py-3 w-10">
                    <input type="checkbox" checked={allPageSelected} onChange={toggleSelectAll} className="w-4 h-4 rounded border-gray-300" />
                  </th>
                  <th className="text-left px-4 py-3 font-medium">License Key</th>
                  <th className="text-left px-4 py-3 font-medium">Product</th>
                  <th className="text-left px-4 py-3 font-medium">Owner</th>
                  <th className="text-left px-4 py-3 font-medium">Source</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-left px-4 py-3 font-medium">Revoked Reason</th>
                  <th className="text-left px-4 py-3 font-medium">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {licenses.length === 0 ? (
                  <tr><td colSpan={8} className="px-5 py-8 text-center text-gray-500">No licenses found.</td></tr>
                ) : licenses.map((l: any) => {
                  const meta = STATUS_META[l.status] || STATUS_META.unused;
                  const protectedLicense = l.status === 'active' || l.status === 'suspended';
                  return (
                    <tr key={l._id} className={`hover:bg-gray-50 ${protectedLicense ? 'opacity-70' : ''}`}>
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(l._id)}
                          onChange={() => toggleSelect(l._id)}
                          disabled={protectedLicense}
                          title={protectedLicense ? 'Active/bound licenses cannot be deleted' : 'Select'}
                          className="w-4 h-4 rounded border-gray-300 disabled:opacity-40"
                        />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">{l.licenseKey}</td>
                      <td className="px-4 py-3 text-xs text-gray-600">{l.productSku}</td>
                      <td className="px-4 py-3">
                        <div className="text-xs font-medium">{l.owner?.businessName || l.owner?.email || '—'}</div>
                        <div className="text-[10px] text-gray-400">{l.owner?.role}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">{SOURCE_META[l.licenseSource] || l.licenseSource}</td>
                      <td className="px-4 py-3"><span className={`text-xs font-medium ${meta.color}`}>{meta.label}</span></td>
                      <td className="px-4 py-3 text-xs text-gray-500">{l.revokedReason || '—'}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{l.createdAt ? new Date(l.createdAt).toLocaleDateString() : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile card list */}
          <div className="md:hidden divide-y divide-gray-100">
            {licenses.length === 0 ? (
              <div className="p-8 text-center text-gray-500 text-sm">No licenses found.</div>
            ) : licenses.map((l: any) => {
              const meta = STATUS_META[l.status] || STATUS_META.unused;
              const protectedLicense = l.status === 'active' || l.status === 'suspended';
              return (
                <div key={l._id} className="p-4 flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(l._id)}
                    onChange={() => toggleSelect(l._id)}
                    disabled={protectedLicense}
                    className="mt-1 w-4 h-4 rounded border-gray-300 disabled:opacity-40 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-xs text-gray-900 break-all">{l.licenseKey}</div>
                    <div className="text-xs text-gray-600 mt-0.5">{l.productSku} · {SOURCE_META[l.licenseSource] || l.licenseSource}</div>
                    <div className="text-[11px] text-gray-400 mt-0.5">{l.owner?.businessName || l.owner?.email || '—'} · {l.createdAt ? new Date(l.createdAt).toLocaleDateString() : ''}</div>
                    <span className={`text-xs font-medium ${meta.color}`}>{meta.label}</span>
                    {l.revokedReason && <span className="text-[10px] text-gray-400 ml-2">({l.revokedReason})</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <div className="mt-3">
        <Pagination currentPage={page} totalPages={totalPages} total={total} perPage={PER_PAGE} onPageChange={(p) => { setPage(p); setSelectedIds(new Set()); }} itemLabel="licenses" />
      </div>

      {/* Delete licenses modal */}
      {deleteOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-2 flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-red-600" /> Delete Licenses
            </h3>
            <p className="text-sm text-gray-600 mb-2">
              {selectedIds.size} license(s) selected for deletion.
            </p>
            <div className="text-xs text-gray-600 bg-gray-50 rounded p-2 mb-4 space-y-1">
              <p>• <span className="font-medium">Unused / Revoked / Expired</span> keys will be permanently deleted.</p>
              <p>• <span className="font-medium text-green-700">Active / Suspended</span> keys are always protected — the server skips them automatically.</p>
              <p>• Deleting a dealer's <span className="font-medium">unused purchased</span> keys reduces their license pool and tier progress. Grant keys reduce their free quota.</p>
              <p className="text-red-600 font-medium">This cannot be undone.</p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeleteOpen(false)}>Cancel</Button>
              <Button variant="danger" onClick={handleDelete} disabled={deleting}>
                {deleting ? 'Deleting...' : 'Delete Licenses'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminLicenses;
