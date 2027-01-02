import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ShieldAlert, Headset, Package, MessageSquareText,
  CheckCircle2, XCircle, Trash2, RefreshCw, AlertTriangle,
  Clock, User, Tag, FileText, Filter, Phone, Mail, HelpCircle,
  ExternalLink, Check, AlertCircle
} from 'lucide-react';
import { api } from '@/lib/api';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useAdminStore } from '@/store/adminStore';
import { useAuthStore } from '@/store/authStore';

export function AdminDisputesPage() {
  const [searchParams] = useSearchParams();
  const adminToken = useAdminStore((s) => s.token);
  const authToken = useAuthStore((s) => s.token);
  const token = adminToken || authToken || localStorage.getItem('cm_admin_token') || localStorage.getItem('cm_token');

  const [activeMainTab, setActiveMainTab] = useState(() => searchParams.get('tab') === 'support' ? 'support' : 'reports'); // 'reports' (สินค้า/โพสต์) | 'support' (แจ้งปัญหา)
  const [allReports, setAllReports] = useState([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('pending'); // 'all' | 'pending' | 'resolved' | 'dismissed'
  const [subTypeFilter, setSubTypeFilter] = useState('all');
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [takeDownReport, setTakeDownReport] = useState(null);
  const [resolveTarget, setResolveTarget] = useState(null); // { report, resolution }
  const [resolveNote, setResolveNote] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');

  // ดึงรายการรายงานทั้งหมดจาก Backend API
  const fetchReports = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [reportData, supportData] = await Promise.all([
        api.adminGetReports(token),
        api.adminGetSupportTickets(token),
      ]);
      setAllReports([...(reportData.reports || []), ...(supportData.tickets || [])]);
    } catch (err) {
      setLoadError(err?.message || 'โหลดข้อมูลจากฐานข้อมูลไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReports();
  }, [token]);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'support' || tab === 'reports') setActiveMainTab(tab);
  }, [searchParams]);

  // แยกรายงานออกเป็น 2 กลุ่ม:
  // 1) รายงานสินค้าและโพสต์ (product / wanted_post)
  // 2) รายการแจ้งปัญหาจากศูนย์ช่วยเหลือ (support_ticket / user / scam / general)
  const isSupportItem = (r) => {
    const type = r.target_type || r.type;
    const title = r.target_title || r.targetTitle || '';
    // รายการเก่าบางส่วนถูกบันทึกใน reports ก่อนแยก support_tickets
    return type === 'support_ticket' || /ศูนย์ช่วยเหลือ|แจ้งปัญหาจากผู้ใช้/i.test(title);
  };

  const isSupportTicketRecord = (r) => (r.target_type || r.type) === 'support_ticket';

  const productAndPostReports = allReports.filter((r) => !isSupportItem(r));
  const supportTicketReports = allReports.filter((r) => isSupportItem(r));

  // Action: ปลด/ลบสินค้าหรือโพสต์ทันที
  const handleTakeDown = (report) => {
    if (isSupportItem(report)) { alert("รายการนี้เป็นการแจ้งปัญหา/แจ้งโกง ไม่ใช่สินค้า จึงไม่สามารถปลดสินค้าได้"); return; }
    setTakeDownReport(report);
  };

  const confirmTakeDown = async () => {
    if (!takeDownReport) return;
    const report = takeDownReport;
    setTakeDownReport(null);

    const isPost = (report.target_type || report.type) === 'wanted_post';
    const itemLabel = isPost ? 'โพสต์ตามหา' : 'สินค้า';

    setActionLoadingId(report.id);
    try {
      const res = await api.adminTakeDownReportedItem(token, report.id, {
        reason: report.category || 'ละเมิดข้อกำหนดความปลอดภัยของมหาวิทยาลัย',
      });
      setNotice(res?.message || `ปลดและลบ ${itemLabel} เรียบร้อยแล้ว`);
      window.dispatchEvent(new CustomEvent('cm-admin-badges-refresh'));
      fetchReports();
    } catch (err) {
      setLoadError(`เกิดข้อผิดพลาดในการปลด: ${err?.message || 'โปรดลองอีกครั้ง'}`);
    } finally {
      setActionLoadingId(null);
    }
  };

  // Action: จัดการสถานะ (resolved หรือ dismissed)
  const submitResolve = async (report, resolution, note = '') => {
    setActionLoadingId(report.id);
    setLoadError('');
    try {
      if (isSupportTicketRecord(report)) {
        await api.adminResolveSupportTicket(token, report.id, { status: resolution, adminNote: note });
      } else {
        await api.adminResolveReport(token, report.id, { status: resolution, adminNote: note });
      }
      setNotice(resolution === 'dismissed' ? 'อัปเดตสถานะเป็นเพิกเฉยเรียบร้อย' : 'ทำเครื่องหมายดำเนินการแล้วเรียบร้อย');
      window.dispatchEvent(new CustomEvent('cm-admin-badges-refresh'));
      fetchReports();
    } catch (err) {
      setLoadError(err?.message || 'บันทึกผลการตรวจสอบไม่สำเร็จ');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleResolve = (report, resolution) => {
    if (isSupportTicketRecord(report)) {
      submitResolve(report, resolution, '');
      return;
    }
    const isDismiss = resolution === 'dismissed';
    setResolveNote(isDismiss ? 'ตรวจสอบแล้ว ไม่พบการละเมิดระเบียบ' : 'ตรวจสอบและดำเนินการแก้ไขเรียบร้อย');
    setResolveTarget({ report, resolution });
  };

  // ตัวกรองของแต่ละแท็บ
  const currentList = activeMainTab === 'reports' ? productAndPostReports : supportTicketReports;

  const filteredItems = currentList.filter((item) => {
    const curStatus = item.status || 'pending';
    const curType = item.target_type || item.type || 'product';
    const category = item.category || '';

    // กรองสถานะ (รวม in_progress ไว้ในรอดำเนินการด้วยเพื่อไม่ให้รายการตกหล่น)
    if (statusFilter !== 'all') {
      if (statusFilter === 'pending') {
        if (curStatus !== 'pending' && curStatus !== 'in_progress') return false;
      } else if (curStatus !== statusFilter) {
        return false;
      }
    }

    // กรองประเภทย่อย
    if (activeMainTab === 'reports') {
      if (subTypeFilter !== 'all' && curType !== subTypeFilter) return false;
    } else {
      if (subTypeFilter !== 'all' && !category.includes(subTypeFilter)) return false;
    }

    return true;
  });

  const isPendingStatus = (status) => !status || status === 'pending' || status === 'in_progress';
  const pendingReportsCount = productAndPostReports.filter((r) => isPendingStatus(r.status)).length;
  const pendingSupportCount = supportTicketReports.filter((r) => isPendingStatus(r.status)).length;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* ─── Page Header ─── */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-gray-900 flex items-center gap-2">
            <ShieldAlert size={24} className="text-[#f95721]" />
            ศูนย์จัดการรายงานและแจ้งปัญหา (Reports & Help Center)
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            ตรวจสอบรายงานสินค้าไม่เหมาะสม, โพสต์ผิดระเบียบ และข้อความแจ้งปัญหาจากศูนย์ช่วยเหลือผู้ใช้
          </p>
        </div>

        <button
          onClick={fetchReports}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 hover:border-gray-300 transition-colors shadow-2xs disabled:opacity-50"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          รีเฟรชข้อมูล
        </button>
      </div>

      {/* ─── Main Tabs Navigation (เชื่อมต่อระหว่าง รายงานสินค้า/โพสต์ กับ แจ้งปัญหาจากผู้ใช้) ─── */}
      <div className="grid grid-cols-2 gap-1.5 sm:gap-2 p-1.5 bg-gray-100 rounded-2xl border border-gray-200">
        <button
          onClick={() => {
            setActiveMainTab('reports');
            setSubTypeFilter('all');
          }}
          className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 px-2 sm:px-4 rounded-xl text-xs font-bold transition-all ${
            activeMainTab === 'reports'
              ? 'bg-white text-[#f95721] shadow-sm'
              : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          <ShieldAlert size={16} className={activeMainTab === 'reports' ? 'text-[#f95721]' : 'text-gray-400'} />
          <span className="truncate sm:hidden">รายงานสินค้า/โพสต์</span>
          <span className="hidden sm:inline">รายงานสินค้าและโพสต์</span>
          {pendingReportsCount > 0 && (
            <span className="rounded-full bg-red-500 text-white text-[10px] px-2 py-0.5 font-extrabold">
              {pendingReportsCount}
            </span>
          )}
        </button>

        <button
          onClick={() => {
            setActiveMainTab('support');
            setSubTypeFilter('all');
          }}
          className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 px-2 sm:px-4 rounded-xl text-xs font-bold transition-all ${
            activeMainTab === 'support'
              ? 'bg-white text-[#f95721] shadow-sm'
              : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          <Headset size={16} className={activeMainTab === 'support' ? 'text-[#f95721]' : 'text-gray-400'} />
          <span className="truncate sm:hidden">แจ้งปัญหาผู้ใช้</span>
          <span className="hidden sm:inline">รายการแจ้งปัญหาจากผู้ใช้ (ศูนย์ช่วยเหลือ)</span>
          {pendingSupportCount > 0 && (
            <span className="rounded-full bg-orange-500 text-white text-[10px] px-2 py-0.5 font-extrabold">
              {pendingSupportCount}
            </span>
          )}
        </button>
      </div>

      {/* ─── Sub-filters Toolbar ─── */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-gray-200 shadow-2xs">
        {/* Status Filter */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs font-bold text-gray-500 mr-1 flex items-center gap-1">
            <Filter size={13} /> สถานะ:
          </span>
          {[
            { key: 'all', label: 'ทั้งหมด' },
            {
              key: 'pending',
              label: 'รอดำเนินการ',
              badge: activeMainTab === 'reports' ? pendingReportsCount : pendingSupportCount,
            },
            { key: 'resolved', label: 'ดำเนินการแล้ว' },
            { key: 'dismissed', label: 'เพิกเฉย' },
          ].map((s) => (
            <button
              key={s.key}
              onClick={() => setStatusFilter(s.key)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                statusFilter === s.key
                  ? 'bg-[#f95721] text-white font-bold shadow-xs'
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100 border border-gray-200'
              }`}
            >
              {s.label}
              {s.badge > 0 && (
                <span className="ml-1.5 rounded-full bg-white text-orange-600 px-1.5 py-0.2 text-[10px] font-extrabold">
                  {s.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Type / Category Filter */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs font-bold text-gray-500 mr-1">หมวดหมู่:</span>
          {activeMainTab === 'reports' ? (
            <>
              <button
                onClick={() => setSubTypeFilter('all')}
                className={`rounded-xl px-2.5 py-1 text-xs font-semibold ${
                  subTypeFilter === 'all' ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                ทั้งหมด
              </button>
              <button
                onClick={() => setSubTypeFilter('product')}
                className={`rounded-xl px-2.5 py-1 text-xs font-semibold flex items-center gap-1 ${
                  subTypeFilter === 'product' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                <Package size={12} /> สินค้า
              </button>
              <button
                onClick={() => setSubTypeFilter('wanted_post')}
                className={`rounded-xl px-2.5 py-1 text-xs font-semibold flex items-center gap-1 ${
                  subTypeFilter === 'wanted_post' ? 'bg-purple-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                <MessageSquareText size={12} /> โพสต์ตามหา
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => setSubTypeFilter('all')}
                className={`rounded-xl px-2.5 py-1 text-xs font-semibold ${
                  subTypeFilter === 'all' ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                ทั้งหมด
              </button>
              <button
                onClick={() => setSubTypeFilter('แจ้งโกง')}
                className={`rounded-xl px-2.5 py-1 text-xs font-semibold ${
                  subTypeFilter === 'แจ้งโกง' ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                แจ้งโกง/มิจฉาชีพ
              </button>
              <button
                onClick={() => setSubTypeFilter('ระบบ')}
                className={`rounded-xl px-2.5 py-1 text-xs font-semibold ${
                  subTypeFilter === 'ระบบ' ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                ปัญหาระบบ
              </button>
            </>
          )}
        </div>
      </div>

      {/* ─── Content List ─── */}
      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 size={14} className="shrink-0" /> {notice}
          </span>
          <button type="button" onClick={() => setNotice('')} className="text-emerald-600 font-bold">✕</button>
        </div>
      )}
      {loadError && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">{loadError}</div>}
      {loading ? (
        <div className="rounded-2xl border border-gray-200 bg-white p-12 text-center text-sm text-gray-500">กำลังโหลดข้อมูลจากฐานข้อมูล...</div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-gray-200 bg-white p-12 text-center shadow-xs">
          {activeMainTab === 'reports' ? (
            <ShieldAlert size={36} className="mx-auto text-gray-300 mb-2.5" />
          ) : (
            <Headset size={36} className="mx-auto text-gray-300 mb-2.5" />
          )}
          <p className="text-sm font-bold text-gray-600">
            {activeMainTab === 'reports' ? 'ไม่พบรายงานสินค้าหรือโพสต์ในตัวกรองนี้' : 'ยังไม่มีข้อความแจ้งปัญหาในตัวกรองนี้'}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            {statusFilter === 'pending'
              ? 'ไม่มีรายการที่ค้างการตรวจสอบ ระบบทำงานเรียบร้อยดี'
              : 'ยังไม่มีประวัติการดำเนินการในตัวกรองที่เลือก'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredItems.map((item) => {
            const curStatus = item.status || 'pending';
            const isInProgress = curStatus === 'in_progress';
            const isPending = curStatus === 'pending' || isInProgress;
            const isResolved = curStatus === 'resolved';
            const isDismissed = curStatus === 'dismissed';
            const itemType = item.target_type || item.type || 'product';
            const isPost = itemType === 'wanted_post';
            const isSupport = isSupportItem(item) || activeMainTab === 'support';
            const title = item.target_title || item.targetTitle || (isSupport ? 'แจ้งปัญหาจากศูนย์ช่วยเหลือ' : `รายการ #${item.target_id || ''}`);
            const reporter = item.reporter_name || item.reporterName || 'ผู้ใช้ในระบบ';
            const reporterEmail = item.reporter_email || item.reporterEmail || '';
            const targetUser = item.target_user_name || item.targetUser || '-';
            const category = item.category || (isSupport ? 'รายงานปัญหา' : 'พฤติกรรมไม่เหมาะสม');
            const description = item.description || '';
            const createdAt = item.created_at || item.createdAt;
            const adminNote = item.admin_note || item.adminNote;
            const isLoading = actionLoadingId === item.id;

            return (
              <div
                key={item.id}
                className={`rounded-2xl border bg-white p-4 sm:p-5 space-y-3.5 shadow-xs transition-all ${
                  isPending ? 'border-orange-200 hover:border-orange-300' : 'border-gray-200 opacity-90'
                }`}
              >
                {/* Header Row */}
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* Type Badge */}
                      {isSupport ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-orange-50 text-[#f95721] border border-orange-200 px-2.5 py-0.5 text-[11px] font-bold">
                          <Headset size={11} /> ศูนย์ช่วยเหลือ & ติดต่อแอดมิน
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-bold ${
                            isPost
                              ? 'bg-purple-50 text-purple-700 border border-purple-200'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {isPost ? <MessageSquareText size={11} /> : <Package size={11} />}
                          {isPost ? 'โพสต์ตามหาสินค้า' : 'สินค้าลงขาย'}
                        </span>
                      )}

                      {/* Category Badge */}
                      <span className="inline-flex items-center gap-1 rounded-md bg-red-50 text-red-700 border border-red-200 px-2.5 py-0.5 text-[11px] font-bold">
                        <Tag size={11} /> {category}
                      </span>

                      {/* Timestamp */}
                      {createdAt && (
                        <span className="flex items-center gap-1 text-[11px] text-gray-400">
                          <Clock size={11} />
                          {new Date(createdAt).toLocaleString('th-TH')}
                        </span>
                      )}
                    </div>

                    {/* Title */}
                    <h3 className="text-base font-extrabold text-gray-900 mt-1">{title}</h3>

                    {/* Meta info */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 pt-0.5">
                      <span className="flex items-center gap-1">
                        <User size={12} className="text-gray-400" />
                        ผู้แจ้งเรื่อง: <strong className="text-gray-800">{reporter}</strong>
                        {reporterEmail ? ` (${reporterEmail})` : ''}
                      </span>

                      {!isSupport && (
                        <>
                          <span>•</span>
                          <span>
                            ผู้ถูกรายงาน: <strong className="text-gray-800">{targetUser}</strong>
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Status Badge */}
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold border ${
                      isPending
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : isResolved
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-gray-100 text-gray-600 border-gray-200'
                    }`}
                  >
                    {isPending ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} /> {isInProgress ? 'กำลังดำเนินการ' : 'รอดำเนินการ'}
                      </span>
                    ) : isResolved ? (
                      <span className="inline-flex items-center gap-1"><CheckCircle2 size={12} /> จัดการแล้ว</span>
                    ) : (
                      <span className="inline-flex items-center gap-1"><XCircle size={12} /> เพิกเฉย</span>
                    )}
                  </span>
                </div>

                {/* Description Box */}
                <div className="rounded-xl bg-orange-50/40 p-3.5 text-xs text-gray-700 space-y-1.5 border border-orange-100/80">
                  <p className="font-bold text-gray-800 flex items-center gap-1">
                    <FileText size={13} className="text-[#f95721]" />
                    {isSupport ? 'ข้อความแจ้งปัญหา / ติดต่อกลับ:' : 'รายละเอียดการรายงาน:'}
                  </p>
                  <p className="whitespace-pre-wrap leading-relaxed text-gray-600">
                    {description || 'ไม่มีรายละเอียดเพิ่มเติม'}
                  </p>

                  {adminNote && (
                    <div className="mt-2 pt-2 border-t border-orange-100 text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 size={12} className="shrink-0" /> บันทึกการจัดการแอดมิน: {adminNote}
                    </div>
                  )}
                </div>

                {/* Actions */}
                {isPending && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-gray-100">
                    {/* ปุ่มสำหรับแท็บรายงานสินค้า/โพสต์ */}
                    {!isSupport && (
                      <button
                        type="button"
                        onClick={() => handleTakeDown(item)}
                        disabled={isLoading}
                        className="flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 sm:py-2 text-xs font-bold text-white hover:bg-red-700 transition-colors shadow-2xs disabled:opacity-50"
                      >
                        <Trash2 size={13} />
                        ปลด/ลบ{isPost ? 'โพสต์' : 'สินค้า'}ออกจากระบบทันที
                      </button>
                    )}

                    {/* ปุ่มสำหรับแท็บแจ้งปัญหาศูนย์ช่วยเหลือ */}
                    {isSupport && (
                      <div className="text-[11px] text-gray-500 flex items-center gap-1">
                        <AlertCircle size={13} className="text-orange-500" />
                        ตรวจสอบรายงานปัญหาแล้วทำเครื่องหมายจัดการเมื่อดำเนินการเสร็จ ไม่จำเป็นต้องตอบกลับผู้แจ้ง
                      </div>
                    )}

                    <div className="flex w-full sm:w-auto items-center gap-2 sm:ml-auto">
                      <button
                        type="button"
                        onClick={() => handleResolve(item, 'resolved')}
                        disabled={isLoading}
                        className="flex flex-1 sm:flex-initial items-center justify-center gap-1 rounded-xl bg-emerald-500 px-3.5 py-2.5 sm:py-2 text-xs font-bold text-white hover:bg-emerald-600 transition-colors shadow-2xs disabled:opacity-50"
                      >
                        <CheckCircle2 size={13} />
                        ทำเครื่องหมายจัดการแล้ว
                      </button>

                      <button
                        type="button"
                        onClick={() => handleResolve(item, 'dismissed')}
                        disabled={isLoading}
                        className="flex flex-1 sm:flex-initial items-center justify-center gap-1 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 sm:py-2 text-xs font-semibold text-gray-600 hover:bg-gray-100 transition-colors disabled:opacity-50"
                      >
                        <XCircle size={13} />
                        เพิกเฉย
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Resolve / Dismiss Note Modal */}
      {resolveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setResolveTarget(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const { report, resolution } = resolveTarget;
              setResolveTarget(null);
              submitResolve(report, resolution, resolveNote.trim());
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 sm:p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold text-gray-900">
              {resolveTarget.resolution === 'dismissed' ? 'ยืนยันการเพิกเฉยคำร้อง' : 'บันทึกผลการจัดการรายงาน'}
            </h3>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">บันทึกการดำเนินการของแอดมิน (ถ้ามี)</label>
              <textarea
                value={resolveNote}
                onChange={(e) => setResolveNote(e.target.value)}
                rows={3}
                className="w-full resize-none rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs outline-none focus:border-orange-400 focus:bg-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResolveTarget(null)}
                className="flex-1 sm:flex-initial rounded-xl border border-gray-200 px-4 py-2 text-xs font-semibold text-gray-600"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className={`flex-1 sm:flex-initial rounded-xl px-4 py-2 text-xs font-bold text-white ${
                  resolveTarget.resolution === 'dismissed' ? 'bg-gray-700 hover:bg-gray-800' : 'bg-emerald-500 hover:bg-emerald-600'
                }`}
              >
                ยืนยัน
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={!!takeDownReport}
        title={`ยืนยันการปลดและลบ${(takeDownReport?.target_type || takeDownReport?.type) === 'wanted_post' ? 'โพสต์ตามหา' : 'สินค้า'}`}
        description={`ต้องการปลดและลบ "${takeDownReport?.target_title || takeDownReport?.targetTitle || takeDownReport?.target_id}" ออกจากระบบทันทีใช่หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้`}
        confirmLabel="ปลดและลบรายการ"
        cancelLabel="ยกเลิก"
        variant="danger"
        loading={actionLoadingId !== null}
        onConfirm={confirmTakeDown}
        onClose={() => setTakeDownReport(null)}
      />
    </div>
  );
}
