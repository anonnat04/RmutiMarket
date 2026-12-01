import { Check } from "lucide-react";

/**
 * CategoryCard — การ์ดหมวดหมู่สินค้า 1 รายการ
 * รองรับการคลิกและคีย์บอร์ด (semantic button + aria-pressed)
 */
export function CategoryCard({ category, isSelected, onToggle }) {
  const IconComponent = category.icon;

  return (
    <button
      type="button"
      onClick={() => onToggle(category.id)}
      aria-pressed={isSelected}
      className={`group relative flex w-full flex-col overflow-hidden rounded-[20px] bg-white text-left transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6900] focus-visible:ring-offset-2 ${
        isSelected
          ? "border-2 border-[#FF6900] shadow-[0_8px_24px_rgba(255,105,0,0.12)] -translate-y-0.5"
          : "border border-slate-200/80 shadow-[0_2px_12px_rgba(15,23,42,0.04)] hover:-translate-y-1 hover:border-orange-200 hover:shadow-[0_10px_24px_rgba(15,23,42,0.07)]"
      }`}
    >
      {/* ภาพหมวดหมู่ด้านบน */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
        <img
          src={category.image}
          alt={category.name}
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
        />
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/15 via-transparent to-transparent"
          aria-hidden="true"
        />

        {/* วงกลมสถานะมุมขวาบน */}
        <span
          className={`absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full transition-all duration-200 ${
            isSelected
              ? "bg-[#FF6900] text-white shadow-sm"
              : "border border-slate-200/90 bg-white/95 shadow-xs group-hover:border-[#FF6900]/60"
          }`}
          aria-hidden="true"
        >
          {isSelected && <Check size={15} strokeWidth={3} />}
        </span>
      </div>

      {/* ข้อความและไอคอนด้านล่าง */}
      <div className="flex w-full items-center gap-3 p-3.5 sm:p-4">
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105"
          style={{
            backgroundColor: category.iconBg,
            color: category.iconColor,
          }}
          aria-hidden="true"
        >
          <IconComponent size={20} strokeWidth={2.1} />
        </div>

        <div className="min-w-0 flex-1">
          <h2
            className={`text-sm sm:text-[15px] font-bold leading-snug break-words transition-colors ${
              isSelected ? "text-[#FF6900]" : "text-slate-900 group-hover:text-[#FF6900]"
            }`}
          >
            {category.name}
          </h2>
          <p className="mt-0.5 text-xs leading-snug text-slate-500 line-clamp-1">
            {category.description || "เลือกเพื่อดูสินค้ายอดนิยม"}
          </p>
        </div>
      </div>
    </button>
  );
}
