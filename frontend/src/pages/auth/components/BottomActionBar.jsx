import { Lightbulb, ArrowRight, Loader2 } from "lucide-react";

/**
 * BottomActionBar — แถบดำเนินการด้านล่าง
 * แสดงสถานะการเลือก จำนวนที่เลือก ปุ่มข้ามขั้นตอนนี้ และปุ่มเสร็จสิ้น
 */
export function BottomActionBar({
  selectedCount,
  minSelect = 1,
  saving = false,
  onSkip,
  onConfirm,
}) {
  const canConfirm = selectedCount >= minSelect;

  return (
    <div className="mt-6 sm:mt-8">
      <div className="flex flex-col gap-4 rounded-[22px] border border-slate-200/80 bg-white px-4 py-4 shadow-[0_6px_24px_rgba(15,23,42,0.06)] sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4">
        {/* ข้อความแจ้งสถานะฝั่งซ้าย */}
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FF6900]/10 text-[#FF6900]"
            aria-hidden="true"
          >
            <Lightbulb size={20} strokeWidth={2} />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-slate-900">
                เลือกอย่างน้อย {minSelect} หมวดหมู่
              </p>
              {selectedCount > 0 && (
                <span className="inline-flex items-center rounded-full border border-[#FF6900]/25 bg-[#FF6900]/10 px-2.5 py-0.5 text-xs font-semibold text-[#FF6900]">
                  เลือกแล้ว {selectedCount} รายการ
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              คุณสามารถเปลี่ยนหมวดหมู่ได้ในภายหลังหากต้องการ
            </p>
          </div>
        </div>

        {/* ปุ่มดำเนินการฝั่งขวา */}
        <div className="flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onSkip}
            disabled={saving}
            className="rounded-xl px-4 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 disabled:opacity-50"
          >
            ข้ามขั้นตอนนี้
          </button>

          <button
            type="button"
            onClick={onConfirm}
            disabled={!canConfirm || saving}
            className={`inline-flex items-center justify-center gap-2 rounded-full px-6 py-2.5 text-sm font-bold text-white transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6900] focus-visible:ring-offset-2 ${
              canConfirm && !saving
                ? "bg-[#FF6900] hover:bg-[#e85f00] shadow-[0_6px_16px_rgba(255,105,0,0.28)] active:scale-[0.98]"
                : "cursor-not-allowed bg-slate-200 text-slate-400 shadow-none"
            }`}
          >
            {saving ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>กำลังบันทึก...</span>
              </>
            ) : (
              <>
                <span>เสร็จสิ้น</span>
                <ArrowRight size={16} strokeWidth={2.4} />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
