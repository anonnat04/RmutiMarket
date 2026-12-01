import { CategoryCard } from "./CategoryCard";

/**
 * CategoryGrid — ตารางแสดงการ์ดหมวดหมู่สินค้า
 * Desktop: 4 คอลัมน์, Tablet: 2 คอลัมน์, Mobile: 2 คอลัมน์ (1 คอลัมน์บนจอเล็กมาก <360px)
 */
export function CategoryGrid({ categories, selectedIds, loading, onToggle }) {
  if (loading) {
    return (
      <div
        className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-5 mb-8"
        aria-busy="true"
        aria-label="กำลังโหลดหมวดหมู่สินค้า"
      >
        {Array.from({ length: 8 }).map((_, idx) => (
          <div
            key={idx}
            className="overflow-hidden rounded-[20px] border border-slate-200/70 bg-white shadow-xs animate-pulse"
          >
            <div className="aspect-[16/10] w-full bg-slate-100" />
            <div className="flex items-center gap-3 p-4">
              <div className="h-10 w-10 shrink-0 rounded-xl bg-slate-100" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-3/4 rounded bg-slate-100" />
                <div className="h-3 w-1/2 rounded bg-slate-100" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <section aria-label="หมวดหมู่สินค้าที่สนใจ" className="mb-8">
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-5">
        {categories.map((category) => (
          <CategoryCard
            key={category.id}
            category={category}
            isSelected={selectedIds.includes(category.id)}
            onToggle={onToggle}
          />
        ))}
      </div>
    </section>
  );
}
