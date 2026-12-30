import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Trophy, Crown, RefreshCw, Loader2, ArrowLeft, Banknote, ShoppingBag, Users, BarChart3,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAdminStore } from '@/store/adminStore';
import { useAuthStore } from '@/store/authStore';

const CHART_COLORS = [
  '#F97316', '#FACC15', '#22C55E', '#3B82F6', '#0EA5E9',
  '#A855F7', '#EC4899', '#14B8A6', '#F43F5E', '#64748B',
];

const RANK_CROWN = ['text-yellow-400', 'text-gray-400', 'text-amber-700'];

function Avatar({ src, name, size = 36 }) {
  const style = { width: size, height: size };
  if (src) {
    return <img src={src} alt={name} style={style} className="rounded-full object-cover shrink-0 bg-gray-100" />;
  }
  return (
    <div
      style={style}
      className="rounded-full bg-orange-100 text-orange-600 font-bold text-xs flex items-center justify-center shrink-0"
    >
      {(name || '?').charAt(0).toUpperCase()}
    </div>
  );
}

function SellerBarChart({ items, metric }) {
  const top = items.slice(0, 10);
  if (!top.length) return null;

  const getVal = (s) => (metric === 'revenue' ? s.revenue || 0 : s.dealCount || 0);
  const maxVal = Math.max(1, ...top.map(getVal));

  const chartH = 220;
  const padTop = 26;
  const padBottom = 56;
  const barAreaH = chartH - padTop - padBottom;
  const colW = Math.max(54, Math.min(82, Math.floor(640 / top.length)));
  const svgW = Math.max(360, top.length * colW + 24);

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${svgW} ${chartH}`}
        className="w-full min-w-[360px]"
        style={{ maxHeight: 260 }}
      >
        {/* Horizontal grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padTop + barAreaH * (1 - t);
          return (
            <line
              key={t}
              x1={12}
              x2={svgW - 12}
              y1={y}
              y2={y}
              stroke="#F3F4F6"
              strokeDasharray={t > 0 ? '4 4' : undefined}
            />
          );
        })}

        {top.map((s, i) => {
          const val = getVal(s);
          const h = Math.max(6, (val / maxVal) * barAreaH);
          const barW = Math.min(34, colW * 0.55);
          const cx = 12 + i * colW + colW / 2;
          const x = cx - barW / 2;
          const y = padTop + barAreaH - h;
          const color = CHART_COLORS[i % CHART_COLORS.length];
          const shortName = (s.name || '').split(' ')[0].slice(0, 10);
          const label = metric === 'revenue' ? `฿${val.toLocaleString()}` : `${val}`;

          return (
            <g key={s.id}>
              <rect x={x} y={y} width={barW} height={h} rx={8} fill={color} />
              <text
                x={cx}
                y={y - 6}
                textAnchor="middle"
                className="fill-gray-700"
                style={{ fontSize: 10.5, fontWeight: 700 }}
              >
                {label}
              </text>
              <text
                x={cx}
                y={padTop + barAreaH + 16}
                textAnchor="middle"
                className="fill-gray-700"
                style={{ fontSize: 10.5, fontWeight: 600 }}
              >
                {shortName}
              </text>
              <text
                x={cx}
                y={padTop + barAreaH + 31}
                textAnchor="middle"
                className="fill-gray-400"
                style={{ fontSize: 9.5 }}
              >
                #{i + 1}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function SellerDonutChart({ items, metric }) {
  const getVal = (s) => (metric === 'revenue' ? s.revenue || 0 : s.dealCount || 0);
  const total = items.reduce((sum, s) => sum + getVal(s), 0);
  const topSlices = items.slice(0, 5);
  const otherVal = items.slice(5).reduce((sum, s) => sum + getVal(s), 0);
  const slices = [
    ...topSlices.map((s, i) => ({
      id: s.id,
      name: s.name,
      value: getVal(s),
      color: CHART_COLORS[i % CHART_COLORS.length],
    })),
    ...(otherVal > 0 ? [{ id: 'others', name: 'ผู้ขายอื่นๆ', value: otherVal, color: '#CBD5E1' }] : []),
  ];

  const R = 68;
  const C = 2 * Math.PI * R;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4">
      <svg viewBox="0 0 200 200" className="h-48 w-48 shrink-0">
        <g transform="rotate(-90 100 100)">
          <circle cx="100" cy="100" r={R} fill="none" stroke="#F3F4F6" strokeWidth="32" />
          {slices.map((sl) => {
            const len = total ? (sl.value / total) * C : 0;
            const el = (
              <circle
                key={sl.id}
                cx="100"
                cy="100"
                r={R}
                fill="none"
                stroke={sl.color}
                strokeWidth="32"
                strokeDasharray={`${len} ${C - len}`}
                strokeDashoffset={-offset}
              />
            );
            offset += len;
            return el;
          })}
        </g>
        <text x="100" y="90" textAnchor="middle" className="fill-gray-400" style={{ fontSize: 11 }}>
          {metric === 'revenue' ? 'ยอดรวม' : 'ขายสำเร็จ'}
        </text>
        <text x="100" y="114" textAnchor="middle" className="fill-gray-900" style={{ fontSize: 20, fontWeight: 800 }}>
          {metric === 'revenue' ? `฿${total.toLocaleString()}` : total.toLocaleString()}
        </text>
        <text x="100" y="130" textAnchor="middle" className="fill-gray-400" style={{ fontSize: 10.5 }}>
          {metric === 'revenue' ? 'บาท' : 'รายการ'}
        </text>
      </svg>

      <div className="w-full space-y-1.5 text-xs">
        {slices.map((sl) => {
          const pct = total ? Math.round((sl.value / total) * 100) : 0;
          return (
            <div key={sl.id} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: sl.color }} />
                <span className="truncate font-medium text-gray-700">{sl.name}</span>
              </span>
              <span className="shrink-0 font-bold text-gray-800">{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AdminTopSellersPage() {
  const adminToken = useAdminStore((s) => s.token);
  const userToken = useAuthStore((s) => s.token);
  const token =
    adminToken ||
    userToken ||
    localStorage.getItem('cm_admin_token') ||
    localStorage.getItem('cm_token');

  const [sellers, setSellers] = useState([]);
  const [summary, setSummary] = useState({ totalDeals: 0, totalRevenue: 0, totalSellers: 0 });
  const [metric, setMetric] = useState('deals'); // 'deals' | 'revenue'
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const d = await api.adminGetSellerStats(token, 100);
      const list = d.topSellers || [];
      setSellers(list);
      setSummary({
        totalDeals: d.totalDeals ?? list.reduce((s, x) => s + (x.dealCount || 0), 0),
        totalRevenue: d.totalRevenue ?? list.reduce((s, x) => s + (x.revenue || 0), 0),
        totalSellers: d.totalSellers ?? list.length,
      });
    } catch (e) {
      setErr(e?.message || 'โหลดสถิติผู้ขายไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const sortedSellers = [...sellers].sort((a, b) =>
    metric === 'revenue'
      ? (b.revenue || 0) - (a.revenue || 0) || (b.dealCount || 0) - (a.dealCount || 0)
      : (b.dealCount || 0) - (a.dealCount || 0) || (b.revenue || 0) - (a.revenue || 0)
  );
  const topOne = sortedSellers[0] || null;
  const maxDeals = Math.max(1, ...sortedSellers.map((s) => s.dealCount || 0));
  const maxRevenue = Math.max(1, ...sortedSellers.map((s) => s.revenue || 0));

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/admin"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white border border-gray-200 text-gray-600 hover:text-orange-500 transition-colors shadow-2xs"
            aria-label="กลับไปแดชบอร์ด"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-gray-900 flex items-center gap-2">
              <Trophy size={22} className="text-yellow-500" />
              ผู้ขายที่มีจำนวนการขายสูงสุด (Top Sellers)
            </h1>
            <p className="text-xs text-gray-500 mt-0.5">
              สรุปอันดับผู้ขาย จำนวนธุรกรรมที่เสร็จสมบูรณ์ และมูลค่าการซื้อขายทั้งหมด
            </p>
          </div>
        </div>

        <div className="flex flex-wrap w-full sm:w-auto items-center justify-between sm:justify-end gap-2">
          <div className="flex rounded-xl border border-gray-200 bg-white p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setMetric('deals')}
              className={`rounded-lg px-3 py-1.5 transition-colors ${
                metric === 'deals' ? 'bg-orange-500 text-white' : 'text-gray-600 hover:text-orange-500'
              }`}
            >
              ตามจำนวนรายการ
            </button>
            <button
              type="button"
              onClick={() => setMetric('revenue')}
              className={`rounded-lg px-3 py-1.5 transition-colors ${
                metric === 'revenue' ? 'bg-orange-500 text-white' : 'text-gray-600 hover:text-orange-500'
              }`}
            >
              ตามยอดขาย (฿)
            </button>
          </div>

          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:border-orange-300 hover:text-orange-500 disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> รีเฟรช
          </button>
        </div>
      </div>

      {err && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-600">{err}</div>}

      {loading && !sellers.length ? (
        <div className="flex items-center justify-center gap-2 py-24 text-sm text-gray-400">
          <Loader2 size={18} className="animate-spin" /> กำลังโหลดสถิติผู้ขาย...
        </div>
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-gray-100 bg-white p-3.5 sm:p-5 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-orange-100">
                  <ShoppingBag size={18} className="text-orange-500" />
                </div>
                <div>
                  <p className="text-[11px] text-gray-500">ขายสำเร็จทั้งหมด</p>
                  <p className="text-lg sm:text-2xl font-black text-gray-900">{summary.totalDeals.toLocaleString()} รายการ</p>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-3.5 sm:p-5 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100">
                  <Banknote size={18} className="text-emerald-600" />
                </div>
                <div>
                  <p className="text-[11px] text-gray-500">มูลค่าการขายรวม</p>
                  <p className="text-lg sm:text-2xl font-black text-gray-900">฿{summary.totalRevenue.toLocaleString()}</p>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-3.5 sm:p-5 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-yellow-100">
                  <Users size={18} className="text-yellow-600" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-gray-500">ผู้ขายที่มีประวัติปิดการขาย</p>
                  <p className="text-2xl font-black text-gray-900">{summary.totalSellers.toLocaleString()} คน</p>
                  {topOne && (
                    <p className="text-[11px] text-orange-600 font-semibold truncate">
                      อันดับ 1: {topOne.name} ({topOne.dealCount} รายการ)
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {sortedSellers.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white p-12 text-center text-sm text-gray-400">
              ยังไม่มีธุรกรรมที่เสร็จสมบูรณ์
            </div>
          ) : (
            <>
              {/* Charts Grid */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="lg:col-span-2 rounded-2xl border border-gray-100 bg-white p-4 sm:p-6 shadow-sm">
                  <h2 className="mb-4 flex items-center gap-2.5 text-sm font-bold text-gray-900">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-orange-50">
                      <BarChart3 size={18} className="text-orange-500" />
                    </span>
                    กราฟเปรียบเทียบผู้ขายสูงสุด (Top {Math.min(10, sortedSellers.length)})
                  </h2>
                  <SellerBarChart items={sortedSellers} metric={metric} />
                </div>

                <div className="rounded-2xl border border-gray-100 bg-white p-4 sm:p-6 shadow-sm">
                  <h2 className="mb-4 flex items-center gap-2.5 text-sm font-bold text-gray-900">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-yellow-50">
                      <Trophy size={18} className="text-yellow-500" />
                    </span>
                    สัดส่วนการขายของผู้ขายอันดับต้นๆ
                  </h2>
                  <SellerDonutChart items={sortedSellers} metric={metric} />
                </div>
              </div>

              {/* Full Table */}
              <div className="rounded-2xl border border-gray-100 bg-white p-4 sm:p-6 shadow-sm">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-gray-900">อันดับผู้ขายทั้งหมด ({sortedSellers.length} คน)</h2>
                  <Link to="/admin/users" className="text-xs font-semibold text-orange-500 hover:underline">
                    ไปหน้าจัดการผู้ใช้ →
                  </Link>
                </div>

                {/* Mobile Card List */}
                <div className="md:hidden space-y-2.5">
                  {sortedSellers.map((s, i) => {
                    const pct =
                      metric === 'revenue'
                        ? Math.max(4, Math.round(((s.revenue || 0) / maxRevenue) * 100))
                        : Math.max(4, Math.round(((s.dealCount || 0) / maxDeals) * 100));
                    const sharePct =
                      metric === 'revenue'
                        ? summary.totalRevenue
                          ? Math.round(((s.revenue || 0) / summary.totalRevenue) * 100)
                          : 0
                        : summary.totalDeals
                        ? Math.round(((s.dealCount || 0) / summary.totalDeals) * 100)
                        : 0;
                    const barColor = CHART_COLORS[i % CHART_COLORS.length];

                    return (
                      <div key={s.id} className="rounded-xl border border-gray-100 bg-gray-50/70 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-5 flex justify-center shrink-0">
                              {i < 3 ? (
                                <Crown size={16} className={RANK_CROWN[i]} fill="currentColor" />
                              ) : (
                                <span className="text-xs font-bold text-gray-500">{i + 1}</span>
                              )}
                            </div>
                            <Avatar src={s.avatar} name={s.name} size={34} />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-gray-900 truncate">{s.name}</p>
                              <p className="text-[10px] text-gray-500 truncate">
                                {[s.username ? `@${s.username}` : null, s.faculty].filter(Boolean).join(' · ') || '-'}
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full bg-white border border-gray-200 px-2 py-0.5 text-[10px] font-bold text-gray-700">
                            Score {s.trustScore ?? 100}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs pt-1">
                          <span className="font-bold text-gray-800">{(s.dealCount || 0).toLocaleString()} รายการ</span>
                          <span className="font-extrabold text-emerald-600">฿{(s.revenue || 0).toLocaleString()}</span>
                        </div>

                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 rounded-full bg-gray-200">
                            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: barColor }} />
                          </div>
                          <span className="text-[10px] font-semibold text-gray-500">{sharePct}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto rounded-2xl border border-gray-100">
                  <table className="w-full min-w-[680px] text-left text-xs">
                    <thead className="bg-gray-50 text-gray-500">
                      <tr>
                        <th className="px-4 py-3 font-bold">อันดับ</th>
                        <th className="px-4 py-3 font-bold">ผู้ขาย</th>
                        <th className="px-4 py-3 font-bold">คณะ</th>
                        <th className="px-4 py-3 font-bold">กราฟสัดส่วน</th>
                        <th className="px-4 py-3 text-right font-bold">จำนวนการขาย</th>
                        <th className="px-4 py-3 text-right font-bold">ยอดขายรวม</th>
                        <th className="px-4 py-3 text-center font-bold">Trust Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {sortedSellers.map((s, i) => {
                        const pct =
                          metric === 'revenue'
                            ? Math.max(4, Math.round(((s.revenue || 0) / maxRevenue) * 100))
                            : Math.max(4, Math.round(((s.dealCount || 0) / maxDeals) * 100));
                        const sharePct =
                          metric === 'revenue'
                            ? summary.totalRevenue
                              ? Math.round(((s.revenue || 0) / summary.totalRevenue) * 100)
                              : 0
                            : summary.totalDeals
                            ? Math.round(((s.dealCount || 0) / summary.totalDeals) * 100)
                            : 0;
                        const barColor = CHART_COLORS[i % CHART_COLORS.length];

                        return (
                          <tr key={s.id} className="hover:bg-gray-50 transition-colors">
                            <td className="px-4 py-3">
                              {i < 3 ? (
                                <Crown size={17} className={RANK_CROWN[i]} fill="currentColor" />
                              ) : (
                                <span className="font-semibold text-gray-500">{i + 1}</span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2.5">
                                <Avatar src={s.avatar} name={s.name} size={32} />
                                <div className="min-w-0">
                                  <p className="font-semibold text-gray-900 truncate">{s.name}</p>
                                  {s.username && (
                                    <p className="text-[10px] text-gray-400 truncate">@{s.username}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-gray-600">{s.faculty || '-'}</td>
                            <td className="px-4 py-3 w-44">
                              <div className="flex items-center gap-2">
                                <div className="h-2 flex-1 rounded-full bg-gray-100">
                                  <div
                                    className="h-full rounded-full transition-all"
                                    style={{ width: `${pct}%`, background: barColor }}
                                  />
                                </div>
                                <span className="w-8 text-right text-[11px] text-gray-500">{sharePct}%</span>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-gray-900">
                              {(s.dealCount || 0).toLocaleString()} รายการ
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-emerald-600">
                              ฿{(s.revenue || 0).toLocaleString()}
                            </td>
                            <td className="px-4 py-3 text-center font-bold text-gray-800">
                              {s.trustScore ?? 100}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

export default AdminTopSellersPage;
