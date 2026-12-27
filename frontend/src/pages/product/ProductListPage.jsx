import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { useSearchParams, useNavigate, Link } from "react-router-dom";
import {
  SlidersHorizontal,
  X,
  Search,
  PackageSearch,
  ArrowLeft,
  Flame,
  Clock,
  Banknote,
  MessageCircle,
  Sparkles,
  ShoppingBag,
  RotateCcw,
  ChevronDown,
  Check,
  AlertCircle,
  RefreshCw
} from "lucide-react";
import { categories } from "@/constants/categories";
import { ProductCard } from "@/components/product/ProductCard";
import { EmptyState } from "@/components/common/EmptyState";
import { fetchProductsPaginated } from "@/services/productService";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { formatCurrency } from "@/utils/formatCurrency";

function timeAgo(dateStr) {
  if (!dateStr) return "เมื่อสักครู่";
  const diff = Date.now() - new Date(dateStr).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "เมื่อสักครู่";
  if (minutes < 60) return `${minutes} นาทีที่แล้ว`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ชม. ที่แล้ว`;
  const days = Math.floor(hours / 24);
  return `${days} วันที่แล้ว`;
}

// ตัวเลือกช่วงราคายอดนิยม
// กรองสินค้าให้แสดงเฉพาะสินค้าที่ยังว่างอยู่ (ซ่อนขายแล้ว, ติดจอง, ถูกซ่อน และที่ยืนยันรับสินค้าแล้ว)
function isAvailableProduct(p) {
  if (!p) return false;
  const statusId = Number(p.status_id ?? p.statusId);
  const statusStr = String(p.status || "").toLowerCase();
  const statusCode = String(p.statusCode || "").toUpperCase();
  const statusName = String(p.statusName || "");

  if ([2, 3, 4].includes(statusId)) return false;
  if (["sold", "reserved", "hidden", "completed", "received", "draft"].includes(statusStr)) return false;
  if (["SOLD", "RESERVED", "HIDDEN", "COMPLETED"].includes(statusCode)) return false;
  if (statusName.includes("ขายแล้ว") || statusName.includes("จอง") || statusName.includes("ได้รับ")) return false;
  if (p.hasBuyerReceived || p.hasCompletedTransaction || p.buyer_received || p.buyerReceived) return false;
  return true;
}

// กรองโพสต์ตามหาสินค้าให้แสดงเฉพาะโพสต์ที่ยังตามหาอยู่ (ซ่อนโพสต์ที่กดได้ของแล้ว/รับสินค้าแล้ว)
function isActiveWantToBuyPost(p) {
  if (!p) return false;
  const statusId = Number(p.status_id ?? p.statusId);
  const statusCode = String(p.statusCode || p.status || p.wanted_post_status?.code || "").toLowerCase();
  const statusName = String(p.statusName || p.wanted_post_status?.name || "");

  if ([2, 3, 4].includes(statusId)) return false;
  if (["matched", "completed", "resolved", "received", "cancelled", "expired"].includes(statusCode)) return false;
  if (
    statusName.includes("ได้ของ") ||
    statusName.includes("ได้รับ") ||
    statusName.includes("เจอสินค้า") ||
    statusName.includes("ยกเลิก") ||
    statusName.includes("หมดอายุ")
  ) {
    return false;
  }
  return statusId === 1 || statusCode === "active" || !statusCode;
}

const PRICE_PRESETS = [
  { key: "all", label: "ทุกราคา", min: null, max: null },
  { key: "under_200", label: "ต่ำกว่า ฿200", min: null, max: 200 },
  { key: "200_500", label: "฿200 - ฿500", min: 200, max: 500 },
  { key: "500_1000", label: "฿500 - ฿1,000", min: 500, max: 1000 },
  { key: "over_1000", label: "มากกว่า ฿1,000", min: 1000, max: null },
];

function FilterDropdown({
  label,
  icon: Icon,
  value,
  options,
  onChange,
  align = "left",
  highlightCls = "",
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value) || options[0];
  const alignCls =
    align === "right"
      ? "right-0"
      : align === "center"
      ? "left-1/2 -translate-x-1/2"
      : "left-0";

  return (
    <div ref={boxRef} className="relative min-w-0">
      <span className="mb-1 flex items-center gap-1 text-[10px] sm:text-[11px] font-bold text-gray-500">
        {Icon && <Icon size={11} className="text-[#f95721] shrink-0" />}
        <span className="truncate">{label}</span>
      </span>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-1.5 rounded-xl border px-2.5 sm:px-3 py-2 text-xs font-bold transition-all ${
          open
            ? "border-[#f95721] bg-white text-[#f95721] ring-2 ring-orange-100"
            : highlightCls || "border-gray-200 bg-gray-50 text-gray-800 hover:border-orange-200 hover:bg-orange-50/40"
        }`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {selected?.dotCls && (
            <span className={`h-2 w-2 rounded-full shrink-0 ${selected.dotCls}`} />
          )}
          <span className="truncate">{selected?.shortLabel || selected?.label}</span>
        </span>
        <ChevronDown
          size={14}
          className={`shrink-0 text-gray-400 transition-transform duration-150 ${
            open ? "rotate-180 text-[#f95721]" : ""
          }`}
        />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-1.5 z-30 min-w-[170px] w-max max-w-[calc(100vw-2rem)] rounded-2xl border border-gray-100 bg-white p-1.5 shadow-xl ring-1 ring-black/5 ${alignCls}`}
        >
          {options.map((opt) => {
            const isActive = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                  isActive
                    ? "bg-orange-50 text-[#f95721] font-bold"
                    : "text-gray-700 font-medium hover:bg-gray-50"
                }`}
              >
                <span className="flex items-center gap-2 whitespace-nowrap">
                  {opt.dotCls && (
                    <span className={`h-2 w-2 rounded-full shrink-0 ${opt.dotCls}`} />
                  )}
                  <span>{opt.label}</span>
                </span>
                {isActive && <Check size={13} className="shrink-0 text-[#f95721]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ProductListPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSlug = searchParams.get("category") ?? "all";
  const q = searchParams.get("q") ?? "";
  const initialType = searchParams.get("type") === "wantToBuy" ? "wantToBuy" : "products";

  // เลือกว่าจะดู "สินค้า" หรือ "โพสต์ตามหาสินค้า"
  const [activeTab, setActiveTab] = useState(initialType); // 'products' | 'wantToBuy'

  // การเรียงลำดับราคา (สูงสุดไปต่ำสุด / ต่ำสุดไปสูงสุด / ล่าสุด)
  const [sortBy, setSortBy] = useState("newest"); // 'newest' | 'price_desc' | 'price_asc'

  // กรองสภาพสินค้า: 'all' | 'new' | 'used'
  const [conditionFilter, setConditionFilter] = useState(searchParams.get("condition") || "all");

  // ช่วงราคาที่กำหนดเอง
  const [priceOption, setPriceOption] = useState("all");
  const [minPriceInput, setMinPriceInput] = useState("");
  const [maxPriceInput, setMaxPriceInput] = useState("");
  const [appliedMinPrice, setAppliedMinPrice] = useState(null);
  const [appliedMaxPrice, setAppliedMaxPrice] = useState(null);

  // แผงตัวกรองเพิ่มเติม (เปิด/ปิด)
  const [showFilters, setShowFilters] = useState(false);

  const [products, setProducts] = useState([]);
  const [page, setPage] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [wantToBuyPosts, setWantToBuyPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const user = useAuthStore((s) => s.user);
  const myId = user?.id ? String(user.id) : null;
  const myUsername = user?.username ? String(user.username).replace(/^@+/, "").trim().toLowerCase() : null;

  // ตรวจสอบว่าเป็นสินค้าของตัวเองหรือไม่
  const isMyProduct = useCallback((p) => {
    if (!myId && !myUsername) return false;
    const sId = String(p.seller?.id || p.seller_id || p.sellerId || p.users?.id || "");
    if (myId && sId && sId !== "seller-unknown") return sId === myId;
    const sUsername = String(p.seller?.username || p.seller?.displayName || p.users?.username || "").replace(/^@+/, "").trim().toLowerCase();
    if (myUsername && sUsername && sUsername === myUsername) return true;
    return false;
  }, [myId, myUsername]);

  // ตรวจสอบว่าเป็นโพสต์ตามหาของตัวเองหรือไม่
  const isMyPost = useCallback((item) => {
    if (!myId && !myUsername) return false;
    const aId = String(item.author?.id || item.buyer_id || item.buyerId || "");
    if (myId && aId) return aId === myId;
    const aName = String(item.author?.name || item.author?.username || "").replace(/^@+/, "").trim().toLowerCase();
    if (myUsername && aName && aName === myUsername) return true;
    return false;
  }, [myId, myUsername]);

  // เมื่อ URL เปลี่ยนประเภท ให้เปลี่ยนแท็บตาม
  useEffect(() => {
    const urlType = searchParams.get("type");
    if (urlType === "wantToBuy") setActiveTab("wantToBuy");
    else if (urlType === "products") setActiveTab("products");
  }, [searchParams]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    setProducts([]);
    setPage(1);
    setTotalProducts(0);
    setHasMoreProducts(false);
    setWantToBuyPosts([]);
    const category = categories.find((c) => c.slug === activeSlug);

    // 1. ดึงสินค้าของคนอื่นที่ยังว่างอยู่เท่านั้น
    let productErrMsg = "";
    const productPromise = fetchProductsPaginated({
      includeSold: false,
      categoryId: category?.id,
      categorySlug: category && category.slug !== "all" ? category.slug : undefined,
      categoryName: category && category.slug !== "all" ? category.name : undefined,
      q,
      condition: conditionFilter !== "all" ? conditionFilter : undefined,
      sort: sortBy,
      min_price: appliedMinPrice,
      max_price: appliedMaxPrice,
      excludeUserId: myId,
      excludeUsername: myUsername,
      page: 1,
      limit: 20,
    }).catch((err) => {
      productErrMsg = err?.message || "โหลดรายการสินค้าไม่สำเร็จ";
      return { listings: [], total: 0, page: 1, limit: 20, hasMore: false };
    });

    // 2. ดึงโพสต์ตามหาสินค้าของคนอื่นที่ยังเปิดตามหาอยู่เท่านั้น
    const wtbParams = { status: "active" };
    if (myId) wtbParams.exclude_mine = "true";
    if (q) wtbParams.q = q;
    if (category && category.id !== "all" && category.id !== "cat-1") {
      wtbParams.category = category.slug || category.id;
    }
    let wtbErrMsg = "";
    const wtbPromise = api.getWantToBuyPosts(wtbParams).catch((err) => {
      console.warn("Could not load WTB posts in search:", err);
      wtbErrMsg = err?.message || "โหลดโพสต์ตามหาสินค้าไม่สำเร็จ";
      return { posts: [] };
    });

    Promise.all([productPromise, wtbPromise])
      .then(([prodRes, wtbRes]) => {
        if (cancelled) return;
        const fetchedProducts = (prodRes?.listings || []).filter(
          (p) => !isMyProduct(p) && isAvailableProduct(p)
        );
        setProducts(fetchedProducts);
        setPage(prodRes?.page || 1);
        setTotalProducts(Number(prodRes?.total ?? fetchedProducts.length));
        setHasMoreProducts(Boolean(prodRes?.hasMore));

        // รวมโพสต์ตามหาจาก backend
        const dbList = (wtbRes?.posts || [])
          .filter(isActiveWantToBuyPost)
          .map((p) => {
            const statusCode = String(p.statusCode || p.status || p.wanted_post_status?.code || "").toLowerCase();
            const mappedStatus =
              statusCode === "cancelled" || p.status_id === 3
                ? "cancelled"
                : statusCode === "matched" || statusCode === "completed" || p.status_id === 2
                ? "resolved"
                : statusCode === "expired" || p.status_id === 4
                ? "expired"
                : "active";
            return {
              id: p.id,
              buyer_id: p.buyer_id,
              title: p.title,
              description: p.description,
              budget: p.budget_max || p.budget_min || 0,
              categoryId: p.categories?.slug || (p.category_id ? `cat-${p.category_id}` : "others"),
              categoryName: p.categories?.name || "ทั่วไป",
              author: {
                id: p.users?.id || p.buyer_id,
                name: p.users?.display_name || p.users?.username || "สมาชิก RMUTI",
                username: p.users?.username || null,
                avatarUrl: p.users?.avatar_url || p.users?.profile_image_url || null,
                trustScore: Number(p.users?.trust_score ?? p.users?.trustScore ?? 100),
                trust_score: Number(p.users?.trust_score ?? p.users?.trustScore ?? 100),
              },
              createdAt: p.created_at,
              status: mappedStatus,
            };
          });

        const scopedWtbList = dbList.filter((p) => !isMyPost(p));
        setWantToBuyPosts(scopedWtbList);
        setLoadError(productErrMsg || wtbErrMsg || "");

        // ถ้าค้นหาแล้วไม่พบสินค้า แต่พบโพสต์ตามหา และไม่ได้ระบุ type มาชัดเจน ให้สลับแท็บไปที่โพสต์ตามหาอัตโนมัติ
        if (q && !searchParams.get("type") && fetchedProducts.length === 0 && scopedWtbList.length > 0) {
          setActiveTab("wantToBuy");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSlug, q, sortBy, conditionFilter, appliedMinPrice, appliedMaxPrice, searchParams, myId, myUsername, isMyPost, isMyProduct, reloadTick]);

  // รายการสินค้าที่จะแสดง: กรองสินค้าของตัวเอง, สภาพสินค้า (มือหนึ่ง/มือสอง), สินค้าที่ขายแล้ว, ผู้ขายที่ Trust Score < 50 ออก และเรียงตามเวลาที่ลงขายล่าสุด
  const displayedProducts = useMemo(() => {
    let list = products.filter((p) => {
      if (!isAvailableProduct(p)) return false;
      if (isMyProduct(p)) return false;
      const sScore = p.seller?.trustScore ?? p.seller?.trust_score ?? p.users?.trust_score ?? 100;
      if (sScore < 50) return false;
      if (conditionFilter === "new") {
        const isNew = p.condition === "new" || p.condition_id === 1 || String(p.conditionName).includes("หนึ่ง");
        if (!isNew) return false;
      } else if (conditionFilter === "used") {
        const isNew = p.condition === "new" || p.condition_id === 1 || String(p.conditionName).includes("หนึ่ง");
        if (isNew) return false;
      }
      return true;
    });

    if (sortBy === "price_desc") {
      list.sort((a, b) => b.price - a.price);
    } else if (sortBy === "price_asc") {
      list.sort((a, b) => a.price - b.price);
    } else if (sortBy === "popular") {
      list.sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
    } else {
      // ค่าเริ่มต้น: เรียงตามเวลาที่ลงขาย ล่าสุดขึ้นก่อนเสมอ (Newest first)
      list.sort((a, b) => new Date(b.createdAt || b.created_at || 0) - new Date(a.createdAt || a.created_at || 0));
    }

    return list;
  }, [products, conditionFilter, sortBy, isMyProduct]);

  // กรองและเรียงลำดับโพสต์ตามหาสินค้า
  const sortedWantToBuyPosts = useMemo(() => {
    let list = wantToBuyPosts.filter((p) => {
      if (p.status !== "active") return false;
      if (isMyPost(p)) return false;
      const bScore = p.author?.trustScore ?? p.author?.trust_score ?? 100;
      if (bScore < 50) return false;
      return true;
    });

    if (appliedMinPrice !== null) {
      list = list.filter((p) => p.budget >= appliedMinPrice);
    }
    if (appliedMaxPrice !== null) {
      list = list.filter((p) => p.budget <= appliedMaxPrice);
    }

    if (sortBy === "price_desc") {
      list.sort((a, b) => b.budget - a.budget);
    } else if (sortBy === "price_asc") {
      list.sort((a, b) => a.budget - b.budget);
    } else {
      list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    }

    return list;
  }, [wantToBuyPosts, sortBy, appliedMinPrice, appliedMaxPrice, isMyPost]);

  // การเลือกช่วงราคาจาก dropdown
  const handlePriceOptionChange = (val) => {
    setPriceOption(val);
    if (val === "custom") {
      setShowFilters(true);
      return;
    }
    const preset = PRICE_PRESETS.find((p) => p.key === val) || PRICE_PRESETS[0];
    setShowFilters(false);
    setMinPriceInput(preset.min !== null ? String(preset.min) : "");
    setMaxPriceInput(preset.max !== null ? String(preset.max) : "");
    setAppliedMinPrice(preset.min);
    setAppliedMaxPrice(preset.max);
  };

  // การกดใช้ช่วงราคา
  const handleApplyPriceFilter = (e) => {
    if (e) e.preventDefault();
    const min = minPriceInput ? parseFloat(minPriceInput) : null;
    const max = maxPriceInput ? parseFloat(maxPriceInput) : null;
    setAppliedMinPrice(min);
    setAppliedMaxPrice(max);
  };

  const handleResetPriceFilter = () => {
    setPriceOption("all");
    setShowFilters(false);
    setMinPriceInput("");
    setMaxPriceInput("");
    setAppliedMinPrice(null);
    setAppliedMaxPrice(null);
  };

  const handleLoadMoreProducts = async () => {
    if (loadingMore || !hasMoreProducts) return;
    const nextPage = page + 1;
    const category = categories.find((c) => c.slug === activeSlug);
    setLoadingMore(true);
    try {
      const prodRes = await fetchProductsPaginated({
        includeSold: false,
        categoryId: category?.id,
        categorySlug: category && category.slug !== "all" ? category.slug : undefined,
        categoryName: category && category.slug !== "all" ? category.name : undefined,
        q,
        condition: conditionFilter !== "all" ? conditionFilter : undefined,
        sort: sortBy,
        min_price: appliedMinPrice,
        max_price: appliedMaxPrice,
        excludeUserId: myId,
        excludeUsername: myUsername,
        page: nextPage,
        limit: 20,
      });
      const moreItems = (prodRes?.listings || []).filter(
        (p) => !isMyProduct(p) && isAvailableProduct(p)
      );
      setProducts((prev) => {
        const seen = new Set(prev.map((item) => String(item.id)));
        return [...prev, ...moreItems.filter((item) => !seen.has(String(item.id)))];
      });
      setPage(prodRes?.page || nextPage);
      setTotalProducts(Number(prodRes?.total ?? totalProducts));
      setHasMoreProducts(Boolean(prodRes?.hasMore));
    } catch (err) {
      setLoadError(err?.message || "โหลดสินค้าเพิ่มเติมไม่สำเร็จ");
    } finally {
      setLoadingMore(false);
    }
  };

  const hasPriceFilter = appliedMinPrice !== null || appliedMaxPrice !== null;

  return (
    <div className="flex flex-col gap-5">
      {/* ─── Header ─── */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => navigate(-1)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white border border-gray-200 text-gray-600 hover:text-[#f95721] transition-colors shadow-2xs"
            aria-label="ย้อนกลับ"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black text-ink-900 flex items-center gap-1.5 truncate">
              <PackageSearch size={19} className="text-brand-500 shrink-0" />
              <span className="truncate">
                {q ? `ค้นหา "${q}"` : "ค้นหาสินค้า & โพสต์ตามหา"}
              </span>
            </h1>
            {!loading && (
              <p className="text-[11px] text-ink-500 truncate mt-0.5">
                {`พบสินค้า ${displayedProducts.length} รายการ · โพสต์ตามหา ${sortedWantToBuyPosts.length} รายการ`}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ─── ตัวเลือกเลือกค้นหา: สินค้าที่ลงขาย vs โพสต์ตามหาสินค้า ─── */}
      <div className="grid grid-cols-2 p-1 bg-gray-100 rounded-2xl gap-1">
        <button
          onClick={() => {
            setActiveTab("products");
            const next = new URLSearchParams(searchParams);
            next.set("type", "products");
            setSearchParams(next);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 sm:px-4 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap ${
            activeTab === "products"
              ? "bg-white text-[#f95721] shadow-xs"
              : "text-gray-600 hover:text-gray-900"
          }`}
        >
          <ShoppingBag size={15} className="shrink-0" />
          <span className="truncate">สินค้าที่ลงขาย ({displayedProducts.length})</span>
        </button>

        <button
          onClick={() => {
            setActiveTab("wantToBuy");
            const next = new URLSearchParams(searchParams);
            next.set("type", "wantToBuy");
            setSearchParams(next);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 sm:px-4 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap ${
            activeTab === "wantToBuy"
              ? "bg-white text-[#f95721] shadow-xs"
              : "text-gray-600 hover:text-gray-900"
          }`}
        >
          <Flame size={15} className={activeTab === "wantToBuy" ? "text-[#f95721] shrink-0" : "text-gray-400 shrink-0"} />
          <span className="truncate">โพสต์ตามหาของ ({sortedWantToBuyPosts.length})</span>
        </button>
      </div>

      {/* ─── แถบเรียงลำดับราคาและตัวกรองแบบ Option ─── */}
      <div className="rounded-2xl border border-gray-100 bg-white p-2.5 sm:p-3.5 shadow-xs space-y-2.5">
        <div
          className={`grid gap-2 ${
            activeTab === "products" ? "grid-cols-3" : "grid-cols-2"
          }`}
        >
          {/* ตัวเลือกเรียงลำดับ */}
          <FilterDropdown
            label="เรียงลำดับ"
            icon={SlidersHorizontal}
            value={sortBy}
            align="left"
            onChange={setSortBy}
            options={[
              { value: "newest", label: "ล่าสุด" },
              { value: "price_asc", label: "ราคาต่ำ → สูง", shortLabel: "ต่ำ → สูง" },
              { value: "price_desc", label: "ราคาสูง → ต่ำ", shortLabel: "สูง → ต่ำ" },
            ]}
          />

          {/* ตัวเลือกสภาพสินค้า (เฉพาะแท็บสินค้า) */}
          {activeTab === "products" && (
            <FilterDropdown
              label="สภาพสินค้า"
              icon={Sparkles}
              value={conditionFilter}
              align="center"
              highlightCls={
                conditionFilter === "new"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : conditionFilter === "used"
                  ? "border-orange-200 bg-orange-50 text-orange-700"
                  : ""
              }
              onChange={(val) => {
                setConditionFilter(val);
                const next = new URLSearchParams(searchParams);
                if (val === "all") next.delete("condition");
                else next.set("condition", val);
                setSearchParams(next);
              }}
              options={[
                { value: "all", label: "ทั้งหมด" },
                { value: "new", label: "มือหนึ่ง (ของใหม่)", shortLabel: "มือหนึ่ง", dotCls: "bg-emerald-500" },
                { value: "used", label: "มือสอง", dotCls: "bg-orange-500" },
              ]}
            />
          )}

          {/* ตัวเลือกช่วงราคา */}
          <FilterDropdown
            label="ช่วงราคา"
            icon={Banknote}
            value={priceOption}
            align="right"
            highlightCls={
              hasPriceFilter || priceOption === "custom"
                ? "border-orange-300 bg-orange-50 text-[#f95721]"
                : ""
            }
            onChange={handlePriceOptionChange}
            options={[
              ...PRICE_PRESETS.map((preset) => ({
                value: preset.key,
                label: preset.label,
              })),
              { value: "custom", label: "กำหนดช่วงราคาเอง...", shortLabel: "กำหนดเอง" },
            ]}
          />
        </div>

        {/* ─── แผงกำหนดช่วงราคาเอง (เมื่อเลือก "กำหนดช่วงราคาเอง...") ─── */}
        {showFilters && (
          <form onSubmit={handleApplyPriceFilter} className="pt-2.5 border-t border-gray-100 space-y-2 animate-fade-in">
            <span className="block text-xs font-semibold text-gray-600">ระบุช่วงราคาที่ต้องการ:</span>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[96px]">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">฿</span>
                <input
                  type="number"
                  min={0}
                  value={minPriceInput}
                  onChange={(e) => setMinPriceInput(e.target.value)}
                  placeholder="ต่ำสุด"
                  className="w-full pl-6 pr-2 py-1.5 rounded-xl border border-gray-200 text-xs text-ink-900 outline-none focus:border-[#f95721]"
                />
              </div>
              <span className="text-gray-400 text-xs">-</span>
              <div className="relative flex-1 min-w-[96px]">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">฿</span>
                <input
                  type="number"
                  min={0}
                  value={maxPriceInput}
                  onChange={(e) => setMaxPriceInput(e.target.value)}
                  placeholder="สูงสุด"
                  className="w-full pl-6 pr-2 py-1.5 rounded-xl border border-gray-200 text-xs text-ink-900 outline-none focus:border-[#f95721]"
                />
              </div>
              <button
                type="submit"
                className="rounded-xl bg-[#f95721] text-white px-3.5 py-1.5 text-xs font-bold hover:bg-orange-600 transition-colors shadow-2xs"
              >
                ใช้ตัวกรอง
              </button>
              {hasPriceFilter && (
                <button
                  type="button"
                  onClick={handleResetPriceFilter}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-gray-500 hover:text-red-500 transition-colors py-1.5 px-2"
                >
                  <RotateCcw size={12} />
                  <span>ล้างราคา</span>
                </button>
              )}
            </div>
          </form>
        )}
      </div>

      {/* ─── หมวดหมู่สินค้า (เมื่ออยู่ในแท็บสินค้า) ─── */}
      {activeTab === "products" && (
        <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => {
                const nextParams = new URLSearchParams(searchParams);
                if (cat.slug === "all") nextParams.delete("category");
                else nextParams.set("category", cat.slug);
                setSearchParams(nextParams);
              }}
              className={`shrink-0 rounded-full px-4 py-1.5 text-xs sm:text-sm font-semibold transition-all duration-150 ${
                activeSlug === cat.slug
                  ? "bg-gradient-to-r from-brand-500 to-orange-500 text-white shadow-md"
                  : "bg-white text-ink-600 border border-surface-border hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      )}

      {/* ─── Active query & filter chips ─── */}
      {(q || hasPriceFilter) && (
        <div className="flex items-center gap-2 flex-wrap">
          {q && (
            <span className="flex items-center gap-2 rounded-full bg-brand-50 border border-brand-200 px-3.5 py-1 text-xs font-semibold text-brand-700">
              <Search size={12} />
              ค้นหา: "{q}"
              <button
                onClick={() => {
                  const nextParams = new URLSearchParams(searchParams);
                  nextParams.delete("q");
                  setSearchParams(nextParams);
                }}
                className="ml-1 hover:text-red-500 transition-colors"
                title="ล้างคำค้นหา"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {hasPriceFilter && (
            <span className="flex items-center gap-1.5 rounded-full bg-orange-100 border border-orange-200 px-3 py-1 text-xs font-bold text-[#f95721]">
              ช่วงราคา: {appliedMinPrice ? `฿${appliedMinPrice}` : "0"} - {appliedMaxPrice ? `฿${appliedMaxPrice}` : "ไม่จำกัด"}
              <button onClick={handleResetPriceFilter} className="hover:text-red-500">
                <X size={12} />
              </button>
            </span>
          )}
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-800"
        >
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle size={16} className="shrink-0 text-amber-600" />
            {loadError}
          </span>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-amber-800 border border-amber-200 hover:bg-amber-100/60 transition-colors"
          >
            <RefreshCw size={13} />
            ลองใหม่
          </button>
        </div>
      )}

      {/* ─── รายการแท็บ 1: สินค้าที่ลงขาย ─── */}
      {activeTab === "products" && (
        <div>
          {loading ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="aspect-[3/4] animate-pulse rounded-2xl bg-surface-muted" />
              ))}
            </div>
          ) : displayedProducts.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white p-8 text-center space-y-3">
              <EmptyState
                title="ไม่พบสินค้าที่ตรงกับการค้นหา"
                description={
                  sortedWantToBuyPosts.length > 0
                    ? `แต่พบโพสต์ตามหาสินค้านี้อยู่ ${sortedWantToBuyPosts.length} รายการ ลองดูว่ามีของตรงกันไหม`
                    : "ลองเปลี่ยนคำค้นหา หรือปรับตัวเลือกช่วงราคาดูนะ"
                }
              />
              {sortedWantToBuyPosts.length > 0 && (
                <button
                  onClick={() => setActiveTab("wantToBuy")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white px-4 py-2 text-xs font-bold transition-colors shadow-xs"
                >
                  <Flame size={14} /> ดูโพสต์ตามหา ({sortedWantToBuyPosts.length} รายการ)
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {displayedProducts.map((p) => (
                  <ProductCard key={p.id} product={p} />
                ))}
              </div>
              {hasMoreProducts && (
                <div className="mt-6 flex flex-col items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLoadMoreProducts}
                    disabled={loadingMore}
                    className="inline-flex items-center gap-2 rounded-xl border border-orange-200 bg-white px-6 py-2.5 text-sm font-bold text-[#f95721] shadow-xs hover:bg-orange-50 active:scale-[0.99] transition-all disabled:opacity-50"
                  >
                    <RefreshCw size={15} className={loadingMore ? "animate-spin" : ""} />
                    {loadingMore ? "กำลังโหลดเพิ่ม..." : "โหลดสินค้าเพิ่มเติม"}
                  </button>
                  <span className="text-xs text-ink-400">
                    แสดงแล้ว {displayedProducts.length} จาก {Math.max(totalProducts, displayedProducts.length)} รายการ
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ─── รายการแท็บ 2: โพสต์ตามหาสินค้า ─── */}
      {activeTab === "wantToBuy" && (
        <div>
          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-44 animate-pulse rounded-2xl bg-surface-muted" />
              ))}
            </div>
          ) : sortedWantToBuyPosts.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white p-8 text-center space-y-3">
              <EmptyState
                title="ไม่พบโพสต์ตามหาสินค้าที่ตรงกัน"
                description="ยังไม่มีใครโพสต์ตามหาสินค้านี้ในขณะนี้"
              />
              <Link
                to="/want-to-buy/create"
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white px-4 py-2 text-xs font-bold transition-colors shadow-xs"
              >
                <Sparkles size={14} /> สร้างโพสต์ตามหาสินค้า
              </Link>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {sortedWantToBuyPosts.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col justify-between rounded-2xl border border-surface-border bg-white p-5 shadow-sm hover:shadow-md transition-shadow"
                >
                  <div>
                    {/* Category & Time */}
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 border border-brand-100 px-2.5 py-0.5 text-xs font-bold text-brand-600">
                        {item.categoryName}
                      </span>
                      <span className="flex items-center gap-1 text-[11px] text-ink-400 shrink-0">
                        <Clock size={11} />
                        {timeAgo(item.createdAt)}
                      </span>
                    </div>

                    {/* Title */}
                    <h3 className="text-base font-bold text-ink-900 leading-snug line-clamp-2">
                      {item.title}
                    </h3>

                    {/* Description */}
                    {item.description && (
                      <p className="mt-1.5 text-xs text-ink-600 leading-relaxed line-clamp-3">
                        {item.description}
                      </p>
                    )}
                  </div>

                  {/* Footer */}
                  <div className="mt-4 pt-3 border-t border-surface-border flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      {/* Author */}
                      <Link
                        to={item.author?.id ? `/profile/${item.author.id}` : "#"}
                        className="flex items-center gap-2 group/author hover:opacity-85 transition-opacity"
                        title="ดูโปรไฟล์ผู้โพสต์"
                      >
                        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-brand-400 to-orange-400 text-xs font-bold text-white overflow-hidden shadow-2xs">
                          {item.author?.avatarUrl ? (
                            <img src={item.author.avatarUrl} alt="" className="h-full w-full object-cover" />
                          ) : (
                            (item.author?.name ? item.author.name.charAt(0) : "น")
                          )}
                        </div>
                        <span className="text-xs font-bold text-ink-900 group-hover/author:text-brand-600 transition-colors">
                          {item.author?.name || "สมาชิก RMUTI"}
                        </span>
                      </Link>

                      {/* Budget */}
                      <div className="flex items-center gap-1 text-sm font-extrabold text-brand-600">
                        <Banknote size={14} />
                        {formatCurrency(item.budget)}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex gap-2">
                      <button
                        onClick={() => navigate(`/chat?partnerId=${item.author?.id}`)}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 py-2 text-xs font-bold text-brand-700 hover:bg-brand-100 transition-colors"
                      >
                        <MessageCircle size={14} /> ทักไปเสนอขาย
                      </button>
                      {item.author?.id && (
                        <Link
                          to={`/profile/${item.author.id}`}
                          className="flex items-center justify-center rounded-xl border border-surface-border bg-white px-3 py-2 text-xs font-bold text-ink-700 hover:bg-gray-50 hover:text-brand-600 transition-colors shadow-2xs"
                        >
                          ดูโปรไฟล์
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}