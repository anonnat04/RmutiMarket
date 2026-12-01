import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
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
  const user = useAuthStore((s) => s.user);

  useEffect(() => {
    setLoading(true);
    fetchProducts({
      excludeUserId: user?.id,
      excludeUsername: user?.username,
    }).then((data) => {
      setProducts(data);
      setLoading(false);
    });
  }, [user?.id, user?.username, location.state?.interestsUpdatedAt]);

  return (
    <div className="space-y-5">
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