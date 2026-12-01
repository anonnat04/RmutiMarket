import { useEffect, useState, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { fetchProducts } from '@/services/productService';
import { useAuthStore } from '@/store/authStore';
import { CategoryBar } from './components/CategoryMenu';
import { HeroBanner } from './components/HeroBanner';
import { WantToBuyMarquee } from './components/WantToBuyMarquee';
import { RecommendedProducts } from './components/RecommendedProducts';

export function HomePage() {
  const location = useLocation();
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [rateLimitError, setRateLimitError] = useState('');
  const user = useAuthStore((s) => s.user);

  const loadProducts = useCallback(() => {
    setLoading(true);
    setRateLimitError('');
    fetchProducts({
      excludeUserId: user?.id,
      excludeUsername: user?.username,
    })
      .then((data) => {
        setProducts(data);
      })
      .catch((err) => {
        if (err?.status === 429 || err?.isRateLimited) {
          setRateLimitError(err?.message || 'คำขอมากเกินไปชั่วคราว กรุณารอสักครู่แล้วลองใหม่อีกครั้ง');
        }
      })
      .finally(() => {
        setLoading(false);
      });
  }, [user?.id, user?.username]);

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
      <RecommendedProducts products={products} loading={loading} />
    </div>
  );
}