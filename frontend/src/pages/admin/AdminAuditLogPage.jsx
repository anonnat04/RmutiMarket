import { useCallback, useEffect, useState } from 'react';
import {
  History, Search, RefreshCw, Loader2, ChevronLeft, ChevronRight,
  ShieldCheck, Filter, Globe, UserCheck,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAdminStore } from '@/store/adminStore';
import { useAuthStore } from '@/store/authStore';

const PAGE_SIZE = 30;

const ACTION_META = {
  'auth.login': { label: 'เข้าสู่ระบบแอดมิน', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  'user.ban': { label: 'ระงับบัญชีผู้ใช้', cls: 'bg-red-50 text-red-700 border-red-200' },
  'user.unban': { label: 'ปลดล็อกบัญชีผู้ใช้', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  'user.delete': { label: 'ลบบัญชีผู้ใช้', cls: 'bg-red-100 text-red-800 border-red-300' },
  'user.adjust_score': { label: 'ปรับคะแนน Trust Score', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  'listing.hide': { label: 'ซ่อนประกาศสินค้า', cls: 'bg-orange-50 text-orange-700 border-orange-200' },
  'listing.hide_permanent': { label: 'ซ่อนสินค้าถาวร', cls: 'bg-red-50 text-red-700 border-red-200' },
  'listing.restore': { label: 'กู้คืนประกาศสินค้า', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  'listing.delete': { label: 'ลบประกาศสินค้า', cls: 'bg-red-50 text-red-700 border-red-200' },
  'wanted_post.delete': { label: 'ลบโพสต์ตามหาสินค้า', cls: 'bg-red-50 text-red-700 border-red-200' },
  'wanted_post.update_status': { label: 'เปลี่ยนสถานะโพสต์ตามหา', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  'review.delete': { label: 'ลบรีวิว', cls: 'bg-red-50 text-red-700 border-red-200' },
  'report.resolve': { label: 'จัดการรายงาน', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  'report.take_down': { label: 'ปลดรายการที่ถูกรายงาน', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  'support_ticket.resolve': { label: 'จัดการคำร้องแจ้งปัญหา', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
  'system.weekly_recovery': { label: 'กู้คืนคะแนนประจำสัปดาห์', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

const TARGET_TYPE_LABEL = {
  admin: 'แอดมิน',
  user: 'ผู้ใช้งาน',
  product: 'สินค้า',
  wanted_post: 'โพสต์ตามหา',
  review: 'รีวิว',
  report: 'รายงาน',
  support_ticket: 'แจ้งปัญหา',
  system: 'ระบบ',
};

const fmtDateTime = (d) =>
  d
    ? new Date(d).toLocaleString('th-TH', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '-';

function formatDetails(details) {
  if (!details || typeof details !== 'object') return '-';
  const entries = [];
  if (details.title) entries.push(`รายการ: ${details.title}`);
  if (details.targetTitle) entries.push(`รายการ: ${details.targetTitle}`);
  if (details.subject) entries.push(`หัวข้อ: ${details.subject}`);
  if (details.email) entries.push(`อีเมล: ${details.email}`);
  if (details.delta != null) {
    entries.push(`คะแนน: ${details.delta > 0 ? `+${details.delta}` : details.delta} (คงเหลือ ${details.newScore ?? '-'})`);
  }
  if (details.status) entries.push(`สถานะ: ${details.status}`);
  if (details.targetStatusId != null) entries.push(`สถานะ ID: ${details.targetStatusId}`);
  if (details.reason) entries.push(`เหตุผล: ${details.reason}`);
  if (details.adminNote) entries.push(`บันทึก: ${details.adminNote}`);
  if (entries.length > 0) return entries.join(' · ');
  const keys = Object.keys(details);
  if (keys.length === 0) return '-';
  return JSON.stringify(details);
}

export function AdminAuditLogPage() {
  const adminToken = useAdminStore((s) => s.token);
  const userToken = useAuthStore((s) => s.token);
  const token =
    adminToken ||
    userToken ||
    localStorage.getItem('cm_admin_token') ||
    localStorage.getItem('cm_token');

  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [targetFilter, setTargetFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const d = await api.adminGetAuditLog(token, {
        q: debounced,
        action: actionFilter === 'all' ? '' : actionFilter,
        targetType: targetFilter === 'all' ? '' : targetFilter,
        page,
        limit: PAGE_SIZE,
      });
      setLogs(d.logs || []);
      setTotal(d.total || 0);
    } catch (e) {
      setErr(e?.message || 'โหลดประวัติการทำงานไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [token, debounced, actionFilter, targetFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-gray-900 flex items-center gap-2">
            <History size={22} className="text-orange-500" />
            ประวัติการทำงานผู้ดูแลระบบ (Audit Log)
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            บันทึกการดำเนินการทั้งหมดของแอดมินจากตาราง <code className="rounded bg-gray-100 px-1 py-0.5 text-[11px]">admin_audit_log</code>
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:border-orange-300 hover:text-orange-500 disabled:opacity-50"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> รีเฟรช
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 sm:p-4 shadow-sm">
        <div className="relative w-full md:flex-1 md:min-w-[220px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาตาม action, target_type หรือ target_id..."
            className="w-full rounded-xl border border-gray-200 py-2 pl-9 pr-3 text-xs text-gray-800 outline-none focus:border-orange-400"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:flex items-center gap-2 w-full md:w-auto">
          <Filter size={14} className="hidden md:block text-gray-400 shrink-0" />
          <select
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className="w-full md:w-auto rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 outline-none focus:border-orange-400"
          >
            <option value="all">ทุกการดำเนินการ</option>
            {Object.entries(ACTION_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label} ({key})
              </option>
            ))}
          </select>

          <select
            value={targetFilter}
            onChange={(e) => {
              setTargetFilter(e.target.value);
              setPage(1);
            }}
            className="w-full md:w-auto rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 outline-none focus:border-orange-400"
          >
            <option value="all">ทุกประเภทเป้าหมาย</option>
            {Object.entries(TARGET_TYPE_LABEL).map(([key, label]) => (
              <option key={key} value={key}>
                {label} ({key})
              </option>
            ))}
          </select>
        </div>

        <div className="text-xs font-semibold text-gray-500 md:ml-auto">
          ทั้งหมด {total.toLocaleString()} รายการ
        </div>
      </div>

      {err && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-600">
          {err}
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
        {loading && logs.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-20 text-sm text-gray-400">
            <Loader2 size={18} className="animate-spin" /> กำลังโหลดประวัติการทำงาน...
          </div>
        ) : logs.length === 0 ? (
          <div className="py-16 text-center text-sm text-gray-400">
            ไม่พบประวัติการทำงานที่ตรงกับเงื่อนไข
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-gray-100">
              {logs.map((log) => {
                const meta = ACTION_META[log.action] || {
                  label: log.action,
                  cls: 'bg-gray-100 text-gray-700 border-gray-200',
                };
                const targetLabel = TARGET_TYPE_LABEL[log.target_type] || log.target_type || '-';
                return (
                  <div key={log.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.cls}`}>
                        {meta.label}
                      </span>
                      <span className="text-[11px] text-gray-400 shrink-0">{fmtDateTime(log.created_at)}</span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-100 text-orange-600">
                          {log.admins ? <ShieldCheck size={12} /> : <UserCheck size={12} />}
                        </span>
                        <span className="font-semibold text-gray-900 truncate">
                          {log.admins?.full_name || (log.admin_id ? `Admin #${log.admin_id}` : 'ระบบ')}
                        </span>
                      </div>
                      <div className="shrink-0">
                        <span className="font-semibold text-gray-700">{targetLabel}</span>
                        {log.target_id && (
                          <span className="ml-1 rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-600">
                            #{log.target_id}
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="rounded-xl bg-gray-50 p-2.5 text-gray-700 break-words leading-relaxed">
                      {formatDetails(log.details)}
                    </p>

                    <div className="flex items-center justify-between text-[10px] text-gray-400 font-mono">
                      <span className="truncate">{log.action}</span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <Globe size={10} /> {log.ip_address || '-'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-gray-100 bg-gray-50 text-gray-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">เวลา</th>
                  <th className="px-4 py-3 font-semibold">ผู้ดูแลระบบ</th>
                  <th className="px-4 py-3 font-semibold">การดำเนินการ</th>
                  <th className="px-4 py-3 font-semibold">เป้าหมาย</th>
                  <th className="px-4 py-3 font-semibold">รายละเอียด</th>
                  <th className="px-4 py-3 font-semibold">IP Address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {logs.map((log) => {
                  const meta = ACTION_META[log.action] || {
                    label: log.action,
                    cls: 'bg-gray-100 text-gray-700 border-gray-200',
                  };
                  const targetLabel = TARGET_TYPE_LABEL[log.target_type] || log.target_type || '-';
                  return (
                    <tr key={log.id} className="hover:bg-orange-50/30 transition-colors">
                      <td className="px-4 py-3 whitespace-nowrap text-gray-600">
                        {fmtDateTime(log.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-orange-100 text-orange-600">
                            {log.admins ? <ShieldCheck size={14} /> : <UserCheck size={14} />}
                          </span>
                          <div className="min-w-0">
                            <p className="font-semibold text-gray-900 truncate">
                              {log.admins?.full_name || (log.admin_id ? `Admin #${log.admin_id}` : 'ระบบ')}
                            </p>
                            {log.admins?.email && (
                              <p className="text-[10px] text-gray-400 truncate">{log.admins.email}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex flex-col gap-0.5">
                          <span className={`inline-flex w-fit items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.cls}`}>
                            {meta.label}
                          </span>
                          <span className="text-[10px] text-gray-400 font-mono">{log.action}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-semibold text-gray-800">{targetLabel}</span>
                        {log.target_id && (
                          <span className="ml-1.5 rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-600">
                            #{log.target_id}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-xs text-gray-700 break-words">
                        {formatDetails(log.details)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-gray-500 font-mono">
                        <span className="inline-flex items-center gap-1">
                          <Globe size={11} className="text-gray-400" />
                          {log.ip_address || '-'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 text-xs text-gray-600">
          <span>
            หน้า {page} จาก {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3 py-1.5 font-semibold hover:border-orange-300 disabled:opacity-40"
            >
              <ChevronLeft size={14} /> ก่อนหน้า
            </button>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3 py-1.5 font-semibold hover:border-orange-300 disabled:opacity-40"
            >
              ถัดไป <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
