const { supabase } = require("../config/db");
const { sendSuccess, sendError } = require("../utils/response");
const { deleteConversations } = require("./chatController");
const { formatUser, formatStatus, formatCategory, getStatusId } = require("../utils/statusHelper");
const { resolveCategoryId } = require("../utils/categories");
const { sendUserNotification } = require("../utils/notify");
const { logAdminAction } = require("../middleware/adminAuth");
const { emitAdminBadgeUpdate } = require("../services/chatSocket");

function parseIsoSinceParam(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value.trim());
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function normalizeSupportBadgeStatus(code, name) {
  const c = String(code || "").trim().toLowerCase();
  const n = String(name || "").trim().toLowerCase();

  if (c) {
    if (["dismissed", "dismiss", "rejected", "reject", "ignored", "ignore"].includes(c)) return "dismissed";
    if (["in_progress", "in-progress", "progress", "checking", "investigating"].includes(c)) return "in_progress";
    if (["resolved", "resolve", "closed", "close", "completed", "complete", "done"].includes(c)) return "resolved";
    if (["open", "pending", "new", "waiting", "unread", "unresolved"].includes(c)) return "pending";
  }

  const value = `${c} ${n}`;
  if (/(dismiss|reject|ignore|เพิกเฉย|ปฏิเสธ)/.test(value)) return "dismissed";
  if (/(in_progress|in-progress|progress|กำลังตรวจสอบ|กำลังดำเนินการ)/.test(value)) return "in_progress";
  if (/(open|pending|new|wait|unresolved|รอ|เรื่องใหม่|เปิดเรื่อง|ยังไม่)/.test(value)) return "pending";
  if (/(resolv|closed|complete|done|เสร็จ|ปิดเรื่อง|ปิดเคส|จัดการแล้ว|แก้ไขแล้ว|ดำเนินการแล้ว|แก้ไข)/.test(value)) return "resolved";
  return "pending";
}

function isLegacySupportReportRow(row) {
  const targetType = String(row?.target_type || "").toLowerCase();
  const title = String(row?.target_title || "");
  return targetType === "support_ticket" || /ศูนย์ช่วยเหลือ|แจ้งปัญหาจากผู้ใช้/i.test(title);
}

// ----------------------------------------------------------------
// GET /api/admin/badges — จำนวนรายการรอตรวจสอบและรายการใหม่
// ----------------------------------------------------------------
async function getAdminBadges(req, res, next) {
  try {
    const usersSince = parseIsoSinceParam(req.query?.usersSince);
    const listingsSince = parseIsoSinceParam(req.query?.listingsSince);
    const wantedPostsSince = parseIsoSinceParam(req.query?.wantedPostsSince);
    const reviewsSince = parseIsoSinceParam(req.query?.reviewsSince);

    const pendingReportsPromise = supabase
      .from("reports")
      .select("id, target_type, target_title")
      .eq("status", "pending")
      .limit(1000);

    const supportStatusesPromise = supabase
      .from("support_ticket_status")
      .select("id, code, name");

    const countSince = async (buildQuery, since) => {
      if (!since) return 0;
      const { count, error } = await buildQuery(since);
      if (error) {
        console.warn("[getAdminBadges] count query warning:", error.message);
        return 0;
      }
      return count || 0;
    };

    const [
      { data: pendingReportRows, error: pendingRepErr },
      { data: supportStatusRows, error: supportStatErr },
      newUsers,
      newListings,
      newWantedPosts,
      newReviews,
    ] = await Promise.all([
      pendingReportsPromise,
      supportStatusesPromise,
      countSince(
        (since) =>
          supabase
            .from("users")
            .select("id", { count: "exact", head: true })
            .neq("role", "admin")
            .neq("status", "deleted")
            .gt("created_at", since),
        usersSince
      ),
      countSince(
        (since) =>
          supabase
            .from("products")
            .select("id", { count: "exact", head: true })
            .gt("created_at", since),
        listingsSince
      ),
      countSince(
        (since) =>
          supabase
            .from("wanted_posts")
            .select("id", { count: "exact", head: true })
            .gt("created_at", since),
        wantedPostsSince
      ),
      countSince(
        (since) =>
          supabase
            .from("reviews")
            .select("id", { count: "exact", head: true })
            .gt("created_at", since),
        reviewsSince
      ),
    ]);

    if (pendingRepErr) throw pendingRepErr;

    let pendingReports = 0;
    let legacySupportPending = 0;
    for (const row of pendingReportRows || []) {
      if (isLegacySupportReportRow(row)) {
        legacySupportPending += 1;
      } else {
        pendingReports += 1;
      }
    }

    let supportTicketsPending = 0;
    if (!supportStatErr && supportStatusRows?.length) {
      const pendingStatusIds = supportStatusRows
        .filter((s) => ["pending", "in_progress"].includes(normalizeSupportBadgeStatus(s.code, s.name)))
        .map((s) => s.id);
      if (pendingStatusIds.length > 0) {
        const { count, error: stErr } = await supabase
          .from("support_tickets")
          .select("id", { count: "exact", head: true })
          .in("status_id", pendingStatusIds);
        if (stErr) {
          console.warn("[getAdminBadges] support_tickets warning:", stErr.message);
        } else {
          supportTicketsPending = count || 0;
        }
      }
    } else if (supportStatErr) {
      console.warn("[getAdminBadges] support_ticket_status warning:", supportStatErr.message);
    }

    const pendingSupportTickets = legacySupportPending + supportTicketsPending;
    const pendingDisputes = pendingReports + pendingSupportTickets;

    res.json({
      badges: {
        pendingReports,
        pendingSupportTickets,
        pendingDisputes,
        newUsers,
        newListings,
        newWantedPosts,
        newReviews,
        total: pendingDisputes + newUsers + newListings + newWantedPosts + newReviews,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/admin/notifications — รายการแจ้งเตือนทั้งหมดสำหรับแอดมิน (แยกประเภท + สถานะรอตรวจสอบ)
// ----------------------------------------------------------------
async function getAdminNotifications(req, res, next) {
  try {
    const perSourceLimit = Math.min(Math.max(parseInt(req.query?.limit, 10) || 20, 5), 50);

    const safeQuery = async (label, queryPromise) => {
      try {
        const result = await queryPromise;
        if (result?.error) {
          console.warn(`[getAdminNotifications] ${label} warning:`, result.error.message);
          return [];
        }
        return result?.data || [];
      } catch (err) {
        console.warn(`[getAdminNotifications] ${label} error:`, err?.message || err);
        return [];
      }
    };

    const [
      pendingReportsCountRows,
      supportStatusRows,
      recentReports,
      recentSupportTickets,
      recentUsers,
      recentListings,
      recentWantedPosts,
      recentReviews,
    ] = await Promise.all([
      safeQuery(
        "pending_reports_count",
        supabase.from("reports").select("id, target_type, target_title").eq("status", "pending").limit(1000)
      ),
      safeQuery(
        "support_ticket_status",
        supabase.from("support_ticket_status").select("id, code, name")
      ),
      safeQuery(
        "reports",
        supabase
          .from("reports")
          .select("id, target_type, target_id, target_title, category, status, reporter_name, created_at")
          .order("created_at", { ascending: false })
          .limit(perSourceLimit)
      ),
      safeQuery(
        "support_tickets",
        supabase
          .from("support_tickets")
          .select("id, subject, message, created_at, support_categories(name), support_ticket_status(code, name), users!support_tickets_user_id_fkey(username, full_name)")
          .order("created_at", { ascending: false })
          .limit(perSourceLimit)
      ),
      safeQuery(
        "users",
        supabase
          .from("users")
          .select("id, username, full_name, university_email, created_at")
          .neq("role", "admin")
          .neq("status", "deleted")
          .order("created_at", { ascending: false })
          .limit(perSourceLimit)
      ),
      safeQuery(
        "products",
        supabase
          .from("products")
          .select("id, title, price, created_at, users!seller_id(username, full_name)")
          .order("created_at", { ascending: false })
          .limit(perSourceLimit)
      ),
      safeQuery(
        "wanted_posts",
        supabase
          .from("wanted_posts")
          .select("id, title, budget_min, budget_max, created_at, users!buyer_id(username, full_name)")
          .order("created_at", { ascending: false })
          .limit(perSourceLimit)
      ),
      safeQuery(
        "reviews",
        supabase
          .from("reviews")
          .select("id, rating, comment, created_at, reviewer:users!reviewer_id(username, full_name), reviewee:users!reviewee_id(username, full_name), transactions(products(title))")
          .order("created_at", { ascending: false })
          .limit(perSourceLimit)
      ),
    ]);

    let pendingReports = 0;
    let legacySupportPending = 0;
    for (const row of pendingReportsCountRows) {
      if (isLegacySupportReportRow(row)) {
        legacySupportPending += 1;
      } else {
        pendingReports += 1;
      }
    }

    let supportTicketsPending = 0;
    const pendingStatusIds = (supportStatusRows || [])
      .filter((s) => ["pending", "in_progress"].includes(normalizeSupportBadgeStatus(s.code, s.name)))
      .map((s) => s.id);
    if (pendingStatusIds.length > 0) {
      const { count, error: stErr } = await supabase
        .from("support_tickets")
        .select("id", { count: "exact", head: true })
        .in("status_id", pendingStatusIds);
      if (stErr) {
        console.warn("[getAdminNotifications] support_tickets count warning:", stErr.message);
      } else {
        supportTicketsPending = count || 0;
      }
    }

    const pendingSupportTickets = legacySupportPending + supportTicketsPending;
    const pendingDisputes = pendingReports + pendingSupportTickets;

    const notifications = [];

    for (const r of recentReports) {
      const isLegacySupport = isLegacySupportReportRow(r);
      const status = r.status || "pending";
      notifications.push({
        uid: `${isLegacySupport ? "support_legacy" : "report"}:${r.id}`,
        id: r.id,
        category: isLegacySupport ? "support" : "report",
        section: "disputes",
        title: isLegacySupport
          ? `แจ้งปัญหา: ${r.target_title || "ข้อความติดต่อแอดมิน"}`
          : `รายงานใหม่: ${r.target_title || `#${r.target_id || r.id}`}`,
        message: `${r.category || (isLegacySupport ? "ศูนย์ช่วยเหลือ" : "รายงานความไม่เหมาะสม")}${r.reporter_name ? ` • โดย ${r.reporter_name}` : ""}`,
        status,
        isPending: ["pending", "in_progress"].includes(status),
        link: isLegacySupport ? "/admin/disputes?tab=support" : "/admin/disputes?tab=reports",
        createdAt: r.created_at,
      });
    }

    for (const t of recentSupportTickets) {
      const catObj = Array.isArray(t.support_categories) ? t.support_categories[0] : t.support_categories;
      const statObj = Array.isArray(t.support_ticket_status) ? t.support_ticket_status[0] : t.support_ticket_status;
      const userObj = Array.isArray(t.users) ? t.users[0] : t.users;
      const status = normalizeSupportBadgeStatus(statObj?.code, statObj?.name);
      const senderName = userObj?.full_name || userObj?.username || "ผู้ใช้ในระบบ";
      notifications.push({
        uid: `support:${t.id}`,
        id: t.id,
        category: "support",
        section: "disputes",
        title: `แจ้งปัญหา: ${t.subject || "คำขอช่วยเหลือ"}`,
        message: `${catObj?.name || "ศูนย์ช่วยเหลือ"} • โดย ${senderName}`,
        status,
        isPending: ["pending", "in_progress"].includes(status),
        link: "/admin/disputes?tab=support",
        createdAt: t.created_at,
      });
    }

    for (const u of recentUsers) {
      notifications.push({
        uid: `user:${u.id}`,
        id: u.id,
        category: "user",
        section: "users",
        title: `ผู้ใช้สมัครใหม่: ${u.full_name || u.username || `#${u.id}`}`,
        message: u.university_email || (u.username ? `@${u.username}` : "สมาชิกใหม่"),
        status: "new",
        isPending: false,
        link: "/admin/users",
        createdAt: u.created_at,
      });
    }

    for (const p of recentListings) {
      const seller = Array.isArray(p.users) ? p.users[0] : p.users;
      const sellerName = seller?.full_name || seller?.username || "ผู้ขาย";
      notifications.push({
        uid: `listing:${p.id}`,
        id: p.id,
        category: "listing",
        section: "listings",
        title: `ประกาศสินค้าใหม่: ${p.title || `#${p.id}`}`,
        message: `฿${Number(p.price || 0).toLocaleString()} • โดย ${sellerName}`,
        status: "new",
        isPending: false,
        link: "/admin/listings",
        createdAt: p.created_at,
      });
    }

    for (const w of recentWantedPosts) {
      const buyer = Array.isArray(w.users) ? w.users[0] : w.users;
      const buyerName = buyer?.full_name || buyer?.username || "ผู้ซื้อ";
      const budgetMax = w.budget_max != null ? Number(w.budget_max) : null;
      const budgetMin = w.budget_min != null ? Number(w.budget_min) : null;
      const budgetLabel =
        budgetMax != null
          ? `ไม่เกิน ฿${budgetMax.toLocaleString()}`
          : budgetMin != null
          ? `เริ่มต้น ฿${budgetMin.toLocaleString()}`
          : "ไม่ระบุงบ";
      notifications.push({
        uid: `wanted:${w.id}`,
        id: w.id,
        category: "wanted",
        section: "wantedPosts",
        title: `โพสต์ตามหาใหม่: ${w.title || `#${w.id}`}`,
        message: `${budgetLabel} • โดย ${buyerName}`,
        status: "new",
        isPending: false,
        link: "/admin/wanted-posts",
        createdAt: w.created_at,
      });
    }

    for (const rv of recentReviews) {
      const reviewer = Array.isArray(rv.reviewer) ? rv.reviewer[0] : rv.reviewer;
      const reviewee = Array.isArray(rv.reviewee) ? rv.reviewee[0] : rv.reviewee;
      const prodTitle = rv.transactions?.products?.title || "คำสั่งซื้อ";
      const reviewerName = reviewer?.full_name || reviewer?.username || "ผู้รีวิว";
      const revieweeName = reviewee?.full_name || reviewee?.username || "คู่ค้า";
      const snippet = rv.comment ? ` — "${String(rv.comment).slice(0, 45)}"` : "";
      notifications.push({
        uid: `review:${rv.id}`,
        id: rv.id,
        category: "review",
        section: "reviews",
        title: `รีวิวใหม่ (${rv.rating || 0} ดาว): ${prodTitle}`,
        message: `${reviewerName} → ${revieweeName}${snippet}`,
        status: "new",
        isPending: false,
        link: "/admin/reviews",
        createdAt: rv.created_at,
      });
    }

    const toUtcMillis = (isoLike) => {
      if (!isoLike) return 0;
      const str = String(isoLike);
      const hasTz = /Z$|[+-]\d{2}:?\d{2}$/.test(str);
      const normalized = str.includes(" ") && !str.includes("T") ? str.replace(" ", "T") : str;
      const t = new Date(hasTz ? normalized : `${normalized}Z`).getTime();
      return Number.isNaN(t) ? 0 : t;
    };

    notifications.sort((a, b) => toUtcMillis(b.createdAt) - toUtcMillis(a.createdAt));

    res.json({
      notifications: notifications.slice(0, 60),
      pendingCounts: {
        pendingReports,
        pendingSupportTickets,
        pendingDisputes,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/admin/stats
// ----------------------------------------------------------------
async function getStats(req, res, next) {
  try {
    const [
      { count: totalUsers },
      { count: bannedUsers },
      { count: verifiedUsers },
      { count: activeListings },
      { count: soldListings },
      { count: totalTransactions },
      { count: openReports },
    ] = await Promise.all([
      supabase.from("users").select("*", { count: "exact", head: true }).neq("role", "admin"),
      supabase.from("users").select("*", { count: "exact", head: true }).eq("status", "banned"),
      supabase.from("users").select("*", { count: "exact", head: true }).not("email_verified_at", "is", null),
      supabase.from("products").select("*", { count: "exact", head: true }).eq("status_id", 1),
      supabase.from("products").select("*", { count: "exact", head: true }).eq("status_id", 3),
      supabase.from("transactions").select("*", { count: "exact", head: true }),
      supabase.from("reports").select("*", { count: "exact", head: true }).eq("status", "pending"),
    ]);

    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { count: newUsers7d } = await supabase
      .from("users")
      .select("*", { count: "exact", head: true })
      .gte("created_at", weekAgo);

    res.json({
      stats: {
        totalUsers: totalUsers || 0,
        bannedUsers: bannedUsers || 0,
        verifiedUsers: verifiedUsers || 0,
        pendingVerifications: 0,
        activeListings: activeListings || 0,
        soldListings: soldListings || 0,
        totalTransactions: totalTransactions || 0,
        openReports: openReports || 0,
        newUsers7d: newUsers7d || 0,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/admin/seller-stats
// ----------------------------------------------------------------
async function getSellerLeaderboard(req, res, next) {
  try {
    const { limit = 50, includeZero = "false" } = req.query;
    const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));

    const completedStatusId = getStatusId("transaction_status", "COMPLETED") || 3;

    const { data: txns, error: txErr } = await supabase
      .from("transactions")
      .select("seller_id, products(price)")
      .eq("status_id", completedStatusId);
    if (txErr) throw txErr;

    const { data: users, error: uErr } = await supabase
      .from("users")
      .select("id, full_name, username, avatar_url, profile_image_url, trust_score, status, faculties(name)")
      .neq("role", "admin");
    if (uErr) throw uErr;

    const salesMap = {};
    let totalDeals = 0;
    let totalRevenue = 0;
    (txns || []).forEach((t) => {
      const price = Number(t.products?.price) || 0;
      if (!salesMap[t.seller_id]) salesMap[t.seller_id] = { dealCount: 0, revenue: 0 };
      salesMap[t.seller_id].dealCount += 1;
      salesMap[t.seller_id].revenue += price;
      totalDeals += 1;
      totalRevenue += price;
    });

    const mapped = (users || []).map((u) => ({
      id: u.id,
      name: u.full_name || u.username,
      username: u.username || null,
      avatar: u.avatar_url || u.profile_image_url || null,
      faculty: u.faculties?.name || "",
      trustScore: u.trust_score ?? 100,
      status: u.status,
      dealCount: salesMap[u.id]?.dealCount || 0,
      revenue: salesMap[u.id]?.revenue || 0,
    }));

    const withSales = mapped.filter((u) => u.dealCount > 0);
    const baseList = includeZero === "true" ? mapped : withSales;
    const leaderboard = baseList
      .sort((a, b) => b.dealCount - a.dealCount || b.revenue - a.revenue)
      .slice(0, limitNum);

    res.json({
      topSellers: leaderboard,
      totalDeals,
      totalRevenue,
      totalSellers: withSales.length,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/admin/users
// ----------------------------------------------------------------
async function getUsers(req, res, next) {
  try {
    const { q = "", status = "", page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let query = supabase
      .from("users")
      .select(`
        id, username, full_name, university_email, faculty_id, major_id,
        phone, role, trust_score, status, ban_reason, successful_deal_count,
        average_rating, review_count, avatar_url, profile_image_url,
        last_seen_at, email_verified_at, created_at, updated_at,
        faculties(name), majors(name)
      `, { count: "exact" })
      .neq("role", "admin");

    if (q) {
      const cleanQ = q.trim();
      query = query.or(`username.ilike.%${cleanQ}%,full_name.ilike.%${cleanQ}%,university_email.ilike.%${cleanQ}%`);
    }

    if (status && status !== "all") {
      query = query.eq("status", status);
    } else {
      query = query.neq("status", "deleted");
    }

    query = query.order("created_at", { ascending: false }).range(offset, offset + parseInt(limit) - 1);

    const { data, error, count } = await query;
    if (error) throw error;

    const formattedUsers = (data || []).map(formatUser);
    res.json({ users: formattedUsers, total: count ?? formattedUsers.length, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/admin/users/:userId
// ----------------------------------------------------------------
async function getUserDetail(req, res, next) {
  try {
    const { userId } = req.params;
    const targetUid = parseInt(userId);
    if (isNaN(targetUid)) return res.status(404).json({ error: "ไม่พบผู้ใช้" });

    const { data: userRaw, error } = await supabase
      .from("users")
      .select(`
        id, username, full_name, university_email, faculty_id, major_id,
        phone, role, trust_score, status, ban_reason, successful_deal_count,
        average_rating, review_count, avatar_url, profile_image_url,
        last_seen_at, email_verified_at, created_at, updated_at,
        faculties(name), majors(name)
      `)
      .eq("id", targetUid)
      .maybeSingle();

    if (error || !userRaw) return res.status(404).json({ error: "ไม่พบผู้ใช้" });
    const user = formatUser(userRaw);

    // Products
    const { data: prods } = await supabase
      .from("products")
      .select(`
        id, title, price, status_id, condition_id, created_at,
        categories(id, name),
        product_images(id, image_url, is_primary)
      `)
      .eq("seller_id", targetUid)
      .order("created_at", { ascending: false });

    // Penalties & History
    const { data: penalties } = await supabase
      .from("user_penalties")
      .select(`id, reason, created_at, penalty_rules(action_type, points_deducted, description)`)
      .eq("user_id", targetUid)
      .order("created_at", { ascending: false });

    const { data: scoreHistory } = await supabase
      .from("user_score_history")
      .select("*")
      .eq("user_id", targetUid)
      .order("created_at", { ascending: false });

    res.json({
      user,
      products: prods || [],
      listings: prods || [],
      penalties: penalties || [],
      scoreHistory: scoreHistory || [],
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// POST /api/admin/users/:userId/ban
// ----------------------------------------------------------------
async function banUser(req, res, next) {
  try {
    const { userId } = req.params;
    const targetUid = parseInt(userId);
    const { reason = "ระงับบัญชีโดยผู้ดูแลระบบ" } = req.body;

    const { error } = await supabase
      .from("users")
      .update({
        status: "banned",
        ban_reason: reason,
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetUid);

    if (error) throw error;

    await logAdminAction(req.admin?.id, "user.ban", "user", targetUid, { reason }, req.ip);

    res.json({ message: "ระงับบัญชีสำเร็จ" });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// POST /api/admin/users/:userId/unban
// ----------------------------------------------------------------
async function unbanUser(req, res, next) {
  try {
    const { userId } = req.params;
    const targetUid = parseInt(userId);

    const { error } = await supabase
      .from("users")
      .update({
        status: "active",
        ban_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetUid);

    if (error) throw error;

    await logAdminAction(req.admin?.id, "user.unban", "user", targetUid, {}, req.ip);

    res.json({ message: "ปลดล็อกบัญชีสำเร็จ" });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// Helper: Cascade delete user account and all related data
// (แชท, สินค้าที่โพสต์, โพสต์ตามหาสินค้า, ฯลฯ ต้องหายทั้งหมด)
// ----------------------------------------------------------------
async function deleteUserAccount(targetUid, reason = "ลบบัญชีผู้ใช้") {
  const uid = parseInt(targetUid);
  if (isNaN(uid)) throw new Error("รหัสผู้ใช้ไม่ถูกต้อง");

  // 1. โพสตามหาสินค้า (Wanted / Want-to-buy posts)
  try {
    await supabase.from("wanted_posts").delete().eq("buyer_id", uid);
  } catch (err) {
    console.error("[deleteUserAccount] error deleting wanted_posts:", err?.message || err);
  }

  // 2. สินค้าที่โพสขาย (Products / Listings)
  try {
    const { data: userProducts } = await supabase
      .from("products")
      .select("id")
      .eq("seller_id", uid);

    const prodIds = (userProducts || []).map((p) => p.id);
    if (prodIds.length > 0) {
      // ลบห้องแชทที่คุยเกี่ยวกับสินค้าของ user นี้
      const { data: prodConvs } = await supabase
        .from("conversations")
        .select("id")
        .in("product_id", prodIds);
      if (prodConvs && prodConvs.length > 0) {
        await deleteConversations(prodConvs.map((c) => c.id));
      }

      // ลบธุรกรรม / นัดหมาย / การคืน ที่เกี่ยวกับสินค้าเหล่านี้
      const { data: prodTxs } = await supabase
        .from("transactions")
        .select("id")
        .in("product_id", prodIds);
      if (prodTxs && prodTxs.length > 0) {
        const txIds = prodTxs.map((t) => t.id);
        await supabase.from("appointments").delete().in("transaction_id", txIds);
        await supabase.from("return_requests").delete().in("transaction_id", txIds);
        await supabase.from("transactions").delete().in("id", txIds);
      }

      // ลบ wishlists, reports, images ของสินค้า
      await supabase.from("wishlists").delete().in("listing_id", prodIds);
      await supabase.from("reports").delete().eq("target_type", "product").in("target_id", prodIds);
      await supabase.from("product_images").delete().in("product_id", prodIds);
      await supabase.from("products").delete().in("id", prodIds);
    }
  } catch (err) {
    console.error("[deleteUserAccount] error deleting products:", err?.message || err);
  }

  // 3. แชท (Chats) ของผู้ใช้
  try {
    // หาห้องแชทที่ user นี้เข้าร่วม (เป็นสมาชิก หรือ เป็น buyer/seller)
    const { data: userMemberConvs } = await supabase
      .from("conversation_members")
      .select("conversation_id")
      .eq("user_id", uid);

    const memberConvIds = (userMemberConvs || []).map((c) => c.conversation_id);

    // หาห้องแชทจากตาราง conversations โดยตรง (เผื่อมีคอลัมน์ buyer_id หรือ seller_id)
    let directConvIds = [];
    try {
      const { data: dConvs } = await supabase
        .from("conversations")
        .select("id")
        .or(`buyer_id.eq.${uid},seller_id.eq.${uid}`);
      if (dConvs) directConvIds = dConvs.map((c) => c.id);
    } catch {
      // Ignore if columns don't exist
    }

    const allConvIds = [...new Set([...memberConvIds, ...directConvIds])];
    if (allConvIds.length > 0) {
      await deleteConversations(allConvIds);
    }

    // ลบข้อความที่ผู้ใช้เคยส่งในห้องอื่น ๆ (ถ้ายังมีเหลือ)
    const { data: userMsgs } = await supabase
      .from("messages")
      .select("id")
      .eq("sender_id", uid);
    if (userMsgs && userMsgs.length > 0) {
      const msgIds = userMsgs.map((m) => m.id);
      await supabase.from("message_attachments").delete().in("message_id", msgIds);
      await supabase.from("messages").delete().in("id", msgIds);
    }

    await supabase.from("conversation_members").delete().eq("user_id", uid);
  } catch (err) {
    console.error("[deleteUserAccount] error deleting chats:", err?.message || err);
  }

  // 4. ธุรกรรม / นัดหมาย ที่ผู้ใช้เป็นผู้ซื้อหรือผู้ขาย
  try {
    const { data: userTxs } = await supabase
      .from("transactions")
      .select("id")
      .or(`buyer_id.eq.${uid},seller_id.eq.${uid}`);
    if (userTxs && userTxs.length > 0) {
      const txIds = userTxs.map((t) => t.id);
      await supabase.from("appointments").delete().in("transaction_id", txIds);
      await supabase.from("return_requests").delete().in("transaction_id", txIds);
      await supabase.from("transactions").delete().in("id", txIds);
    }
  } catch (err) {
    console.error("[deleteUserAccount] error deleting transactions:", err?.message || err);
  }

  // 5. ข้อมูลที่เกี่ยวข้องอื่น ๆ
  try {
    await supabase.from("wishlists").delete().eq("user_id", uid);

    const { data: userRevs } = await supabase
      .from("reviews")
      .select("id")
      .or(`reviewer_id.eq.${uid},reviewee_id.eq.${uid}`);
    if (userRevs && userRevs.length > 0) {
      const revIds = userRevs.map((r) => r.id);
      await supabase.from("review_images").delete().in("review_id", revIds);
      await supabase.from("reviews").delete().in("id", revIds);
    }

    await supabase.from("reports").delete().eq("reporter_id", uid);
    await supabase.from("reports").delete().eq("target_type", "user").eq("target_id", uid);

    await supabase.from("notifications").delete().eq("user_id", uid);
    await supabase.from("support_tickets").delete().eq("user_id", uid);
    await supabase.from("user_interests").delete().eq("user_id", uid);
    await supabase.from("user_penalties").delete().eq("user_id", uid);
    await supabase.from("user_score_history").delete().eq("user_id", uid);

    await supabase.from("sessions").delete().eq("user_id", uid);
    await supabase.from("login_attempts").delete().eq("user_id", uid);
    await supabase.from("otp_codes").delete().eq("user_id", uid);
    await supabase.from("otp_request_log").delete().eq("user_id", uid);
    await supabase.from("password_reset_tokens").delete().eq("user_id", uid);
  } catch (err) {
    console.error("[deleteUserAccount] error cleaning dependencies:", err?.message || err);
  }

  // 6. ลบแถวผู้ใช้ในตาราง users (หากติด FK ให้ fallback อัปเดตสถานะเป็น deleted พร้อมล้างข้อมูลส่วนตัว)
  const { error: delErr } = await supabase.from("users").delete().eq("id", uid);
  if (delErr) {
    console.warn("[deleteUserAccount] Could not hard-delete user row, updating to deleted status:", delErr.message);
    await supabase
      .from("users")
      .update({
        status: "deleted",
        username: `deleted_${uid}`,
        full_name: "บัญชีถูกลบแล้ว",
        university_email: `deleted_${uid}@deleted.invalid`,
        email: `deleted_${uid}@deleted.invalid`,
        phone: null,
        avatar_url: null,
        profile_image_url: null,
        bio: null,
        ban_reason: reason || "ลบบัญชีผู้ใช้",
        updated_at: new Date().toISOString(),
      })
      .eq("id", uid);
  }
}

// ----------------------------------------------------------------
// DELETE /api/admin/users/:userId
// ----------------------------------------------------------------
async function deleteUser(req, res, next) {
  try {
    const { userId } = req.params;
    const targetUid = parseInt(userId);
    const { reason = "ลบบัญชีโดยผู้ดูแลระบบ" } = req.body;

    await deleteUserAccount(targetUid, reason);
    await logAdminAction(req.admin?.id, "user.delete", "user", targetUid, { reason }, req.ip);

    res.json({ message: "ลบบัญชีผู้ใช้ สินค้า แชท และโพสต์ตามหาสำเร็จ" });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/admin/listings
// ----------------------------------------------------------------
async function getAdminListings(req, res, next) {
  try {
    const { q = "", status = "", page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let query = supabase
      .from("products")
      .select(`
        id, title, price, description, view_count, created_at, updated_at,
        category_id, condition_id, status_id, seller_id,
        categories(id, name),
        product_conditions(id, name),
        product_status(id, name),
        users!seller_id(
          id, username, full_name, university_email, phone, profile_image_url, avatar_url,
          faculty_id, major_id, trust_score, faculties(name), majors(name)
        ),
        product_images(id, image_url, is_primary)
      `, { count: "exact" });

    if (q) {
      const cleanQ = q.trim();
      query = query.or(`title.ilike.%${cleanQ}%,description.ilike.%${cleanQ}%`);
    }

    if (status && status !== "all") {
      const statusId = getStatusId("product_status", status);
      if (statusId) query = query.eq("status_id", statusId);
    }

    query = query.order("created_at", { ascending: false }).range(offset, offset + parseInt(limit) - 1);

    const { data, error, count } = await query;
    if (error) throw error;

    // ดึงธุรกรรมและรีวิวที่ตรงกับสินค้าแต่ละชิ้นเท่านั้น
    const prodIds = (data || []).map((p) => p.id);
    const txnCountByProd = {};
    const reviewsByProd = {};
    if (prodIds.length > 0) {
      const { data: txns } = await supabase
        .from("transactions")
        .select("id, product_id")
        .in("product_id", prodIds);
      const txnToProd = {};
      (txns || []).forEach((t) => {
        txnCountByProd[t.product_id] = (txnCountByProd[t.product_id] || 0) + 1;
        txnToProd[t.id] = t.product_id;
      });
      const txnIds = (txns || []).map((t) => t.id);
      if (txnIds.length > 0) {
        const { data: prodReviews } = await supabase
          .from("reviews")
          .select(`
            id, transaction_id, rating, comment, created_at,
            reviewer:users!reviewer_id(id, username, full_name, avatar_url, profile_image_url)
          `)
          .in("transaction_id", txnIds)
          .order("created_at", { ascending: false });
        (prodReviews || []).forEach((r) => {
          const pid = txnToProd[r.transaction_id];
          if (!pid) return;
          (reviewsByProd[pid] ||= []).push({
            id: r.id,
            transaction_id: r.transaction_id,
            rating: r.rating,
            comment: r.comment || "",
            created_at: r.created_at,
            reviewer_name: r.reviewer?.full_name || r.reviewer?.username || "ผู้ซื้อ",
          });
        });
      }
    }

    // แปลง URL รูปที่เป็น path สัมพัทธ์ให้เป็น URL เต็ม (URL เต็มปล่อยตามเดิม)
    const publicBase = (
      process.env.API_PUBLIC_URL ||
      `${req.get("x-forwarded-proto") || req.protocol}://${req.get("host")}`
    ).replace(/\/$/, "");
    const resolveImg = (u) => {
      if (!u) return null;
      if (/^(https?:)?\/\//i.test(u) || u.startsWith("data:")) return u;
      return `${publicBase}${u.startsWith("/") ? "" : "/"}${u}`;
    };

    const listings = (data || []).map((p) => {
      // ผู้ลงประกาศ: ส่งชื่อครบทุกรูปแบบที่หน้าจออาจอ่าน
      const rawSeller = Array.isArray(p.users) ? p.users[0] : p.users;
      const fmt = rawSeller ? formatUser(rawSeller) || {} : {};
      const sellerName =
        rawSeller?.full_name || rawSeller?.username || fmt.name || fmt.display_name || "ไม่ทราบผู้ขาย";
      const sellerAvatar = resolveImg(
        rawSeller?.avatar_url || rawSeller?.profile_image_url || fmt.avatar_url
      );
      const seller = {
        ...fmt,
        id: rawSeller?.id ?? p.seller_id,
        username: rawSeller?.username || fmt.username || null,
        full_name: rawSeller?.full_name || fmt.full_name || null,
        university_email: rawSeller?.university_email || null,
        phone: rawSeller?.phone || null,
        faculty_name: (Array.isArray(rawSeller?.faculties) ? rawSeller.faculties[0] : rawSeller?.faculties)?.name || null,
        name: sellerName,
        display_name: sellerName,
        avatar_url: sellerAvatar,
        avatar: sellerAvatar,
        profile_image_url: sellerAvatar,
        trust_score: rawSeller?.trust_score ?? fmt.trust_score ?? null,
      };

      const prodStatus = formatStatus("product_status", p.product_status || p.status_id);
      const cond = formatStatus("product_conditions", p.product_conditions || p.condition_id);
      const cat = formatCategory(p.categories);

      // รูป: เรียงรูปหลักก่อน และแปลง URL
      const sortedImgs = [...(p.product_images || [])].sort(
        (a, b) => Number(!!b.is_primary) - Number(!!a.is_primary) || a.id - b.id
      );
      const images = sortedImgs.map((img, i) => {
        const url = resolveImg(img.image_url);
        return {
          id: img.id,
          url,
          imageUrl: url,
          image_url: url,
          is_cover: img.is_primary ?? i === 0,
          isCover: img.is_primary ?? i === 0,
        };
      });
      const primaryImage = images[0]?.url || null;

      const conditionName =
        p.product_conditions?.name || cond.name || (p.condition_id === 1 ? "มือหนึ่ง" : "มือสอง");

      return {
        id: String(p.id),
        title: p.title,
        price: parseFloat(p.price || 0),
        description: p.description,
        status: prodStatus.ui,
        statusCode: prodStatus.code,
        statusName: prodStatus.name,
        condition: cond.name.includes("หนึ่ง") ? "new" : "used_good",
        condition_id: p.condition_id,
        conditionName,
        condition_name: conditionName,
        product_conditions: p.product_conditions || { id: p.condition_id, name: conditionName },
        category_id: p.category_id,
        categories: cat,
        view_count: p.view_count || 0,
        transaction_count: txnCountByProd[p.id] || 0,
        reviews: reviewsByProd[p.id] || [],
        created_at: p.created_at,
        seller_id: p.seller_id,
        seller_name: sellerName,
        seller_email: rawSeller?.university_email || null,
        seller_username: rawSeller?.username || null,
        seller_phone: rawSeller?.phone || null,
        seller_faculty: seller.faculty_name,
        users: seller,
        seller,
        primary_image: primaryImage,
        image_url: primaryImage,
        cover_image: primaryImage,
        image_count: images.length,
        images,
        listing_images: images,
      };
    });

    res.json({ listings, total: count ?? listings.length, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// DELETE /api/admin/listings/:id
// ----------------------------------------------------------------
async function deleteListing(req, res, next) {
  try {
    const { id } = req.params;
    const prodId = parseInt(id, 10);
    const reason = String(req.body?.reason || "ละเมิดข้อกำหนดการใช้งาน").trim() || "ละเมิดข้อกำหนดการใช้งาน";

    // ดึงข้อมูลสินค้าและเจ้าของก่อนลบ เพื่อส่งแจ้งเตือน
    const { data: targetProd } = await supabase
      .from("products")
      .select("id, title, seller_id")
      .eq("id", prodId)
      .maybeSingle();

    const { data: convs } = await supabase.from("conversations").select("id").eq("product_id", prodId);
    if (convs?.length) await deleteConversations(convs.map((c) => c.id));

    await supabase.from("wishlists").delete().eq("listing_id", prodId);
    await supabase.from("reports").delete().eq("target_type", "product").eq("target_id", prodId);
    await supabase.from("product_images").delete().eq("product_id", prodId);

    let wasHiddenInstead = false;
    const { error } = await supabase.from("products").delete().eq("id", prodId);
    if (error) {
      // กรณีมีประวัติธุรกรรม (FK constraint) → ซ่อนประกาศถาวร (status_id = 4) แทน
      await supabase.from("product_status").upsert({ id: 4, name: "ถูกซ่อนโดยแอดมิน" });
      const { error: hideErr } = await supabase
        .from("products")
        .update({ status_id: 4, updated_at: new Date().toISOString() })
        .eq("id", prodId);
      if (hideErr) throw error;
      wasHiddenInstead = true;
    }

    await logAdminAction(
      req.admin?.id,
      wasHiddenInstead ? "listing.hide_permanent" : "listing.delete",
      "product",
      prodId,
      { reason, title: targetProd?.title },
      req.ip
    );

    if (targetProd?.seller_id) {
      await sendUserNotification({
        userId: targetProd.seller_id,
        type: "product",
        title: "ประกาศสินค้าของคุณถูกลบโดยผู้ดูแลระบบ",
        message: `ประกาศ "${targetProd.title}" ${wasHiddenInstead ? "ถูกซ่อนออกจากตลาดถาวร" : "ถูกลบออกจากระบบ"} เนื่องจาก: ${reason}`,
        referenceType: "product",
        referenceId: prodId,
      });
    }

    res.json({
      message: wasHiddenInstead
        ? "สินค้ามีประวัติธุรกรรม จึงซ่อนออกจากตลาดถาวรและแจ้งเตือนผู้ขายแล้ว"
        : "ลบสินค้าและแจ้งเตือนผู้ขายเรียบร้อยแล้ว",
    });
    emitAdminBadgeUpdate({ type: "listing_removed", id: prodId });
  } catch (err) {
    next(err);
  }
}

async function hideListing(req, res, next) {
  try {
    const { id } = req.params;
    const prodId = parseInt(id, 10);
    const reason = String(req.body?.reason || "เนื้อหาหรือรูปภาพไม่เหมาะสม / ผิดระเบียบ").trim() || "เนื้อหาหรือรูปภาพไม่เหมาะสม / ผิดระเบียบ";

    const { data: targetProd } = await supabase
      .from("products")
      .select("id, title, seller_id")
      .eq("id", prodId)
      .maybeSingle();

    if (!targetProd) return res.status(404).json({ error: "ไม่พบประกาศสินค้า" });

    await supabase.from("product_status").upsert({ id: 4, name: "ถูกซ่อนโดยแอดมิน" });
    const { error } = await supabase
      .from("products")
      .update({ status_id: 4, updated_at: new Date().toISOString() })
      .eq("id", prodId);
    if (error) throw error;

    await logAdminAction(req.admin?.id, "listing.hide", "product", prodId, { reason, title: targetProd.title }, req.ip);

    if (targetProd.seller_id) {
      await sendUserNotification({
        userId: targetProd.seller_id,
        type: "product",
        title: "ประกาศสินค้าของคุณถูกซ่อนโดยผู้ดูแลระบบ",
        message: `ประกาศ "${targetProd.title}" ถูกซ่อนชั่วคราวเนื่องจาก: ${reason} กรุณาแก้ไขให้ถูกต้องหรือติดต่อแอดมิน`,
        referenceType: "product",
        referenceId: prodId,
      });
    }

    res.json({ message: "ซ่อนประกาศและแจ้งเตือนเจ้าของประกาศเรียบร้อยแล้ว" });
    emitAdminBadgeUpdate({ type: "listing_hidden", id: prodId });
  } catch (err) {
    next(err);
  }
}

async function removeListing(req, res, next) {
  return deleteListing(req, res, next);
}

async function restoreListing(req, res, next) {
  try {
    const { id } = req.params;
    const prodId = parseInt(id, 10);
    const { data: targetProd } = await supabase
      .from("products")
      .select("id, title, seller_id")
      .eq("id", prodId)
      .maybeSingle();

    await supabase
      .from("products")
      .update({ status_id: 1, updated_at: new Date().toISOString() })
      .eq("id", prodId);

    await logAdminAction(req.admin?.id, "listing.restore", "product", prodId, { title: targetProd?.title }, req.ip);

    if (targetProd?.seller_id) {
      await sendUserNotification({
        userId: targetProd.seller_id,
        type: "product",
        title: "ประกาศสินค้าของคุณกลับมาแสดงแล้ว",
        message: `ผู้ดูแลระบบได้ปลดการซ่อนประกาศ "${targetProd.title}" แล้ว สินค้ากลับมาวางขายตามปกติ`,
        referenceType: "product",
        referenceId: prodId,
      });
    }

    res.json({ message: "กู้คืนประกาศสินค้าเรียบร้อยแล้ว" });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/admin/reviews
// ----------------------------------------------------------------
async function getAdminReviews(req, res, next) {
  try {
    const { q = "", rating = "", userId = "", page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let query = supabase
      .from("reviews")
      .select(`
        id, transaction_id, reviewer_id, reviewee_id, rating, comment, created_at, updated_at,
        reviewer:users!reviewer_id(id, username, full_name, university_email, avatar_url, profile_image_url),
        reviewee:users!reviewee_id(id, username, full_name, university_email, avatar_url, profile_image_url),
        images:review_images(id, image_url),
        transactions(id, buyer_id, seller_id, products(id, title, price))
      `, { count: "exact" });

    if (userId) {
      const uid = parseInt(userId, 10);
      if (!isNaN(uid)) {
        query = query.or(`reviewee_id.eq.${uid},reviewer_id.eq.${uid}`);
      }
    }

    if (q) {
      query = query.ilike("comment", `%${q.trim()}%`);
    }

    if (rating) {
      query = query.eq("rating", parseInt(rating));
    }

    query = query.order("created_at", { ascending: false }).range(offset, offset + parseInt(limit) - 1);

    const { data, error, count } = await query;
    if (error) throw error;

    const nameOf = (u) => u?.username || u?.full_name || null;
    const avatarOf = (u) => u?.avatar_url || u?.profile_image_url || null;

    const reviews = (data || []).map((r) => {
      const rer = r.reviewer || {};
      const ree = r.reviewee || {};
      const prod = r.transactions?.products || {};

      return {
        id: r.id,
        transaction_id: r.transaction_id,
        rating: r.rating,
        comment: r.comment || "",
        created_at: r.created_at,
        product_title: prod.title || "สินค้า",

        // ฟิลด์แบน (หน้า AdminReviewsPage อ่านแบบนี้)
        reviewer_id: r.reviewer_id,
        reviewer_name: nameOf(rer),
        reviewer_full_name: rer.full_name || null,
        reviewer_email: rer.university_email || null,
        reviewer_avatar: avatarOf(rer),
        reviewee_id: r.reviewee_id,
        reviewee_name: nameOf(ree),
        reviewee_full_name: ree.full_name || null,
        reviewee_email: ree.university_email || null,
        reviewee_avatar: avatarOf(ree),

        // ก้อนซ้อน (เผื่อที่อื่นใช้อยู่)
        reviewer: {
          id: rer.id,
          display_name: nameOf(rer),
          email: rer.university_email || null,
          avatar_url: avatarOf(rer),
        },
        reviewee: {
          id: ree.id,
          display_name: nameOf(ree),
          email: ree.university_email || null,
          avatar_url: avatarOf(ree),
        },
        images: (r.images || []).map((img) => img.image_url),
      };
    });

    res.json({ reviews, total: count ?? reviews.length, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// DELETE /api/admin/reviews/:id
// ----------------------------------------------------------------
async function deleteReview(req, res, next) {
  try {
    const { id } = req.params;
    const revId = parseInt(id);
    const { reason = "ลบโดยผู้ดูแลระบบ" } = req.body;

    const { data: rev } = await supabase.from("reviews").select("id, reviewee_id").eq("id", revId).single();
    if (!rev) return res.status(404).json({ error: "ไม่พบรีวิว" });

    await supabase.from("review_images").delete().eq("review_id", revId);
    await supabase.from("reviews").delete().eq("id", revId);

    // Recalculate reviewee rating
    const { data: allRevs } = await supabase.from("reviews").select("rating").eq("reviewee_id", rev.reviewee_id);
    const avg = allRevs?.length ? allRevs.reduce((s, r) => s + r.rating, 0) / allRevs.length : 0;
    await supabase.from("users").update({
      average_rating: parseFloat(avg.toFixed(2)),
      review_count: allRevs?.length || 0,
    }).eq("id", rev.reviewee_id);

    await logAdminAction(req.admin?.id, "review.delete", "review", revId, { reason }, req.ip);

    res.json({ message: "ลบรีวิวสำเร็จ" });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// Reports
// ----------------------------------------------------------------
const reportCtrl = require("./reportController");
const getReports = reportCtrl.getReports;
const resolveReport = reportCtrl.resolveReport;
const takeDownReportedItem = reportCtrl.takeDownReportedItem;

// ----------------------------------------------------------------
// GET /api/admin/audit-log
// ----------------------------------------------------------------
async function getAuditLog(req, res, next) {
  try {
    const { page = 1, limit = 50, action = "", targetType = "", q = "" } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    let query = supabase
      .from("admin_audit_log")
      .select(`
        id, admin_id, action, target_type, target_id, details, ip_address, created_at,
        admins(id, full_name, email)
      `, { count: "exact" });

    if (action && action !== "all") {
      query = query.eq("action", action);
    }
    if (targetType && targetType !== "all") {
      query = query.eq("target_type", targetType);
    }
    if (q && q.trim()) {
      const cleanQ = q.trim();
      query = query.or(`action.ilike.%${cleanQ}%,target_type.ilike.%${cleanQ}%,target_id.ilike.%${cleanQ}%`);
    }

    const { data, error, count } = await query
      .order("created_at", { ascending: false })
      .range(offset, offset + limitNum - 1);

    if (error) throw error;
    res.json({ logs: data || [], total: count ?? (data?.length || 0), page: pageNum, limit: limitNum });
  } catch (err) {
    next(err);
  }
}

// Verifications stubs (student_card_verifications not in 39-table schema)
async function getPendingVerifications(req, res) {
  res.json({ verifications: [] });
}
async function approveVerification(req, res) {
  res.json({ message: "อนุมัติเรียบร้อยแล้ว" });
}
async function rejectVerification(req, res) {
  res.json({ message: "ปฏิเสธเรียบร้อยแล้ว" });
}

// POST /api/admin/users/:userId/score — ปรับ/ตัดคะแนนความน่าเชื่อถือของผู้ใช้
async function adjustUserScore(req, res, next) {
  try {
    const { userId } = req.params;
    const { changeAmount, reason = "ปรับคะแนนโดยผู้ดูแลระบบ" } = req.body;
    const targetUid = parseInt(userId);
    const delta = parseInt(changeAmount);

    if (isNaN(targetUid) || isNaN(delta)) {
      return res.status(400).json({ error: "ระบุ userId และ changeAmount (ตัวเลขคะแนนที่ต้องการเพิ่มหรือตัด) ให้ถูกต้อง" });
    }

    const { data: user } = await supabase
      .from("users")
      .select("id, username, full_name, trust_score")
      .eq("id", targetUid)
      .maybeSingle();

    if (!user) return res.status(404).json({ error: "ไม่พบข้อมูลผู้ใช้นี้" });

    const currentScore = user.trust_score ?? 100;
    const newScore = Math.max(0, Math.min(100, currentScore + delta));
    const actualChange = newScore - currentScore;

    const { error: updErr } = await supabase
      .from("users")
      .update({ trust_score: newScore, updated_at: new Date().toISOString() })
      .eq("id", targetUid);
    if (updErr) throw updErr;

    // บันทึกประวัติคะแนน (ค่า source_type ต้องเป็น PENALTY / RECOVERY / ADMIN_ADJUST ตาม CHECK ของตาราง)
    const { error: histErr } = await supabase.from("user_score_history").insert({
      user_id: targetUid,
      change_amount: actualChange,
      score_after: newScore,
      source_type: "ADMIN_ADJUST",
      reason: reason,
    });
    if (histErr) console.warn("[adjustUserScore] history insert failed:", histErr.message);

    const notifTitle = delta < 0
      ? `คุณถูกตัดคะแนนความน่าเชื่อถือ ${delta} คะแนน`
      : `คะแนนความน่าเชื่อถือของคุณเพิ่มขึ้น +${delta} คะแนน`;
    await sendUserNotification({
      userId: targetUid,
      type: "score",
      title: notifTitle,
      message: `เหตุผล: ${reason} (คะแนนปัจจุบัน: ${newScore}/100)`,
      referenceType: "user",
      referenceId: targetUid,
    });

    await logAdminAction(req.admin?.id, "user.adjust_score", "user", targetUid, { delta, newScore, reason }, req.ip);

    res.json({
      message: `ปรับคะแนนเรียบร้อยแล้ว (${delta > 0 ? "+" : ""}${delta} คะแนน -> คงเหลือ ${newScore}/100)`,
      trustScore: newScore,
    });
  } catch (err) {
    next(err);
  }
}

async function triggerWeeklyRecovery(req, res, next) {
  try {
    const { force = true } = req.body || {};
    const { processWeeklySundayRecovery } = require("./meetupController");
    const result = await processWeeklySundayRecovery(Boolean(force));
    await logAdminAction(req.admin?.id, "system.weekly_recovery", "system", "trust_score", { force: Boolean(force), result }, req.ip);
    res.json({ message: "ดำเนินการกู้คืนคะแนนประจำสัปดาห์เรียบร้อยแล้ว", result });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/admin/wanted-posts  — รายการโพสต์ตามหาสินค้าสำหรับแอดมิน
// ----------------------------------------------------------------
async function getAdminWantedPosts(req, res, next) {
  try {
    const { q = "", status = "", category = "", page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page, 10) - 1) * parseInt(limit, 10);

    let query = supabase
      .from("wanted_posts")
      .select(`
        id, buyer_id, category_id, title, description, budget_min, budget_max, status_id, created_at, updated_at,
        categories(id, name),
        wanted_post_status(id, name),
        users!buyer_id(
          id, username, full_name, university_email, phone, avatar_url, profile_image_url,
          faculty_id, major_id, trust_score, faculties(name), majors(name)
        )
      `, { count: "exact" });

    if (q) {
      const cleanQ = q.trim();
      const numQ = parseFloat(cleanQ);

      // ค้นหา buyer ids ที่ชื่อหรืออีเมลตรงกับ cleanQ
      let matchedBuyerIds = [];
      try {
        const { data: matchedUsers } = await supabase
          .from("users")
          .select("id")
          .or(`username.ilike.%${cleanQ}%,full_name.ilike.%${cleanQ}%,university_email.ilike.%${cleanQ}%`)
          .limit(50);
        if (matchedUsers?.length) {
          matchedBuyerIds = matchedUsers.map((u) => u.id);
        }
      } catch (err) {
        console.warn("[getAdminWantedPosts] find buyers err:", err.message);
      }

      let orClauses = [`title.ilike.%${cleanQ}%`, `description.ilike.%${cleanQ}%`];
      if (!isNaN(numQ)) {
        orClauses.push(`budget_max.eq.${numQ}`, `budget_min.eq.${numQ}`);
      }
      if (matchedBuyerIds.length > 0) {
        orClauses.push(`buyer_id.in.(${matchedBuyerIds.join(",")})`);
      }
      query = query.or(orClauses.join(","));
    }

    if (status && status !== "all") {
      const statusId = getStatusId("wanted_post_status", status);
      if (statusId) query = query.eq("status_id", statusId);
    }

    if (category && category !== "all") {
      const catId = resolveCategoryId(category, null);
      if (catId) query = query.eq("category_id", catId);
    }

    query = query.order("created_at", { ascending: false }).range(offset, offset + parseInt(limit, 10) - 1);

    const { data, error, count } = await query;
    if (error) throw error;

    const posts = (data || []).map((w) => {
      const postStatus = formatStatus("wanted_post_status", w.wanted_post_status || w.status_id);
      const cat = formatCategory(w.categories);
      const buyer = w.users ? formatUser(w.users) : {};
      return {
        id: w.id,
        title: w.title,
        description: w.description || "",
        budgetMin: w.budget_min ? parseFloat(w.budget_min) : null,
        budgetMax: w.budget_max ? parseFloat(w.budget_max) : null,
        budget: w.budget_max || w.budget_min || 0,
        categoryId: cat?.slug || (w.category_id ? `cat-${w.category_id}` : "others"),
        categoryName: cat?.name || "ทั่วไป",
        categories: cat,
        status_id: w.status_id,
        status: postStatus.ui,
        statusCode: postStatus.code,
        statusName: postStatus.name,
        created_at: w.created_at,
        updated_at: w.updated_at,
        buyer_id: w.buyer_id,
        buyer,
        user: buyer,
      };
    });

    res.json({ posts, total: count ?? posts.length });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// DELETE /api/admin/wanted-posts/:id  — ลบโพสต์ตามหาสินค้า
// ----------------------------------------------------------------
async function deleteWantedPost(req, res, next) {
  try {
    const { id } = req.params;
    const postId = parseInt(id, 10);
    const { reason = "ลบโดยผู้ดูแลระบบ" } = req.body || {};

    if (isNaN(postId)) return res.status(400).json({ error: "รหัสโพสต์ไม่ถูกต้อง" });

    const { data: targetPost } = await supabase
      .from("wanted_posts")
      .select("id, title, buyer_id")
      .eq("id", postId)
      .maybeSingle();

    // ลบรายงานที่เกี่ยวข้องกับโพสต์นี้ (ถ้ามี)
    const { error: repWpErr } = await supabase
      .from("reports")
      .delete()
      .eq("target_type", "wanted_post")
      .eq("target_id", postId);
    if (repWpErr) console.warn("[deleteWantedPost] delete wanted_post reports warning:", repWpErr.message);

    const { error: repBrErr } = await supabase
      .from("reports")
      .delete()
      .eq("target_type", "buyer_request")
      .eq("target_id", postId);
    if (repBrErr) console.warn("[deleteWantedPost] delete buyer_request reports warning:", repBrErr.message);

    const { error } = await supabase.from("wanted_posts").delete().eq("id", postId);
    if (error) throw error;

    await logAdminAction(req.admin?.id, "wanted_post.delete", "wanted_post", postId, { reason }, req.ip);

    if (targetPost?.buyer_id) {
      await sendUserNotification({
        userId: targetPost.buyer_id,
        type: "system",
        title: "โพสต์ตามหาสินค้าของคุณถูกลบโดยผู้ดูแลระบบ",
        message: `โพสต์ "${targetPost.title}" ถูกลบออกจากระบบเนื่องจาก: ${reason}`,
        referenceType: "wanted_post",
        referenceId: postId,
      });
    }

    res.json({ message: "ลบโพสต์ตามหาสินค้าสำเร็จ" });
    emitAdminBadgeUpdate({ type: "wanted_post_removed", id: postId });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// PATCH /api/admin/wanted-posts/:id/status  — เปลี่ยนสถานะโพสต์ตามหา
// ----------------------------------------------------------------
async function updateWantedPostStatus(req, res, next) {
  try {
    const { id } = req.params;
    const postId = parseInt(id, 10);
    const { statusId, status, reason = "" } = req.body || {};

    if (isNaN(postId)) return res.status(400).json({ error: "รหัสโพสต์ไม่ถูกต้อง" });

    const targetStatusId = getStatusId("wanted_post_status", statusId ?? status);
    if (!targetStatusId) {
      return res.status(400).json({ error: "สถานะไม่ถูกต้อง" });
    }

    const { data, error } = await supabase
      .from("wanted_posts")
      .update({
        status_id: targetStatusId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", postId)
      .select(`
        id, buyer_id, category_id, title, description, budget_min, budget_max, status_id, created_at, updated_at,
        categories(id, name),
        wanted_post_status(id, name),
        users!buyer_id(
          id, username, full_name, university_email, phone, avatar_url, profile_image_url,
          faculty_id, major_id, trust_score, faculties(name), majors(name)
        )
      `)
      .single();

    if (error) throw error;

    await logAdminAction(req.admin?.id, "wanted_post.update_status", "wanted_post", postId, { targetStatusId, reason }, req.ip);

    const postStatus = formatStatus("wanted_post_status", data.wanted_post_status || data.status_id);
    const cat = formatCategory(data.categories);
    const buyer = data.users ? formatUser(data.users) : {};

    res.json({
      message: "อัปเดตสถานะโพสต์เรียบร้อยแล้ว",
      post: {
        id: data.id,
        title: data.title,
        status: postStatus.ui,
        statusName: postStatus.name,
        buyer,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  adjustUserScore,
  triggerWeeklyRecovery,
  getStats,
  getAdminBadges,
  getAdminNotifications,
  getSellerLeaderboard,
  getUsers,
  getUserDetail,
  banUser,
  unbanUser,
  deleteUser,
  deleteUserAccount,
  getAdminListings,
  deleteListing,
  hideListing,
  removeListing,
  restoreListing,
  getAdminReviews,
  deleteReview,
  getReports,
  resolveReport,
  takeDownReportedItem,
  getAuditLog,
  getPendingVerifications,
  approveVerification,
  rejectVerification,
  getAdminWantedPosts,
  deleteWantedPost,
  updateWantedPostStatus,
};
