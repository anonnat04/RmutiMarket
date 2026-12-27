import { useEffect, useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronRight, Sparkles, Pencil, RefreshCw } from 'lucide-react';
import { ProductCard } from '@/components/product/ProductCard';
import { useWishlistStore } from '@/store/cartWishlistStore';
import { useFeedStore } from '@/store/feedStore';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/lib/api';

export function RecommendedProducts({ products = [], loading, hasMore = false, loadingMore = false, onLoadMore }) {
  const location = useLocation();
  const wishlistIds = useWishlistStore((s) => s.productIds);
  const viewCounts = useFeedStore((s) => s.viewCounts);
  const likedCategories = useFeedStore((s) => s.likedCategories);
  const searchKeywords = useFeedStore((s) => s.searchKeywords);
  const seededInterests = useFeedStore((s) => s.seededInterests);
  const seedInterests = useFeedStore((s) => s.seedInterests);
  const interests = useAuthStore((s) => s.interests);
  const setInterests = useAuthStore((s) => s.setInterests);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id;
  const username = user?.username ? String(user.username).replace(/^@+/, '').trim().toLowerCase() : null;

  // ดึงความสนใจล่าสุดจาก DB ทุกครั้งที่เข้าหน้าแรกหรือกลับมาจากการแก้ไข
  useEffect(() => {
    const authToken = token || localStorage.getItem('cm_token') || localStorage.getItem('token');
    if (!authToken) return;
    let active = true;
    api
      .getInterests(authToken)
      .then((res) => {
        if (!active || !Array.isArray(res?.interests)) return;
        const latest = res.interests.map((n) => Number(n)).filter(Number.isFinite);
        setInterests(latest);
        seedInterests(latest);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token, userId, location.state?.interestsUpdatedAt, setInterests, seedInterests]);

  // คำนวณการจัดลำดับสินค้าแนะนำตามความสนใจล่าสุดของผู้ใช้
  const smartProducts = useMemo(() => {
    if (!products || products.length === 0) return [];
    const eligibleProducts = products.filter((product) => {
      // ไม่แสดงสินค้าของตัวเองในสินค้าแนะนำ
      if (userId || username) {
        const sId = String(product.seller?.id || product.seller_id || product.sellerId || product.users?.id || '');
        if (userId && sId && sId === String(userId)) return false;
        const sUser = String(product.seller?.username || product.seller?.displayName || product.users?.username || '').replace(/^@+/, '').trim().toLowerCase();
        if (username && sUser && sUser === username) return false;
      }
      // ไม่แสดงสินค้าที่ขายแล้ว
      if (product.status === 'sold' || product.statusId === 3 || product.status_id === 3) return false;
      // ไม่แสดงสินค้าที่ติดจอง (แสดงเฉพาะสินค้าที่ว่างเท่านั้น)
      if (product.status === 'reserved' || product.statusId === 2 || product.status_id === 2 || String(product.statusName).includes('จอง')) return false;
      // ไม่แสดงสินค้าของผู้ขายที่ Trust Score < 50
      const sellerScore = product.seller?.trustScore ?? product.seller?.trust_score ?? 100;
      if (sellerScore < 50) return false;
      return true;
    });
    return useFeedStore.getState().getRecommendedFeed(eligibleProducts, wishlistIds, interests);
  }, [products, wishlistIds, viewCounts, likedCategories, searchKeywords, seededInterests, interests, userId, username]);

  // ตรวจสอบว่ามีการ personalize แล้วหรือยัง
  const hasInterests = interests && interests.length > 0;
  const hasPersonalization =
    hasInterests ||
    Object.keys(viewCounts).length > 0 ||
    wishlistIds.length > 0 ||
    (searchKeywords && searchKeywords.length > 0);

  return (
    <section>
      {/* ─── Section Header ─── */}
      <div className="mb-3.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-1.5 h-5 sm:h-6 bg-brand-500 rounded-full shrink-0" />
          <h2 className="text-base sm:text-lg font-black text-ink-900 whitespace-nowrap shrink-0">
            สินค้าแนะนำ
          </h2>
          {isAuthenticated && (
            <Link
              to="/edit-interests"
              state={{ from: '/' }}
              title="แก้ไขหมวดหมู่สินค้าที่สนใจ"
              aria-label="แก้ไขหมวดหมู่สินค้าที่สนใจ"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-gray-200/80 bg-white text-ink-500 shadow-2xs transition-colors hover:border-orange-300 hover:bg-orange-50 hover:text-[#FF6900]"
            >
              <Pencil size={13} strokeWidth={2.2} />
            </Link>
          )}
          {hasPersonalization && (
            <span className="hidden xs:inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-brand-600 border border-orange-200/70 whitespace-nowrap">
              <Sparkles size={11} className="text-brand-500 shrink-0" />
              <span className="hidden sm:inline">คัดสรรตามความสนใจของคุณ</span>
              <span className="sm:hidden">สำหรับคุณ</span>
            </span>
          )}
        </div>

        <Link
          to="/products"
          className="shrink-0 inline-flex items-center gap-1 rounded-full bg-orange-50 hover:bg-orange-100/90 text-[#f95721] px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs sm:text-[13px] font-bold border border-orange-200/80 shadow-2xs hover:border-orange-300 active:scale-95 transition-all"
        >
          <span className="whitespace-nowrap">ดูทั้งหมด</span>
          <ChevronRight size={14} className="stroke-[2.5]" />
        </Link>
      </div>

      {/* ─── Product Grid ─── */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] animate-pulse rounded-2xl bg-gray-100" />
          ))}
        </div>
      ) : smartProducts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white p-8 text-center text-sm text-ink-400">
          ยังไม่มีสินค้าแนะนำจากผู้ขายท่านอื่นในขณะนี้
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {smartProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
          {hasMore && typeof onLoadMore === 'function' && (
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 rounded-xl border border-orange-200 bg-white px-5 py-2 text-xs sm:text-sm font-bold text-[#f95721] shadow-xs hover:bg-orange-50 active:scale-[0.99] transition-all disabled:opacity-50"
              >
                <RefreshCw size={14} className={loadingMore ? 'animate-spin' : ''} />
                {loadingMore ? 'กำลังโหลดเพิ่ม...' : 'โหลดสินค้าเพิ่มเติม'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
