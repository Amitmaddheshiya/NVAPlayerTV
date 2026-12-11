import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { auditAPI } from '../../services/api';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { useToast } from '../../components/ui/Toast';
import { ScrollText, Search, ChevronDown, ChevronRight, Trash2 } from 'lucide-react';

const TARGET_TYPES = ['', 'user', 'device', 'media', 'group', 'schedule', 'order', 'license', 'product', 'config', 'audit'];

// Audit entries auto-expire after 60 days (AuditLog TTL index) — the default
// "from" filter matches that window so the page never implies older data
// exists.
const DEFAULT_FROM = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

export const AdminAuditLogs = () => {
  const queryClient = useQueryClient();
  const { success, error: toastError } = useToast();
  const [action, setAction] = useState('');
  const [actionInput, setActionInput] = useState('');
  const [targetType, setTargetType] = useState('');
  const [from, setFrom] = useState(DEFAULT_FROM);
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-audit-logs', action, targetType, from, to, page],
    queryFn: async () => (await auditAPI.getAuditLogs({
      action: action || undefined,
      targetType: targetType || undefined,
      from: from || undefined,
      to: to ? `${to}T23:59:59.999Z` : undefined,
      page,
      limit: 25,
    })).data,
  });
  const logs = data?.data || [];

  const applyFilters = () => {
    setAction(actionInput.trim());
    setPage(1);
    setSelected(new Set());
  };

  const resetFilters = () => {
    setAction('');
    setActionInput('');
    setTargetType('');
    setFrom(DEFAULT_FROM);
    setTo('');
    setPage(1);
    setSelected(new Set());
  };

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const pageIds = logs.map((l: any) => String(l._id));
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const toggleAllPage = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allPageSelected) pageIds.forEach((id) => next.delete(id));
      else pageIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const hasActiveFilters = !!(action || targetType || from || to);

  const runDelete = async (payload: any, confirmMsg: string) => {
    if (!window.confirm(confirmMsg)) return;
    setDeleting(true);
    try {
      const res = await auditAPI.deleteAuditLogs(payload);
      success(`Deleted ${res.data?.deletedCount ?? 0} audit entr${(res.data?.deletedCount ?? 0) === 1 ? 'y' : 'ies'}`);
      setSelected(new Set());
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to delete audit logs');
    } finally {
      setDeleting(false);
    }
  };

  const deleteSelected = () =>
    runDelete(
      { ids: Array.from(selected) },
      `Delete ${selected.size} selected audit ${selected.size === 1 ? 'entry' : 'entries'}? This cannot be undone.`
    );

  const deleteFiltered = () =>
    runDelete(
      {
        action: action || undefined,
        targetType: targetType || undefined,
        from: from || undefined,
        to: to ? `${to}T23:59:59.999Z` : undefined,
      },
      `Delete ALL audit entries matching the current filters (${action ? `action=${action}` : 'any action'}, ${targetType || 'any target'}, ${from || 'any start'} → ${to || 'now'})? This cannot be undone.`
    );

  const clearAll = () =>
    runDelete(
      { all: true },
      'DELETE ALL AUDIT LOGS? The entire audit trail will be wiped (a single audit_purge entry recording this action will remain). This cannot be undone.'
    );

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="flex items-center gap-2">
        <ScrollText className="w-6 h-6 text-gray-700" />
        <div>
          <h1 className="text-xl font-bold text-gray-900">Audit Logs</h1>
          <p className="text-xs text-gray-500">Every admin/dealer/user action — retained for 60 days.</p>
        </div>
      </div>

      <Card>
        <div className="p-4 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[160px]">
            <label className="block text-xs font-medium text-gray-600 mb-1">Action</label>
            <Input
              value={actionInput}
              onChange={(e) => setActionInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
              placeholder="e.g. login, device_activate, order_refund"
              className="text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Target type</label>
            <select
              value={targetType}
              onChange={(e) => { setTargetType(e.target.value); setPage(1); }}
              className="border border-gray-300 rounded-md px-3 py-2 text-sm"
            >
              {TARGET_TYPES.map((t) => (
                <option key={t} value={t}>{t === '' ? 'All' : t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">From</label>
            <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">To</label>
            <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="text-sm" />
          </div>
          <Button size="sm" onClick={applyFilters}><Search className="w-4 h-4 mr-1" /> Apply</Button>
          <Button size="sm" variant="secondary" onClick={resetFilters}>Reset</Button>
          <div className="flex-1" />
          {selected.size > 0 && (
            <Button size="sm" variant="secondary" disabled={deleting} onClick={deleteSelected}>
              <Trash2 className="w-4 h-4 mr-1" /> Delete selected ({selected.size})
            </Button>
          )}
          {hasActiveFilters && (
            <Button size="sm" variant="secondary" disabled={deleting} onClick={deleteFiltered}>
              <Trash2 className="w-4 h-4 mr-1" /> Delete filtered
            </Button>
          )}
          <Button size="sm" variant="secondary" disabled={deleting} onClick={clearAll} className="text-red-600 border-red-200 hover:bg-red-50">
            <Trash2 className="w-4 h-4 mr-1" /> Clear all
          </Button>
        </div>
      </Card>

      <Card>
        {isLoading ? (
          <div className="p-6 text-sm text-gray-500 text-center">Loading...</div>
        ) : logs.length === 0 ? (
          <div className="p-6 text-sm text-gray-500 text-center">No audit entries match the filters</div>
        ) : (
          <>
            {/* Mobile / tablet: card list — no horizontal scroll */}
            <div className="lg:hidden divide-y divide-gray-100">
              {logs.map((l: any) => {
                const isOpen = expanded === String(l._id);
                const hasDetails = l.details && Object.keys(l.details).length > 0;
                return (
                  <div key={l._id} className="p-3 space-y-1.5">
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={selected.has(String(l._id))}
                        onChange={() => toggleOne(String(l._id))}
                        className="mt-1 rounded border-gray-300"
                      />
                      {hasDetails ? (
                        <button onClick={() => setExpanded(isOpen ? null : String(l._id))} className="mt-0.5 text-gray-400 hover:text-gray-600">
                          {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </button>
                      ) : (
                        <span className="w-4" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-gray-800 truncate" title={l.actor?.businessName || l.actor?.email || 'system'}>
                            {l.actor?.businessName || l.actor?.email || 'system'}
                          </span>
                          <span className="text-[10px] text-gray-400 whitespace-nowrap">{new Date(l.timestamp).toLocaleString()}</span>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 font-mono text-[10px]">{l.action}</span>
                          <span className="text-[10px] text-gray-500 font-mono truncate">{l.targetType}:{String(l.targetId).slice(-10)}</span>
                        </div>
                        <div className="text-[10px] text-gray-400 mt-0.5 truncate">
                          {l.actor?.role || '—'}{l.ipAddress ? ` • ${l.ipAddress}` : ''}
                        </div>
                      </div>
                    </div>
                    {isOpen && hasDetails && (
                      <pre className="text-[10px] text-gray-600 bg-gray-50 border border-gray-200 rounded p-2 overflow-x-auto max-h-48 ml-7">
                        {JSON.stringify(l.details, null, 2)}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop: full table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-xs min-w-[720px]">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className="px-3 py-2 font-medium w-8">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={toggleAllPage}
                      className="rounded border-gray-300"
                    />
                  </th>
                  <th className="text-left px-3 py-2 font-medium w-8"></th>
                  <th className="text-left px-3 py-2 font-medium">Time</th>
                  <th className="text-left px-3 py-2 font-medium">Actor</th>
                  <th className="text-left px-3 py-2 font-medium">Role</th>
                  <th className="text-left px-3 py-2 font-medium">Action</th>
                  <th className="text-left px-3 py-2 font-medium">Target</th>
                  <th className="text-left px-3 py-2 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {logs.map((l: any) => {
                  const isOpen = expanded === String(l._id);
                  const hasDetails = l.details && Object.keys(l.details).length > 0;
                  return (
                    <Fragment key={l._id}>
                      <tr className="hover:bg-gray-50">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selected.has(String(l._id))}
                            onChange={() => toggleOne(String(l._id))}
                            className="rounded border-gray-300"
                          />
                        </td>
                        <td className="px-3 py-2">
                          {hasDetails && (
                            <button onClick={() => setExpanded(isOpen ? null : String(l._id))} className="text-gray-400 hover:text-gray-600">
                              {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{new Date(l.timestamp).toLocaleString()}</td>
                        <td className="px-3 py-2 text-gray-700">{l.actor?.businessName || l.actor?.email || 'system'}</td>
                        <td className="px-3 py-2 text-gray-500">{l.actor?.role || '—'}</td>
                        <td className="px-3 py-2">
                          <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 font-mono text-[10px]">{l.action}</span>
                        </td>
                        <td className="px-3 py-2 text-gray-500 font-mono text-[10px]">{l.targetType}:{String(l.targetId).slice(-10)}</td>
                        <td className="px-3 py-2 text-gray-400">{l.ipAddress || '—'}</td>
                      </tr>
                      {isOpen && hasDetails && (
                        <tr className="bg-gray-50">
                          <td></td>
                          <td></td>
                          <td colSpan={6} className="px-3 py-2">
                            <pre className="text-[10px] text-gray-600 bg-white border border-gray-200 rounded p-2 overflow-x-auto max-h-48">
                              {JSON.stringify(l.details, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              </table>
            </div>
          </>
        )}
        {(data?.totalPages || 1) > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-t border-gray-100">
            <span className="text-xs text-gray-500">{data?.total ?? 0} entries — page {data?.page ?? page} of {data?.totalPages ?? 1}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button size="sm" variant="secondary" disabled={page >= (data?.totalPages || 1)} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
};
