import campusBg from "@/assets/campus-bg.png";

/**
 * HeroSection — ส่วนหัวของหน้าเลือกหมวดหมู่ความสนใจ
 * แสดงป้ายขั้นตอน หัวข้อหลัก คำอธิบาย เส้นตกแต่งสีส้ม และภาพอาคาร มทร.อีสาน ไล่ Fade เข้าพื้นหลัง
 */
export function HeroSection() {
  return (
    <section className="relative mb-7 sm:mb-9 overflow-hidden rounded-[24px] bg-[#FAF9F6]">
      <div className="relative z-10 grid grid-cols-1 items-center gap-6 md:grid-cols-[1.15fr_0.85fr]">
        {/* ข้อความฝั่งซ้าย */}
        <div className="min-w-0 py-1 sm:py-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#FF6900]/20 bg-[#FF6900]/10 px-3.5 py-1.5 text-xs font-semibold text-[#FF6900]">
            <span className="h-2 w-2 rounded-full bg-[#FF6900]" aria-hidden="true" />
            <span>ขั้นตอนที่ 2 จาก 2 · เลือกความสนใจ</span>
          </div>

          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-4xl leading-tight">
            คุณสนใจสินค้า
            <span className="text-[#FF6900]">ประเภทไหน?</span>
          </h1>

          <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600 sm:text-base">
            เลือกหมวดหมู่ที่คุณสนใจตั้งแต่ 1 รายการขึ้นไป เพื่อให้เราจัดสรรสินค้าและสิทธิพิเศษที่ตรงใจคุณมากที่สุด
          </p>

          <div
            className="mt-4 h-1 w-16 rounded-full bg-[#FF6900]"
            aria-hidden="true"
          />
        </div>

        {/* ภาพอาคารมหาวิทยาลัย RMUTI ฝั่งขวา พร้อมไล่ Fade เข้าพื้นหลัง */}
        <div className="relative h-40 w-full overflow-hidden rounded-2xl sm:h-48 md:h-56">
          <img
            src={campusBg}
            alt="อาคารมหาวิทยาลัยเทคโนโลยีราชมงคลอีสาน"
            className="h-full w-full object-cover object-center"
          />
          {/* ไล่ Fade ขอบซ้าย บน และล่าง เข้ากับพื้นหลัง #FAF9F6 */}
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#FAF9F6] via-[#FAF9F6]/25 to-transparent"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#FAF9F6] via-transparent to-[#FAF9F6]/40"
            aria-hidden="true"
          />
        </div>
      </div>
    </section>
  );
}
