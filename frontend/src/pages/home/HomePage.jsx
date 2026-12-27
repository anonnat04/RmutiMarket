import { useEffect, useState, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { fetchProductsPaginated } from '@/services/productService';
import { useAuthStore } from '@/store/authStore';
import { CategoryBar } from './components/CategoryMenu';
import { HeroBanner } from './components/HeroBanner';
import { WantToBuyMarquee } from './components/WantToBuyMarquee';
import { RecommendedProducts } from './components/RecommendedProducts';

export function HomePage() {
  const location = useLocation();
  const [products, setProducts] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [rateLimitError, setRateLimitError] = useState('');
  const user = useAuthStore((s) => s.user);

  const loadProducts = useCallback(() => {
    setLoading(true);
    setRateLimitError('');
    fetchProductsPaginated({
      excludeUserId: user?.id,
      excludeUsername: user?.username,
      page: 1,
      limit: 20,
    })
      .then((res) => {
        setProducts(res.listings || []);
        setPage(res.page || 1);
        setHasMore(Boolean(res.hasMore));
      })
      .catch((err) => {
        setRateLimitError(
          err?.message || 'ไม่สามารถโหลดรายการสินค้าได้ในขณะนี้ กรุณารอสักครู่แล้วลองใหม่อีกครั้ง'
        );
      })
      .finally(() => {
        setLoading(false);
      });
  }, [user?.id, user?.username]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const res = await fetchProductsPaginated({
        excludeUserId: user?.id,
        excludeUsername: user?.username,
        page: nextPage,
        limit: 20,
      });
      const moreItems = res.listings || [];
      setProducts((prev) => {
        const seen = new Set(prev.map((item) => String(item.id)));
        return [...prev, ...moreItems.filter((item) => !seen.has(String(item.id)))];
      });
      setPage(res.page || nextPage);
      setHasMore(Boolean(res.hasMore));
    } catch (err) {
      setRateLimitError(
        err?.message || 'ไม่สามารถโหลดสินค้าเพิ่มเติมได้ในขณะนี้ กรุณารอสักครู่แล้วลองใหม่อีกครั้ง'
      );
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, page, user?.id, user?.username]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts, location.state?.interestsUpdatedAt]);

  return (
    <div className="space-y-5">
      {rateLimitError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-800"
        >
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle size={16} className="shrink-0 text-amber-600" />
            {rateLimitError}
          </span>
          <button
            type="button"
            onClick={loadProducts}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-amber-800 border border-amber-200 hover:bg-amber-100/60 transition-colors"
          >
            <RefreshCw size={13} />
            ลองใหม่
          </button>
        </div>
      )}
      {/* ─── Hero Banner (full width) ─── */}
      <HeroBanner />

      {/* ─── โพสต์ตามหาสินค้า เลื่อนโชว์สดตลอดเวลา (Want To Buy Marquee) ─── */}
      <WantToBuyMarquee />

      {/* ─── Category Horizontal Scrollbar ─── */}
      <CategoryBar />

      {/* ─── สินค้าแนะนำ ─── */}
      <RecommendedProducts
        products={products}
        loading={loading}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={handleLoadMore}
      />
    </div>
  );
}