import { useState, useEffect, useCallback, useRef } from 'react';
import { Outlet, NavLink, useNavigate, useLocation, Link } from 'react-router-dom';
import {
  LayoutDashboard, Users, ShoppingBag, Search, Package, Star,
  ShieldCheck, LogOut, ShieldAlert, Store, History, Trophy, Menu, X
} from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/lib/api';
import { getSocket, authenticateSocketNow } from '@/services/socket';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import logoImg from '@/assets/logo.png';

const SEEN_SECTION_BY_PATH = {
  '/admin/users': 'users',
  '/admin/listings': 'listings',
  '/admin/wanted-posts': 'wantedPosts',
  '/admin/reviews': 'reviews',
};

function getDefaultSeenTimestamps() {
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return {
    users: dayAgo,
    listings: dayAgo,
    wantedPosts: dayAgo,
    reviews: dayAgo,
  };
}

function loadSeenTimestamps(storageKey) {
  const fallback = getDefaultSeenTimestamps();
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      localStorage.setItem(storageKey, JSON.stringify(fallback));
      return fallback;
    }
    const parsed = JSON.parse(raw);
    let changed = false;
    for (const key of Object.keys(fallback)) {
      if (!parsed?.[key] || Number.isNaN(new Date(parsed[key]).getTime())) {
        parsed[key] = fallback[key];
        changed = true;
      }
    }
    if (changed) localStorage.setItem(storageKey, JSON.stringify(parsed));
    return parsed;
  } catch (_) {
    return fallback;
  }
}

const formatBadgeCount = (count) => (count > 99 ? '99+' : String(count));

export function AdminLayout() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const storeToken = useAuthStore((s) => s.token);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const location = useLocation();
  const token = storeToken || localStorage.getItem('cm_admin_token') || localStorage.getItem('cm_token');
  const seenStorageKey = `cm_admin_seen_${user?.id || user?.email || 'admin'}`;
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [badges, setBadges] = useState({
    pendingReports: 0,
    pendingSupportTickets: 0,
    pendingDisputes: 0,
    newUsers: 0,
    newListings: 0,
    newWantedPosts: 0,
    newReviews: 0,
    total: 0,
  });
  const fetchTimerRef = useRef(null);

  useEffect(() => {
    // ถ้าไม่ได้ล็อกอิน หรือไม่ใช่ admin ให้เด้งไปหน้า login
    if (!isAuthenticated || user?.role !== 'admin') {
      navigate('/login', { replace: true });
    }
  }, [isAuthenticated, user?.role, navigate]);

  const fetchAdminBadges = useCallback(async () => {
    if (!isAuthenticated || user?.role !== 'admin' || !token) return;
    const seen = loadSeenTimestamps(seenStorageKey);
    try {
      const res = await api.adminGetBadges(token, {
        usersSince: seen.users,
        listingsSince: seen.listings,
        wantedPostsSince: seen.wantedPosts,
        reviewsSince: seen.reviews,
      });
      if (res?.badges) {
        setBadges(res.badges);
      }
    } catch (_) {
      // ignore transient errors during background badge refresh
    }
  }, [isAuthenticated, user?.role, token, seenStorageKey]);

  const markPathSeen = useCallback((pathname) => {
    const section = SEEN_SECTION_BY_PATH[pathname];
    if (!section) return;
    const current = loadSeenTimestamps(seenStorageKey);
    current[section] = new Date().toISOString();
    try {
      localStorage.setItem(seenStorageKey, JSON.stringify(current));
    } catch (_) {}
    setBadges((prev) => ({
      ...prev,
      ...(section === 'users' ? { newUsers: 0 } : {}),
      ...(section === 'listings' ? { newListings: 0 } : {}),
      ...(section === 'wantedPosts' ? { newWantedPosts: 0 } : {}),
      ...(section === 'reviews' ? { newReviews: 0 } : {}),
    }));
  }, [seenStorageKey]);

  useEffect(() => {
    if (!isAuthenticated || user?.role !== 'admin') return;
    markPathSeen(location.pathname);
    fetchAdminBadges();
  }, [location.pathname, isAuthenticated, user?.role, markPathSeen, fetchAdminBadges]);

  useEffect(() => {
    if (!isAuthenticated || user?.role !== 'admin' || !token) return;

    const socket = getSocket();
    authenticateSocketNow();

    const scheduleRefresh = () => {
      if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
      fetchTimerRef.current = setTimeout(() => {
        fetchAdminBadges();
      }, 200);
    };

    const handleRefreshEvent = () => fetchAdminBadges();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') fetchAdminBadges();
    };

    socket.on('admin_badge_update', scheduleRefresh);
    window.addEventListener('cm-admin-badges-refresh', handleRefreshEvent);
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = setInterval(fetchAdminBadges, 30000);

    return () => {
      if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
      socket.off('admin_badge_update', scheduleRefresh);
      window.removeEventListener('cm-admin-badges-refresh', handleRefreshEvent);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(intervalId);
    };
  }, [isAuthenticated, user?.role, token, fetchAdminBadges]);

  const confirmLogout = () => {
    setShowLogoutConfirm(false);
    logout();
    navigate('/login', { replace: true });
  };

  const navItems = [
    { label: 'ภาพรวมระบบ', sub: 'Dashboard', path: '/admin', icon: LayoutDashboard, end: true, badge: 0 },
    { label: 'จัดการผู้ใช้งาน', sub: 'Users', path: '/admin/users', icon: Users, badge: badges.newUsers || 0, badgeTitle: 'ผู้ใช้ใหม่' },
    { label: 'จัดการประกาศสินค้า', sub: 'Listings', path: '/admin/listings', icon: ShoppingBag, badge: badges.newListings || 0, badgeTitle: 'สินค้าใหม่' },
    { label: 'จัดการโพสต์ตามหาสินค้า', sub: 'Wanted Posts', path: '/admin/wanted-posts', icon: Search, badge: badges.newWantedPosts || 0, badgeTitle: 'โพสต์ตามหาใหม่' },
    { label: 'จัดการรีวิวสินค้า/ผู้ใช้', sub: 'Reviews', path: '/admin/reviews', icon: Star, badge: badges.newReviews || 0, badgeTitle: 'รีวิวใหม่' },
    { label: 'สถิติหมวดหมู่สินค้า', sub: 'Categories', path: '/admin/categories', icon: Package, badge: 0 },
    { label: 'อันดับผู้ขายสูงสุด', sub: 'Top Sellers', path: '/admin/top-sellers', icon: Trophy, badge: 0 },
    { label: 'รายงานและแจ้งปัญหา', sub: 'Reports & Help', path: '/admin/disputes', icon: ShieldAlert, badge: badges.pendingDisputes || 0, badgeTitle: 'รอตรวจสอบ' },
    { label: 'ประวัติการทำงานแอดมิน', sub: 'Audit Log', path: '/admin/audit-log', icon: History, badge: 0 },
  ];

  const totalAlerts =
    (badges.pendingDisputes || 0) +
    (badges.newUsers || 0) +
    (badges.newListings || 0) +
    (badges.newWantedPosts || 0) +
    (badges.newReviews || 0);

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
            {!mobileMenuOpen && totalAlerts > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-extrabold text-white shadow-xs">
                {formatBadgeCount(totalAlerts)}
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

      {/* Mobile Admin Navigation */}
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
                    onClick={() => {
                      markPathSeen(item.path);
                      setMobileMenuOpen(false);
                    }}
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
              onClick={() => markPathSeen(item.path)}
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
                    onClick={() => markPathSeen(item.path)}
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
