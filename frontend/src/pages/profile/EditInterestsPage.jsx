import { useState, useEffect, useCallback, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Loader2,
  Shirt,
  Laptop,
  BookOpen,
  Home,
  Armchair,
  Gamepad2,
  Sparkles,
  Dumbbell,
  PenLine,
  LayoutGrid,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useFeedStore } from "@/store/feedStore";
import { interestCategoryPresentation } from "@/constants/categories";
import { api } from "@/lib/api";

const ICONS = {
  Shirt,
  Laptop,
  BookOpen,
  Home,
  Armchair,
  Gamepad2,
  Sparkles,
  Dumbbell,
  PenLine,
  LayoutGrid,
};

const MIN_SELECT = 1;

export function EditInterestsPage() {
  const navigate = useNavigate();
  const location = useLocation();

  const token = useAuthStore((s) => s.token);
  const storeInterests = useAuthStore((s) => s.interests);
  const setInterests = useAuthStore((s) => s.setInterests);
  const seedInterests = useFeedStore((s) => s.seedInterests);

  const [categories, setCategories] = useState([]);
  const [selected, setSelected] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    let active = true;
    const authToken =
      token ||
      localStorage.getItem("cm_token") ||
      localStorage.getItem("token") ||
      null;

    setLoading(true);
    setErrorMsg("");

    Promise.all([
      api.getCategories(),
      authToken ? api.getInterests(authToken).catch(() => null) : Promise.resolve(null),
    ])
      .then(([catRes, intRes]) => {
        if (!active) return;
        const cats = catRes?.categories || [];
        setCategories(cats);

        const dbIds = Array.isArray(intRes?.interests)
          ? intRes.interests.map((n) => Number(n)).filter(Number.isFinite)
          : null;

        if (dbIds) {
          setSelected(dbIds);
          setInterests(dbIds);
          seedInterests(dbIds);
        } else if (Array.isArray(storeInterests) && storeInterests.length > 0) {
          setSelected(storeInterests.map((n) => Number(n)).filter(Number.isFinite));
        }
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err?.message || "ไม่สามารถโหลดข้อมูลหมวดหมู่ได้ กรุณาลองใหม่อีกครั้ง");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const toggleCategory = useCallback((id) => {
    const numId = Number(id);
    setErrorMsg("");
    setSuccessMsg("");
    setSelected((prev) =>
      prev.includes(numId) ? prev.filter((item) => item !== numId) : [...prev, numId]
    );
  }, []);

  const handleCancel = useCallback(() => {
    const target = location.state?.from || "/";
    navigate(target, { replace: true });
  }, [location.state, navigate]);

  const handleSave = useCallback(async () => {
    if (saving) return;
    if (selected.length < MIN_SELECT) {
      setErrorMsg(`กรุณาเลือกหมวดหมู่ที่สนใจอย่างน้อย ${MIN_SELECT} หมวดหมู่`);
      return;
    }

    const authToken =
      useAuthStore.getState().token ||
      localStorage.getItem("cm_token") ||
      localStorage.getItem("token") ||
      null;

    if (!authToken) {
      setErrorMsg("กรุณาเข้าสู่ระบบใหม่อีกครั้งก่อนบันทึกความสนใจ");
      return;
    }

    setSaving(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const res = await api.updateInterests(selected, authToken);
      const savedInterests = Array.isArray(res?.interests)
        ? res.interests.map((n) => Number(n)).filter(Number.isFinite)
        : selected;

      setInterests(savedInterests);
      seedInterests(savedInterests);

      const currentUser = useAuthStore.getState().user;
      if (currentUser) {
        useAuthStore.setState({
          user: { ...currentUser, interests: savedInterests },
        });
      }

      try {
        await useAuthStore.getState().verifyToken();
      } catch (_) {}

      setSuccessMsg("บันทึกความสนใจเรียบร้อยแล้ว");

      const target = location.state?.from || "/";
      setTimeout(() => {
        navigate(target, { replace: true, state: { interestsUpdatedAt: Date.now() } });
      }, 350);
    } catch (err) {
      setErrorMsg(err?.message || "บันทึกความสนใจไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSaving(false);
    }
  }, [saving, selected, setInterests, seedInterests, location.state, navigate]);

  const displayCategories = useMemo(
    () =>
      categories.map((cat) => {
        const presentation = interestCategoryPresentation[cat.slug] || {
          icon: "LayoutGrid",
          color: "#F97316",
        };
        return {
          id: Number(cat.id),
          name: cat.name,
          description: cat.description || "",
          icon: ICONS[presentation.icon] || LayoutGrid,
          color: presentation.color || "#F97316",
        };
      }),
    [categories]
  );

  return (
    <div className="mx-auto w-full max-w-4xl py-2 sm:py-4">
      {/* Header */}
      <div className="mb-6 flex items-start gap-3">
        <button
          type="button"
          onClick={handleCancel}
          aria-label="กลับ"
          className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white text-ink-700 shadow-2xs transition-colors hover:bg-gray-50"
        >
          <ArrowLeft size={18} />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xl font-extrabold text-ink-900 sm:text-2xl">
              หมวดหมู่สินค้าที่คุณสนใจ
            </h1>
            <span className="inline-flex items-center rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-bold text-[#FF6900]">
              เลือกแล้ว {selected.length} หมวดหมู่
            </span>
          </div>
          <p className="mt-1 text-sm text-ink-500">
            เลือกหมวดหมู่สินค้าที่คุณสนใจ เพื่อให้เราแนะนำสินค้าที่ตรงกับความต้องการของคุณ
          </p>
        </div>
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div
          role="alert"
          className="mb-5 flex items-center gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <AlertCircle size={18} className="shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="mb-5 flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700"
        >
          <CheckCircle2 size={18} className="shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Category Cards */}
      {loading ? (
        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-2xl border border-gray-100 bg-white p-4 shadow-2xs"
            >
              <div className="h-10 w-10 rounded-xl bg-gray-100" />
              <div className="mt-3 h-4 w-2/3 rounded bg-gray-100" />
            </div>
          ))}
        </div>
      ) : displayCategories.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white p-10 text-center text-sm text-ink-400">
          ไม่พบข้อมูลหมวดหมู่สินค้าในขณะนี้
        </div>
      ) : (
        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
          {displayCategories.map((cat) => {
            const isSelected = selected.includes(cat.id);
            const IconComponent = cat.icon;

            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => toggleCategory(cat.id)}
                aria-pressed={isSelected}
                className={`group relative flex flex-col items-start justify-between rounded-2xl p-4 text-left transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6900] focus-visible:ring-offset-2 ${
                  isSelected
                    ? "border-2 border-[#FF6900] bg-orange-50/70 shadow-sm"
                    : "border border-gray-200/80 bg-white hover:border-orange-200 hover:bg-orange-50/20 shadow-2xs"
                }`}
              >
                <div className="flex w-full items-start justify-between gap-2">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-transform duration-150 group-hover:scale-105"
                    style={{
                      backgroundColor: isSelected ? "#FF690018" : `${cat.color}15`,
                      color: isSelected ? "#FF6900" : cat.color,
                    }}
                  >
                    <IconComponent size={22} strokeWidth={2.1} />
                  </div>

                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors ${
                      isSelected
                        ? "bg-[#FF6900] text-white"
                        : "border border-gray-300 bg-white group-hover:border-orange-300"
                    }`}
                    aria-hidden="true"
                  >
                    {isSelected && <Check size={14} strokeWidth={3} />}
                  </span>
                </div>

                <div className="mt-3.5 w-full min-w-0">
                  <p
                    className={`text-sm font-bold leading-snug break-words ${
                      isSelected ? "text-[#FF6900]" : "text-ink-900"
                    }`}
                  >
                    {cat.name}
                  </p>
                  {cat.description && (
                    <p className="mt-1 text-xs text-ink-400 line-clamp-2">
                      {cat.description}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Action Footer */}
      <div className="mt-6 flex flex-col-reverse gap-2.5 rounded-2xl border border-gray-200/80 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-ink-500">
          {selected.length < MIN_SELECT
            ? `กรุณาเลือกอย่างน้อย ${MIN_SELECT} หมวดหมู่เพื่อบันทึก`
            : `เลือกแล้ว ${selected.length} หมวดหมู่ · สินค้าในหมวดหมู่เหล่านี้จะแสดงในอันดับต้นของสินค้าแนะนำ`}
        </p>

        <div className="flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleCancel}
            disabled={saving}
            className="rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading || selected.length < MIN_SELECT}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#FF6900] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-all hover:bg-[#e55e00] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-400 disabled:shadow-none"
          >
            {saving ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>กำลังบันทึก...</span>
              </>
            ) : (
              <span>บันทึกความสนใจ</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
