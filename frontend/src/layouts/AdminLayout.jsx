import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Outlet, NavLink, useNavigate, useLocation, Link } from 'react-router-dom';
import {
  LayoutDashboard, Users, ShoppingBag, Search, Package, Star,
  ShieldCheck, LogOut, ShieldAlert, Store, History, Trophy, Menu, X,
  Bell, Check, CheckCheck, Headset, ChevronRight
} from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/lib/api';
import { getSocket, authenticateSocketNow } from '@/services/socket';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import logoImg from '@/assets/logo.png';

const SECTION_META = {
  users: { label: 'ผู้ใช้สมัครใหม่', path: '/admin/users' },
  listings: { label: 'ประกาศสินค้าใหม่', path: '/admin/listings' },
  wantedPosts: { label: 'โพสต์ตามหาสินค้าใหม่', path: '/admin/wanted-posts' },
  reviews: { label: 'รีวิวใหม่', path: '/admin/reviews' },
  disputes: { label: 'รายงานและแจ้งปัญหา', path: '/admin/disputes' },
};

const SECTION_BY_PATH = {
  '/admin/users': 'users',
  '/admin/listings': 'listings',
  '/admin/wanted-posts': 'wantedPosts',
  '/admin/reviews': 'reviews',
  '/admin/disputes': 'disputes',
};

function parseUtcMs(dateStr) {
  if (!dateStr) return 0;
  const str = String(dateStr);
  const hasTz = /Z$|[+-]\d{2}:?\d{2}$/.test(str);
  const normalized = str.includes(' ') && !str.includes('T') ? str.replace(' ', 'T') : str;
  const ms = new Date(hasTz ? normalized : `${normalized}Z`).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function formatTimeAgo(dateStr) {
  const ms = parseUtcMs(dateStr);
  if (!ms) return '';
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'เมื่อสักครู่';
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ชม. ที่แล้ว`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} วันที่แล้ว`;
  return new Date(ms).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
}

function loadReadState(storageKey) {
  const empty = { readIds: [], readAllBefore: null, sectionReadBefore: {} };
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    return {
      readIds: Array.isArray(parsed?.readIds) ? parsed.readIds.slice(-500) : [],
      readAllBefore: typeof parsed?.readAllBefore === 'number' ? parsed.readAllBefore : null,
      sectionReadBefore:
        parsed?.sectionReadBefore && typeof parsed.sectionReadBefore === 'object'
          ? parsed.sectionReadBefore
          : {},
    };
  } catch (_) {
    return empty;
  }
}

function saveReadState(storageKey, state) {
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        readIds: (state.readIds || []).slice(-500),
        readAllBefore: state.readAllBefore ?? null,
        sectionReadBefore: state.sectionReadBefore || {},
      })
    );
  } catch (_) {}
}

function isItemUnread(item, readState) {
  if (!item?.uid) return false;
  if ((readState.readIds || []).includes(item.uid)) return false;
  const itemMs = parseUtcMs(item.createdAt);
  if (readState.readAllBefore != null && itemMs <= readState.readAllBefore) return false;
  const secBefore = readState.sectionReadBefore?.[item.section];
  if (secBefore != null && itemMs <= secBefore) return false;
  return true;
}

const formatBadgeCount = (count) => (count > 99 ? '99+' : String(count));

function getCategoryStyle(category) {
  switch (category) {
    case 'report':
      return { icon: ShieldAlert, cls: 'bg-red-50 text-red-600 border-red-200', label: 'รายงาน' };
    case 'support':
      return { icon: Headset, cls: 'bg-amber-50 text-amber-600 border-amber-200', label: 'ศูนย์ช่วยเหลือ' };
    case 'user':
      return { icon: Users, cls: 'bg-blue-50 text-blue-600 border-blue-200', label: 'ผู้ใช้ใหม่' };
    case 'listing':
      return { icon: ShoppingBag, cls: 'bg-orange-50 text-orange-600 border-orange-200', label: 'สินค้าใหม่' };
    case 'wanted':
      return { icon: Search, cls: 'bg-purple-50 text-purple-600 border-purple-200', label: 'ตามหาสินค้า' };
    case 'review':
      return { icon: Star, cls: 'bg-emerald-50 text-emerald-600 border-emerald-200', label: 'รีวิวใหม่' };
    default:
      return { icon: Bell, cls: 'bg-gray-100 text-gray-600 border-gray-200', label: 'แจ้งเตือน' };
  }
}

export function AdminLayout() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const storeToken = useAuthStore((s) => s.token);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const location = useLocation();
  const token = storeToken || localStorage.getItem('cm_admin_token') || localStorage.getItem('cm_token');
  const readStorageKey = `cm_admin_notif_read_${user?.id || user?.email || 'admin'}`;

  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [bellFilter, setBellFilter] = useState('unread'); // 'unread' | 'all'
  const [notifications, setNotifications] = useState([]);
  const [pendingCounts, setPendingCounts] = useState({
    pendingReports: 0,
    pendingSupportTickets: 0,
    pendingDisputes: 0,
  });
  const [readState, setReadState] = useState(() => loadReadState(readStorageKey));
  const [fetchError, setFetchError] = useState('');

  const fetchTimerRef = useRef(null);
  const bellRef = useRef(null);

  useEffect(() => {
    setReadState(loadReadState(readStorageKey));
  }, [readStorageKey]);

  useEffect(() => {
    // ถ้าไม่ได้ล็อกอิน หรือไม่ใช่ admin ให้เด้งไปหน้า login
    if (!isAuthenticated || user?.role !== 'admin') {
      navigate('/login', { replace: true });
    }
  }, [isAuthenticated, user?.role, navigate]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (bellRef.current && !bellRef.current.contains(e.target)) {
        setBellOpen(false);
      }
    };
    if (bellOpen) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [bellOpen]);

  const fetchAdminNotifications = useCallback(async () => {
    if (!isAuthenticated || user?.role !== 'admin' || !token) return;
    try {
      const res = await api.adminGetNotifications(token, 20);
      if (Array.isArray(res?.notifications)) {
        setNotifications(res.notifications);
      }
      if (res?.pendingCounts) {
        setPendingCounts(res.pendingCounts);
      }
      setFetchError('');
    } catch (err) {
      setFetchError(err?.message || 'โหลดรายการแจ้งเตือนไม่สำเร็จ');
    }
  }, [isAuthenticated, user?.role, token]);

  useEffect(() => {
    if (!isAuthenticated || user?.role !== 'admin') return;
    fetchAdminNotifications();
  }, [location.pathname, isAuthenticated, user?.role, fetchAdminNotifications]);

  useEffect(() => {
    if (!isAuthenticated || user?.role !== 'admin' || !token) return;

    const socket = getSocket();
    authenticateSocketNow();

    const scheduleRefresh = () => {
      if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
      fetchTimerRef.current = setTimeout(() => {
        fetchAdminNotifications();
      }, 200);
    };

    const handleRefreshEvent = () => fetchAdminNotifications();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') fetchAdminNotifications();
    };

    socket.on('admin_badge_update', scheduleRefresh);
    window.addEventListener('cm-admin-badges-refresh', handleRefreshEvent);
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = setInterval(fetchAdminNotifications, 30000);

    return () => {
      if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
      socket.off('admin_badge_update', scheduleRefresh);
      window.removeEventListener('cm-admin-badges-refresh', handleRefreshEvent);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(intervalId);
    };
  }, [isAuthenticated, user?.role, token, fetchAdminNotifications]);

  const markOneRead = useCallback((uid) => {
    if (!uid) return;
    setReadState((prev) => {
      if (prev.readIds.includes(uid)) return prev;
      const next = { ...prev, readIds: [...prev.readIds, uid].slice(-500) };
      saveReadState(readStorageKey, next);
      return next;
    });
  }, [readStorageKey]);

  const markAllRead = useCallback(() => {
    const maxItemMs = notifications.reduce(
      (max, item) => Math.max(max, parseUtcMs(item.createdAt)),
      0
    );
    const cutoff = Math.max(Date.now(), maxItemMs);
    setReadState((prev) => {
      const next = {
        ...prev,
        readAllBefore: cutoff,
      };
      saveReadState(readStorageKey, next);
      return next;
    });
  }, [notifications, readStorageKey]);

  const markSectionRead = useCallback((section) => {
    if (!section) return;
    const maxSectionMs = notifications
      .filter((n) => n.section === section)
      .reduce((max, item) => Math.max(max, parseUtcMs(item.createdAt)), 0);
    const cutoff = Math.max(Date.now(), maxSectionMs);
    setReadState((prev) => {
      const next = {
        ...prev,
        sectionReadBefore: {
          ...(prev.sectionReadBefore || {}),
          [section]: cutoff,
        },
      };
      saveReadState(readStorageKey, next);
      return next;
    });
  }, [notifications, readStorageKey]);

  const {
    enrichedNotifications,
    unreadCount,
    unreadBySection,
    unreadByCategory,
  } = useMemo(() => {
    const bySection = { users: 0, listings: 0, wantedPosts: 0, reviews: 0, disputes: 0 };
    const byCategory = { report: 0, support: 0, user: 0, listing: 0, wanted: 0, review: 0 };
    let unread = 0;

    const enriched = notifications.map((item) => {
      const isUnread = isItemUnread(item, readState);
      if (isUnread) {
        unread += 1;
        if (bySection[item.section] !== undefined) bySection[item.section] += 1;
        if (byCategory[item.category] !== undefined) byCategory[item.category] += 1;
      }
      return { ...item, isUnread };
    });

    return {
      enrichedNotifications: enriched,
      unreadCount: unread,
      unreadBySection: bySection,
      unreadByCategory: byCategory,
    };
  }, [notifications, readState]);

  const disputesBadgeCount = Math.max(
    unreadBySection.disputes || 0,
    pendingCounts.pendingDisputes || 0
  );

  const navItems = [
    { label: 'ภาพรวมระบบ', sub: 'Dashboard', path: '/admin', icon: LayoutDashboard, end: true, badge: 0 },
    { label: 'จัดการผู้ใช้งาน', sub: 'Users', path: '/admin/users', icon: Users, badge: unreadBySection.users, badgeTitle: 'ผู้ใช้ใหม่ที่ยังไม่อ่าน' },
    { label: 'จัดการประกาศสินค้า', sub: 'Listings', path: '/admin/listings', icon: ShoppingBag, badge: unreadBySection.listings, badgeTitle: 'สินค้าใหม่ที่ยังไม่อ่าน' },
    { label: 'จัดการโพสต์ตามหาสินค้า', sub: 'Wanted Posts', path: '/admin/wanted-posts', icon: Search, badge: unreadBySection.wantedPosts, badgeTitle: 'โพสต์ตามหาใหม่ที่ยังไม่อ่าน' },
    { label: 'จัดการรีวิวสินค้า/ผู้ใช้', sub: 'Reviews', path: '/admin/reviews', icon: Star, badge: unreadBySection.reviews, badgeTitle: 'รีวิวใหม่ที่ยังไม่อ่าน' },
    { label: 'สถิติหมวดหมู่สินค้า', sub: 'Categories', path: '/admin/categories', icon: Package, badge: 0 },
    { label: 'อันดับผู้ขายสูงสุด', sub: 'Top Sellers', path: '/admin/top-sellers', icon: Trophy, badge: 0 },
    { label: 'รายงานและแจ้งปัญหา', sub: 'Reports & Help', path: '/admin/disputes', icon: ShieldAlert, badge: disputesBadgeCount, badgeTitle: 'รอตรวจสอบ / ยังไม่อ่าน' },
    { label: 'ประวัติการทำงานแอดมิน', sub: 'Audit Log', path: '/admin/audit-log', icon: History, badge: 0 },
  ];

  const totalSidebarAlerts =
    (unreadBySection.users || 0) +
    (unreadBySection.listings || 0) +
    (unreadBySection.wantedPosts || 0) +
    (unreadBySection.reviews || 0) +
    disputesBadgeCount;

  const visibleBellItems =
    bellFilter === 'unread'
      ? enrichedNotifications.filter((n) => n.isUnread)
      : enrichedNotifications;

  const currentSection = SECTION_BY_PATH[location.pathname];
  const currentSectionUnread = currentSection ? unreadBySection[currentSection] || 0 : 0;

  const handleNotificationClick = (item) => {
    markOneRead(item.uid);
    setBellOpen(false);
    if (item.link) navigate(item.link);
  };

  const confirmLogout = () => {
    setShowLogoutConfirm(false);
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col bg-gray-50 text-gray-900">
      {/* Top Admin Bar */}
      <header className="sticky top-0 z-30 flex h-14 sm:h-16 items-center justify-between gap-2 border-b border-gray-200 bg-white px-3 sm:px-4 md:px-6 shadow-sm">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-gray-50 text-gray-700 hover:bg-orange-50 hover:text-orange-600 transition-colors"
            aria-label="เปิดเมนูแอดมิน"
          >
            {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
            {!mobileMenuOpen && totalSidebarAlerts > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-extrabold text-white shadow-xs">
                {formatBadgeCount(totalSidebarAlerts)}
              </span>
            )}
          </button>
          <Link to="/admin" className="flex shrink-0 items-center">
            <img
              src={logoImg}
              alt="RmutiMarket"
              className="h-8 sm:h-10 w-auto object-contain"
            />
          </Link>
          <div>
            <span className="font-extrabold text-sm sm:text-base tracking-tight text-gray-900">RmutiMarket</span>
            <span className="ml-1.5 sm:ml-2 text-[9px] sm:text-[10px] bg-orange-100 text-orange-600 px-1.5 sm:px-2 py-0.5 rounded-full border border-orange-200 font-bold">
              ADMIN
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 text-xs">
          {/* Admin Notification Bell */}
          <div className="relative" ref={bellRef}>
            <button
              type="button"
              onClick={() => {
                setBellOpen((prev) => {
                  const next = !prev;
                  if (next) fetchAdminNotifications();
                  return next;
                });
              }}
              className={`relative flex h-9 items-center gap-1.5 rounded-xl border px-2.5 sm:px-3 font-bold transition-colors shadow-2xs ${
                bellOpen
                  ? 'border-orange-500 bg-orange-50 text-orange-600'
                  : 'border-gray-200 bg-white text-gray-700 hover:bg-orange-50 hover:border-orange-200 hover:text-orange-600'
              }`}
              aria-label="แจ้งเตือนแอดมิน"
              title="รายการใหม่ที่ยังไม่ได้กดอ่าน"
            >
              <Bell size={16} className={unreadCount > 0 ? 'text-orange-600' : 'text-gray-500'} />
              <span className="hidden lg:inline">แจ้งเตือน</span>
              {unreadCount > 0 && (
                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-extrabold text-white">
                  {formatBadgeCount(unreadCount)}
                </span>
              )}
            </button>

            {bellOpen && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-black/35 sm:hidden"
                  onClick={() => setBellOpen(false)}
                />
                <div
                  style={{ width: 'min(420px, calc(100vw - 24px))' }}
                  className="fixed left-3 right-3 top-16 z-50 sm:absolute sm:inset-auto sm:left-auto sm:right-0 sm:top-full sm:mt-2 rounded-2xl border border-gray-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[82vh] sm:max-h-[34rem]"
                >
                  {/* Header */}
                  <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50/80 px-4 py-3 shrink-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-extrabold text-gray-900">แจ้งเตือนผู้ดูแลระบบ</h3>
                      {unreadCount > 0 && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-600">
                          {unreadCount} ยังไม่อ่าน
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={markAllRead}
                          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-orange-600 hover:bg-orange-50 transition-colors"
                        >
                          <CheckCheck size={14} />
                          อ่านทั้งหมด
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setBellOpen(false)}
                        className="sm:hidden rounded-lg p-1 text-gray-400 hover:bg-gray-100"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>

                  {/* Category breakdown summary + Filter tabs */}
                  <div className="border-b border-gray-100 bg-white px-3.5 py-2.5 space-y-2 shrink-0">
                    {unreadCount > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {unreadByCategory.report > 0 && (
                          <span className="rounded-lg bg-red-50 border border-red-200 px-2 py-0.5 text-[10px] font-bold text-red-600">
                            รายงาน {unreadByCategory.report}
                          </span>
                        )}
                        {unreadByCategory.support > 0 && (
                          <span className="rounded-lg bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                            แจ้งปัญหา {unreadByCategory.support}
                          </span>
                        )}
                        {unreadByCategory.user > 0 && (
                          <span className="rounded-lg bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-bold text-blue-600">
                            ผู้ใช้ใหม่ {unreadByCategory.user}
                          </span>
                        )}
                        {unreadByCategory.listing > 0 && (
                          <span className="rounded-lg bg-orange-50 border border-orange-200 px-2 py-0.5 text-[10px] font-bold text-orange-600">
                            สินค้าใหม่ {unreadByCategory.listing}
                          </span>
                        )}
                        {unreadByCategory.wanted > 0 && (
                          <span className="rounded-lg bg-purple-50 border border-purple-200 px-2 py-0.5 text-[10px] font-bold text-purple-600">
                            ตามหา {unreadByCategory.wanted}
                          </span>
                        )}
                        {unreadByCategory.review > 0 && (
                          <span className="rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            รีวิว {unreadByCategory.review}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBellFilter('unread')}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                          bellFilter === 'unread'
                            ? 'bg-orange-500 text-white'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        }`}
                      >
                        ยังไม่อ่าน ({unreadCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setBellFilter('all')}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                          bellFilter === 'all'
                            ? 'bg-orange-500 text-white'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        }`}
                      >
                        ทั้งหมด ({enrichedNotifications.length})
                      </button>
                    </div>
                  </div>

                  {/* Items List */}
                  <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
                    {fetchError ? (
                      <div className="p-6 text-center text-xs text-red-600">
                        <p className="font-bold">ไม่สามารถโหลดแจ้งเตือนได้</p>
                        <p className="mt-1 text-[11px] text-gray-500">{fetchError}</p>
                      </div>
                    ) : visibleBellItems.length === 0 ? (
                      <div className="py-10 px-4 text-center">
                        <div className="mx-auto mb-2 flex h-11 w-11 items-center justify-center rounded-2xl bg-gray-100 text-gray-400">
                          <Bell size={22} />
                        </div>
                        <p className="text-xs font-bold text-gray-700">
                          {bellFilter === 'unread' ? 'ไม่มีรายการใหม่ที่ยังไม่ได้กดอ่าน' : 'ยังไม่มีรายการแจ้งเตือน'}
                        </p>
                        <p className="mt-0.5 text-[11px] text-gray-400">
                          เมื่อมีผู้ใช้ใหม่ สินค้าใหม่ รีวิว รายงาน หรือแจ้งปัญหา ระบบจะแสดงที่นี่
                        </p>
                      </div>
                    ) : (
                      visibleBellItems.map((item) => {
                        const style = getCategoryStyle(item.category);
                        const CatIcon = style.icon;
                        return (
                          <div
                            key={item.uid}
                            className={`flex items-start gap-3 px-4 py-3 transition-colors ${
                              item.isUnread
                                ? 'bg-orange-50/45 hover:bg-orange-50'
                                : 'bg-white hover:bg-gray-50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleNotificationClick(item)}
                              className="flex flex-1 items-start gap-3 text-left min-w-0"
                            >
                              <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${style.cls}`}>
                                <CatIcon size={16} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold border ${style.cls}`}>
                                    {style.label}
                                  </span>
                                  {item.isPending && (
                                    <span className="rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-bold text-red-600">
                                      รอจัดการ
                                    </span>
                                  )}
                                  <span className="text-[10px] text-gray-400 ml-auto shrink-0">
                                    {formatTimeAgo(item.createdAt)}
                                  </span>
                                </div>
                                <p className={`mt-1 text-xs leading-snug line-clamp-1 ${item.isUnread ? 'font-bold text-gray-900' : 'font-semibold text-gray-700'}`}>
                                  {item.title}
                                </p>
                                <p className="mt-0.5 text-[11px] text-gray-500 line-clamp-1">
                                  {item.message}
                                </p>
                              </div>
                            </button>

                            <div className="flex flex-col items-center gap-1 shrink-0 pt-1">
                              {item.isUnread && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    markOneRead(item.uid);
                                  }}
                                  title="ทำเครื่องหมายว่าอ่านแล้ว"
                                  className="flex h-6 w-6 items-center justify-center rounded-lg border border-orange-200 bg-white text-orange-600 hover:bg-orange-500 hover:text-white transition-colors"
                                >
                                  <Check size={12} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleNotificationClick(item)}
                                className="text-gray-300 hover:text-orange-500"
                                aria-label="เปิดดู"
                              >
                                <ChevronRight size={14} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          <Link
            to="/"
            className="flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-2.5 sm:px-3 py-1.5 font-bold text-xs text-orange-700 hover:bg-orange-100 transition-colors shadow-2xs"
            title="ไปดูหน้าร้านค้า / หน้าผู้ใช้งานทั่วไป"
          >
            <Store size={15} className="text-orange-600" />
            <span className="hidden sm:inline">ไปหน้าร้านค้า / หน้าผู้ใช้</span>
            <span className="sm:hidden">หน้าร้านค้า</span>
          </Link>

          <div className="hidden md:flex items-center gap-2 rounded-xl bg-gray-100 px-3 py-1.5 border border-gray-200 text-gray-700">
            <ShieldCheck size={15} className="text-orange-500" />
            <span>ผู้ดูแลระบบ: <strong className="text-gray-900">{user?.name || user?.display_name || user?.username || 'Admin มทร.อีสาน'}</strong></span>
          </div>

          <button
            onClick={() => setShowLogoutConfirm(true)}
            className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-2.5 sm:px-3 py-1.5 font-bold text-xs text-red-600 hover:bg-red-500 hover:text-white transition-colors shadow-2xs"
            title="ออกจากระบบ"
          >
            <LogOut size={14} />
            <span className="hidden sm:inline">ออกจากระบบ</span>
          </button>
        </div>
      </header>

      {/* Mobile Slide-down Menu Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-40 flex flex-col bg-black/40 backdrop-blur-[1px]" onClick={() => setMobileMenuOpen(false)}>
          <div
            className="w-full max-h-[85vh] overflow-y-auto bg-white border-b border-gray-200 shadow-xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2 text-xs text-gray-700 min-w-0">
                <ShieldCheck size={16} className="text-orange-500 shrink-0" />
                <span className="truncate">
                  ผู้ดูแลระบบ: <strong className="text-gray-900">{user?.name || user?.display_name || user?.username || 'Admin มทร.อีสาน'}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100"
                aria-label="ปิดเมนู"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.end}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-all ${
                        isActive
                          ? 'border-orange-500 bg-orange-500 text-white shadow-sm'
                          : 'border-gray-100 bg-gray-50 text-gray-700 hover:bg-orange-50 hover:border-orange-200'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon size={16} className={isActive ? 'text-white shrink-0' : 'text-orange-500 shrink-0'} />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold leading-tight truncate">{item.label}</div>
                          <div className={`text-[10px] truncate ${isActive ? 'text-orange-100' : 'text-gray-400'}`}>
                            {item.sub}
                          </div>
                        </div>
                        {item.badge > 0 && (
                          <span
                            title={item.badgeTitle}
                            className={`ml-auto inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold ${
                              isActive ? 'bg-white text-orange-600' : 'bg-red-500 text-white'
                            }`}
                          >
                            {formatBadgeCount(item.badge)}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
              <Link
                to="/"
                onClick={() => setMobileMenuOpen(false)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 py-2.5 text-xs font-bold text-orange-700"
              >
                <Store size={15} /> ไปหน้าร้านค้า
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setShowLogoutConfirm(true);
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 py-2.5 text-xs font-bold text-red-600"
              >
                <LogOut size={15} /> ออกจากระบบ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Admin Quick Navigation */}
      <nav className="md:hidden sticky top-14 z-20 flex items-center gap-1.5 overflow-x-auto scrollbar-hide border-b border-gray-200 bg-white px-3 py-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              className={({ isActive }) =>
                `flex items-center gap-1.5 shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
                  isActive
                    ? 'bg-orange-500 text-white shadow-xs'
                    : 'bg-gray-50 text-gray-600 hover:bg-orange-50 hover:text-orange-600'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon size={14} />
                  <span>{item.label}</span>
                  {item.badge > 0 && (
                    <span
                      title={item.badgeTitle}
                      className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-extrabold ${
                        isActive ? 'bg-white text-orange-600' : 'bg-red-500 text-white'
                      }`}
                    >
                      {formatBadgeCount(item.badge)}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Main Admin Workspace */}
      <div className="flex flex-1 min-w-0">
        {/* Admin Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-gray-200 bg-white p-4 md:flex flex-col justify-between shadow-sm">
          <div>
            <p className="mb-3 px-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">เมนูหลัก</p>
            <nav className="flex flex-col gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.end}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
                        isActive
                          ? 'bg-orange-500 text-white shadow-md shadow-orange-100'
                          : 'text-gray-600 hover:bg-orange-50 hover:text-orange-600'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon size={16} className={isActive ? 'text-white shrink-0' : 'text-gray-400 shrink-0'} />
                        <div className="min-w-0 flex-1">
                          <div>{item.label}</div>
                          <div className={`text-[9px] font-normal ${isActive ? 'text-orange-100' : 'text-gray-400'}`}>
                            {item.sub}
                          </div>
                        </div>
                        {item.badge > 0 && (
                          <span
                            title={item.badgeTitle}
                            className={`ml-auto inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold shadow-xs ${
                              isActive ? 'bg-white text-orange-600' : 'bg-red-500 text-white'
                            }`}
                          >
                            {formatBadgeCount(item.badge)}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </nav>
          </div>

          <div className="rounded-xl bg-orange-50 border border-orange-100 p-3">
            <p className="text-[10px] font-bold text-orange-700 mb-1 flex items-center gap-1">
              <ShieldAlert size={12} className="text-orange-600" /> Admin Zone
            </p>
            <p className="text-[9px] text-orange-500 leading-relaxed">
              หน้านี้จำกัดสำหรับผู้ดูแลระบบเท่านั้น การกระทำทั้งหมดถูกบันทึก
            </p>
          </div>
        </aside>

        {/* Content View */}
        <main className="flex-1 min-w-0 p-3 sm:p-4 md:p-6 pb-8 overflow-y-auto bg-gray-50">
          {currentSection && currentSectionUnread > 0 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-2.5 text-xs text-orange-800 shadow-2xs">
              <div className="flex items-center gap-2 font-semibold">
                <Bell size={15} className="text-orange-600 shrink-0" />
                <span>
                  มี<strong>{SECTION_META[currentSection]?.label}</strong>เข้ามาใหม่{' '}
                  <strong>{currentSectionUnread}</strong> รายการที่ยังไม่ได้กดอ่าน
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBellFilter('unread');
                    setBellOpen(true);
                  }}
                  className="rounded-lg border border-orange-300 bg-white px-2.5 py-1 text-[11px] font-bold text-orange-700 hover:bg-orange-100 transition-colors"
                >
                  ดูรายละเอียด
                </button>
                <button
                  type="button"
                  onClick={() => markSectionRead(currentSection)}
                  className="flex items-center gap-1 rounded-lg bg-orange-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-orange-600 transition-colors"
                >
                  <CheckCheck size={13} />
                  อ่านหมวดนี้ทั้งหมดแล้ว
                </button>
              </div>
            </div>
          )}
          <Outlet />
        </main>
      </div>

      <ConfirmDialog
        open={showLogoutConfirm}
        title="ยืนยันการออกจากระบบ"
        description="คุณต้องการออกจากระบบผู้ดูแลระบบใช่หรือไม่?"
        confirmLabel="ออกจากระบบ"
        cancelLabel="ยกเลิก"
        variant="danger"
        onConfirm={confirmLogout}
        onClose={() => setShowLogoutConfirm(false)}
      />
    </div>
  );
}
