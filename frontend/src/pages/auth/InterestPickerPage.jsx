import { useState, useEffect, useCallback, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Shirt,
  Laptop,
  BookOpen,
  Home,
  Gamepad2,
  Sparkles,
  Dumbbell,
  PenLine,
  LayoutGrid,
  Armchair,
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useFeedStore } from "@/store/feedStore";
import { interestCategoryPresentation } from "@/constants/categories";
import { api } from "@/lib/api";
import { HeroSection } from "./components/HeroSection";
import { CategoryGrid } from "./components/CategoryGrid";
import { BottomActionBar } from "./components/BottomActionBar";

// แปลง string ชื่อไอคอนเป็น component จริงจาก lucide-react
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

// ลำดับและข้อมูล fallback กรณีโหลดจาก API ไม่สำเร็จ
const FALLBACK_CATEGORIES = [
  { id: 1, slug: "electronics", name: "อิเล็กทรอนิกส์", description: "โน้ตบุ๊ก แท็บเล็ต หูฟัง และอุปกรณ์ไอที" },
  { id: 2, slug: "fashion", name: "เสื้อผ้าและเครื่องแต่งกาย", description: "เสื้อผ้า รองเท้า กระเป๋า และแฟชั่น" },
  { id: 3, slug: "books", name: "หนังสือ", description: "ตำราเรียน ชีทสรุป และหนังสือน่าอ่าน" },
  { id: 4, slug: "stationery", name: "อุปกรณ์การเรียน", description: "เครื่องเขียน แฟ้ม และอุปกรณ์ทำงาน" },
  { id: 5, slug: "dorm", name: "เฟอร์นิเจอร์", description: "โซฟา โต๊ะ เก้าอี้ และของใช้ในหอพัก" },
  { id: 6, slug: "beauty", name: "ความงามและของใช้ส่วนตัว", description: "สกินแคร์ เครื่องสำอาง และของใช้ประจำวัน" },
  { id: 7, slug: "sports", name: "อุปกรณ์กีฬา", description: "อุปกรณ์ออกกำลังกายและกีฬาทุกประเภท" },
  { id: 8, slug: "others", name: "อื่นๆ", description: "สินค้าเบ็ดเตล็ดและของใช้ทั่วไป" },
];

export function InterestPickerPage() {
  const navigate = useNavigate();
  const location = useLocation();

  const setInterests = useAuthStore((s) => s.setInterests);
  const existingInterests = useAuthStore((s) => s.interests);
  const seedInterests = useFeedStore((s) => s.seedInterests);

  const [dbCategories, setDbCategories] = useState([]);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [selected, setSelected] = useState([]);
  const [saving, setSaving] = useState(false);
  const [syncError, setSyncError] = useState("");

  useEffect(() => {
    let active = true;
    api
      .getCategories()
      .then((res) => {
        if (!active) return;
        const cats = res?.categories?.length ? res.categories : FALLBACK_CATEGORIES;
        setDbCategories(cats);
        if (existingInterests?.length > 0) {
          setSelected(existingInterests);
        } else if (cats.length > 0) {
          setSelected([cats[0].id]);
        }
      })
      .catch((err) => {
        console.warn("โหลดหมวดหมู่ไม่สำเร็จ:", err);
        if (!active) return;
        setDbCategories(FALLBACK_CATEGORIES);
        setSelected([FALLBACK_CATEGORIES[0].id]);
      })
      .finally(() => {
        if (active) setLoadingCategories(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const toggleCategory = useCallback((id) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const handleSkip = useCallback(() => {
    const redirectTo = location.state?.from || "/";
    navigate(redirectTo, { replace: true });
  }, [location.state, navigate]);

  const handleConfirm = useCallback(async () => {
    if (selected.length < MIN_SELECT || saving) return;
    setSaving(true);
    setSyncError("");

    setInterests(selected);
    seedInterests(selected);

    const token =
      useAuthStore.getState().token ||
      localStorage.getItem("cm_token") ||
      localStorage.getItem("token") ||
      null;

    if (token && !useAuthStore.getState().token) {
      useAuthStore.setState({ token, isAuthenticated: true });
    }

    try {
      if (token) {
        const res = await api.updateInterests(selected, token);
        const currentUser = useAuthStore.getState().user;
        if (currentUser) {
          useAuthStore.setState({
            user: { ...currentUser, interests: res.interests || selected },
          });
        }
      }
    } catch (err) {
      console.error("บันทึกความสนใจไปที่ backend ไม่สำเร็จ:", err.message);
      setSyncError(
        `บันทึกความสนใจไปที่เซิร์ฟเวอร์ไม่สำเร็จ (${err.message}) กำลังนำท่านเข้าสู่ระบบ...`
      );
    }

    await new Promise((r) => setTimeout(r, 300));
    setSaving(false);

    const redirectTo = location.state?.from || "/";
    navigate(redirectTo, { replace: true });
  }, [selected, saving, setInterests, seedInterests, location.state, navigate]);

  const displayCategories = useMemo(
    () =>
      dbCategories.slice(0, 8).map((cat) => {
        const presentation = interestCategoryPresentation[cat.slug] || {
          icon: "LayoutGrid",
          image: "https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?w=600&q=80",
          color: "#64748B",
        };
        const fallbackImage =
          cat.slug === "others"
            ? "https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?w=600&q=80"
            : presentation.image;

        return {
          id: cat.id,
          name: cat.slug === "dorm" && cat.name === "ของใช้ภายในหอพัก" ? "เฟอร์นิเจอร์" : cat.name,
          description: cat.description || "เลือกเพื่อดูสินค้ายอดนิยม",
          icon: ICONS[presentation.icon] || LayoutGrid,
          iconColor: presentation.color,
          iconBg: `${presentation.color}18`,
          image: fallbackImage,
        };
      }),
    [dbCategories]
  );

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-[#FAF9F6] text-slate-900 selection:bg-[#FF6900] selection:text-white">
      <main className="mx-auto w-full max-w-6xl px-4 py-7 sm:px-6 sm:py-10 lg:px-8 lg:py-12">
        <HeroSection />

        {syncError && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {syncError}
          </div>
        )}

        <CategoryGrid
          categories={displayCategories}
          selectedIds={selected}
          loading={loadingCategories}
          onToggle={toggleCategory}
        />

        <BottomActionBar
          selectedCount={selected.length}
          minSelect={MIN_SELECT}
          saving={saving}
          onSkip={handleSkip}
          onConfirm={handleConfirm}
        />
      </main>
    </div>
  );
}
