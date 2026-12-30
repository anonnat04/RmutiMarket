const { supabase } = require("../config/db");
const { sendNotificationToUser, emitMeetupUpdate } = require("../services/chatSocket");
const { postMeetupChatMessage, postMeetupCheckInChatMessage } = require("../services/meetupChat");
const { formatUser, formatStatus, getStatusId } = require("../utils/statusHelper");

// ----------------------------------------------------------------
// ค่าคงที่ของระบบนัดรับ
// ----------------------------------------------------------------
// เวลานัดรับที่อนุญาต (นาทีนับจากเที่ยงคืน): 08:00 – 20:00 น.
const MEETUP_START_MIN = 8 * 60;
const MEETUP_END_MIN = 20 * 60;
const MEETUP_HOURS_TEXT = "นัดรับได้เฉพาะเวลา 08:00 – 20:00 น. เท่านั้น";

// รัศมีเช็คอิน (เมตร) และความคลาดเคลื่อน GPS สูงสุดที่ยอมรับ
// backend ตรวจรัศมีนี้เองก่อนเรียก DB จึงไม่ต้องแก้ค่า 200 ในฟังก์ชัน check_in_appointment()
const CHECKIN_RADIUS_M = 50;
const CHECKIN_MAX_ACCURACY_M = 200;

// ค่า fallback ถ้าอ่านกฎจากตาราง penalty_rules ไม่ได้ (ค่าจริงอยู่ในตาราง penalty_rules)
const NO_SHOW_GRACE_MINUTES = 45;
const LATE_CANCEL_THRESHOLD_MINUTES = 120;
const LATE_CANCEL_GRACE_MINUTES = 15;

// สถานะนัดหมาย: 1=PENDING 2=CONFIRMED 3=COMPLETED 4=CANCELLED 5=NO_SHOW
// สถานะธุรกรรม: 3=COMPLETED 4=CANCELLED

// ----------------------------------------------------------------
// Helper: วันที่/เวลาตามเขตเวลาไทย (เซิร์ฟเวอร์อาจใช้ UTC)
// ----------------------------------------------------------------
function todayInBangkok() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" }); // YYYY-MM-DD
}

// แปลง "วันที่ + เวลา" ของนัดหมาย (เวลาไทย) เป็น Date ที่ถูกต้องไม่ว่าเซิร์ฟเวอร์จะอยู่เขตเวลาไหน
function appointmentToDate(dateStr, timeStr) {
  const t = String(timeStr || "").slice(0, 5);
  return new Date(`${dateStr}T${t}:00+07:00`);
}

function toMinutes(t) {
  if (!t) return 0;
  const [h, m] = String(t).slice(0, 5).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function isWithinMeetupHours(timeStr) {
  if (!timeStr || !/^\d{1,2}:\d{2}/.test(String(timeStr))) return false;
  const mins = toMinutes(timeStr);
  return mins >= MEETUP_START_MIN && mins <= MEETUP_END_MIN;
}

function isParticipant(txn, userId) {
  if (!txn) return false;
  return String(txn.buyer_id) === String(userId) || String(txn.seller_id) === String(userId);
}

// Per-product in-process mutex to serialize concurrent acceptMeetup requests
const _productLocks = new Map();
async function withProductLock(productId, fn) {
  const key = String(productId);
  const prev = _productLocks.get(key) || Promise.resolve();
  let release;
  const next = new Promise((resolve) => { release = resolve; });
  const tail = prev.then(() => next, () => next);
  _productLocks.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (_productLocks.get(key) === tail) {
      _productLocks.delete(key);
    }
  }
}

// ระยะทางบนผิวโลก (เมตร) สูตร Haversine
function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ----------------------------------------------------------------
// Helper: อ่านกฎจากตาราง penalty_rules (cache 30 วินาที แก้ใน DB แล้วมีผลเอง)
// ----------------------------------------------------------------
let _rulesCache = { at: 0, map: {} };
async function getPenaltyRule(actionType) {
  if (Date.now() - _rulesCache.at > 30000) {
    const { data, error } = await supabase
      .from("penalty_rules")
      .select("id, action_type, points_deducted, threshold_minutes, grace_minutes, is_active");
    if (!error && data) {
      const map = {};
      data.forEach((r) => { map[r.action_type] = r; });
      _rulesCache = { at: Date.now(), map };
    }
  }
  return _rulesCache.map[actionType] || null;
}

// ----------------------------------------------------------------
// Helper: ตัดคะแนนความน่าเชื่อถือ (Trust Score) ตามกฎในตาราง penalty_rules
// หมายเหตุ: ต้องรัน fix_source_id.sql (เพิ่มคอลัมน์ user_score_history.source_id) ก่อน
// ----------------------------------------------------------------
async function recordPenalty(userId, actionType, reason, sourceId = null) {
  try {
    const rule = await getPenaltyRule(actionType);
    if (!rule || !rule.is_active) return { penalized: false, pointsDeducted: 0 }; // ไม่มีกฎหรือปิดกฎ = ไม่ตัดคะแนน

    // Trigger ในฐานข้อมูลอาจบันทึกโทษรายการเดียวกันไปแล้ว ตรวจ source_id ก่อนกันหักซ้ำ
    if (sourceId != null) {
      const { data: existingPenalty, error: historyCheckErr } = await supabase
        .from("user_score_history")
        .select("id")
        .eq("user_id", userId)
        .eq("source_type", "PENALTY")
        .eq("source_id", sourceId)
        .maybeSingle();
      if (historyCheckErr) throw historyCheckErr;
      if (existingPenalty) return { penalized: true, alreadyApplied: true, pointsDeducted: rule.points_deducted };
    }
    const pointsDeducted = rule.points_deducted;

    const { data: user } = await supabase
      .from("users")
      .select("trust_score")
      .eq("id", userId)
      .single();

    if (!user) return { penalized: false, pointsDeducted: 0 };

    const currentScore = user.trust_score ?? 100;
    const newScore = Math.max(0, currentScore - pointsDeducted);

    const { error: userUpdateErr } = await supabase.from("users").update({ trust_score: newScore }).eq("id", userId);
    if (userUpdateErr) throw userUpdateErr;

    const { error: penaltyInsertErr } = await supabase.from("user_penalties").insert({
      user_id: userId,
      penalty_rule_id: rule.id,
      reason: reason || actionType,
    });
    if (penaltyInsertErr) throw penaltyInsertErr;

    const { error: historyInsertErr } = await supabase.from("user_score_history").insert({
      user_id: userId,
      change_amount: -(currentScore - newScore),
      score_after: newScore,
      source_type: "PENALTY",
      source_id: sourceId,
      reason: reason || actionType,
    });
    if (historyInsertErr) throw historyInsertErr;
    console.log(`⚠️ [TrustScore Penalty] User ${userId} penalized -${pointsDeducted} pts for ${actionType} (New score: ${newScore})`);
    return { penalized: true, pointsDeducted: currentScore - newScore };
  } catch (err) {
    console.error("[recordPenalty] error:", err);
    return { penalized: false, pointsDeducted: 0, error: err?.message };
  }
}

async function persistAndSendNotification(userId, notification) {
  const payload = { ...notification, user_id: userId };
  try {
    const { data, error } = await supabase.from("notifications").insert(payload).select("*").single();
    if (error) throw error;
    sendNotificationToUser(userId, data || payload);
  } catch (err) {
    console.warn("[meetup notification] persist failed:", err?.message || err);
    sendNotificationToUser(userId, payload);
  }
}

// ----------------------------------------------------------------
// Helper: คืนคะแนนความน่าเชื่อถือ (Trust Score) เมื่อปิดดีลสำเร็จ (+20 คะแนน สูงสุด 100)
// ----------------------------------------------------------------
async function recoverScoreOnDeal(sellerId, transactionId) {
  try {
    const { data: existingRecovery } = await supabase
      .from("user_score_history")
      .select("id")
      .eq("user_id", sellerId)
      .eq("source_type", "RECOVERY")
      .eq("source_id", transactionId)
      .maybeSingle();
    if (existingRecovery) return;

    const { data: user } = await supabase
      .from("users")
      .select("trust_score")
      .eq("id", sellerId)
      .single();

    if (!user) return;

    const currentScore = user.trust_score ?? 100;
    if (currentScore < 100) {
      const newScore = Math.min(100, currentScore + 20);
      const pointsAdded = newScore - currentScore;

      const { error: scoreErr } = await supabase
        .from("users")
        .update({ trust_score: newScore })
        .eq("id", sellerId);
      if (scoreErr) {
        console.error("[recoverScoreOnDeal] users update error:", scoreErr);
        return;
      }

      const { error: histErr } = await supabase.from("user_score_history").insert({
        user_id: sellerId,
        change_amount: pointsAdded,
        score_after: newScore,
        source_type: "RECOVERY",
        source_id: transactionId,
        reason: "SUCCESSFUL_DEAL",
      });
      if (histErr) {
        console.error("[recoverScoreOnDeal] user_score_history insert error:", histErr);
      }

      await persistAndSendNotification(sellerId, {
        type: "score_recovery",
        title: "🎉 ได้รับ Trust Score คืน +20 คะแนน!",
        message: `คุณทำรายการสำเร็จ ระบบคืนคะแนนความน่าเชื่อถือให้ +${pointsAdded} คะแนน (คะแนนปัจจุบัน: ${newScore}/100)`,
        reference_type: "transaction",
        reference_id: transactionId,
      });
    }
  } catch (err) {
    console.error("[recoverScoreOnDeal] error:", err);
  }
}

// ----------------------------------------------------------------
// Background Job: คืนคะแนนความน่าเชื่อถือประจำวันอาทิตย์ (+5 คะแนน สูงสุด 100)
// ----------------------------------------------------------------
async function processWeeklySundayRecovery(force = false) {
  try {
    const now = new Date();
    const bkkString = now.toLocaleString("en-US", { timeZone: "Asia/Bangkok" });
    const bkkDate = new Date(bkkString);
    const dayOfWeek = bkkDate.getDay(); // 0 = Sunday

    if (dayOfWeek !== 0 && !force) {
      return { executed: false, reason: "Today is not Sunday" };
    }

    const year = bkkDate.getFullYear();
    const month = String(bkkDate.getMonth() + 1).padStart(2, "0");
    const day = String(bkkDate.getDate()).padStart(2, "0");
    const todayBangkokMidnight = new Date(`${year}-${month}-${day}T00:00:00+07:00`).toISOString();

    const { data: usersBelow100, error: usersErr } = await supabase
      .from("users")
      .select("id, username, trust_score, role")
      .lt("trust_score", 100);

    if (usersErr) {
      console.error("[processWeeklySundayRecovery] fetch users error:", usersErr);
      return { executed: false, error: usersErr.message };
    }

    if (!usersBelow100 || usersBelow100.length === 0) {
      return { executed: true, recoveredCount: 0, message: "No users need recovery" };
    }

    const { data: alreadyRecovered, error: histCheckErr } = await supabase
      .from("user_score_history")
      .select("user_id")
      .eq("source_type", "RECOVERY")
      .eq("reason", "WEEKLY_RECOVERY")
      .gte("created_at", todayBangkokMidnight);

    if (histCheckErr) {
      console.error("[processWeeklySundayRecovery] check history error:", histCheckErr);
    }

    const processedSet = new Set((alreadyRecovered || []).map((r) => r.user_id));
    let recoveredCount = 0;

    for (const user of usersBelow100) {
      if (processedSet.has(user.id)) continue;

      const currentScore = user.trust_score ?? 100;
      if (currentScore >= 100) continue;

      const newScore = Math.min(100, currentScore + 5);
      const pointsAdded = newScore - currentScore;
      if (pointsAdded <= 0) continue;

      const { error: insErr } = await supabase.from("user_score_history").insert({
        user_id: user.id,
        change_amount: pointsAdded,
        score_after: newScore,
        source_type: "RECOVERY",
        source_id: 2,
        reason: "WEEKLY_RECOVERY",
      });

      if (insErr) {
        console.error(`[processWeeklySundayRecovery] history insert failed for user ${user.id}:`, insErr);
        continue;
      }

      const { error: upErr } = await supabase
        .from("users")
        .update({ trust_score: newScore })
        .eq("id", user.id);

      if (upErr) {
        console.error(`[processWeeklySundayRecovery] user score update failed for user ${user.id}:`, upErr);
        continue;
      }

      await persistAndSendNotification(user.id, {
        type: "score_recovery",
        title: "🎉 ได้รับ Trust Score คืน +5 คะแนน!",
        message: `ระบบคืนคะแนนความน่าเชื่อถือประจำวันอาทิตย์ให้คุณ +${pointsAdded} คะแนน (คะแนนปัจจุบัน: ${newScore}/100)`,
        reference_type: "system",
        reference_id: null,
      });

      recoveredCount++;
    }

    console.log(`[processWeeklySundayRecovery] Complete: restored scores for ${recoveredCount} users.`);
    return { executed: true, recoveredCount };
  } catch (err) {
    console.error("[processWeeklySundayRecovery] fatal error:", err);
    return { executed: false, error: err.message };
  }
}

// ----------------------------------------------------------------
// GET /api/meetups/points  — จุดนัดรับทั้งหมด
// ----------------------------------------------------------------
async function getMeetupPoints(req, res, next) {
  try {
    const { data, error } = await supabase
      .from("locations")
      .select("id, name, description, latitude, longitude, created_at")
      .order("name");

    if (error) throw error;

    const points = (data || []).map((loc) => ({
      ...loc,
      latitude: parseFloat(loc.latitude),
      longitude: parseFloat(loc.longitude),
      is_active: true,
      isActive: true,
    }));

    res.json({ meetupPoints: points });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// Helper: ยกเลิกธุรกรรม + คืนสินค้าเป็นว่าง (AVAILABLE)
// ----------------------------------------------------------------
async function cancelTransactionAndRelease(transactionId, productId, nowIso) {
  let ok = true;
  if (transactionId) {
    const { error } = await supabase
      .from("transactions")
      .update({ status_id: 4, cancelled_at: nowIso }) // 4 = CANCELLED
      .eq("id", transactionId)
      .in("status_id", [1, 2]);
    if (error) {
      ok = false;
      console.error(`[cancelTransactionAndRelease] cancel transaction #${transactionId} failed:`, error.message);
    }
  }
  if (productId) {
    const { data: holding, error: holdErr } = await supabase
      .from("transactions")
      .select("id")
      .eq("product_id", productId)
      .eq("status_id", 2);
    if (holdErr) {
      ok = false;
      console.error(`[cancelTransactionAndRelease] check holding transactions for product #${productId} failed:`, holdErr.message);
    } else if (!holding?.length) {
      const { error } = await supabase
        .from("products")
        .update({ status_id: 1 }) // 1 = AVAILABLE
        .eq("id", productId)
        .eq("status_id", 2);
      if (error) {
        ok = false;
        console.error(`[cancelTransactionAndRelease] release product #${productId} failed:`, error.message);
      }
    }
  }
  return ok;
}

// ----------------------------------------------------------------
// Helper: Map Appointment to Frontend UI Model
// ----------------------------------------------------------------
function mapAppointment(a) {
  const rawApptStatus = formatStatus("appointment_status", a.appointment_status || a.status_id);
  const txn = a.transactions || {};
  const txnStatus = formatStatus("transaction_status", txn.transaction_status || txn.status_id);
  const bothConfirmed = Boolean(txn.buyer_received && txn.seller_handed_over);
  const apptStatus = (bothConfirmed || Number(txn.status_id) === 3) && ![4, 5].includes(Number(a.status_id))
    ? formatStatus("appointment_status", 3)
    : rawApptStatus;
  const prod = txn.products || {};
  const prodImgs = (prod.product_images || []).map((img, i) => ({
    id: img.id,
    url: img.image_url,
    imageUrl: img.image_url,
    is_cover: img.is_primary ?? (i === 0),
    isCover: img.is_primary ?? (i === 0),
  }));
  const primaryImg = prodImgs.find((img) => img.is_cover)?.url || prodImgs[0]?.url || null;

  const buyer = txn.buyer ? formatUser(txn.buyer) : {};
  const seller = txn.seller ? formatUser(txn.seller) : {};

  if (!txn.id || !prod.id || !txn.buyer || !txn.seller ||
      txn.buyer.status === "deleted" || txn.seller.status === "deleted") {
    return null;
  }

  const scheduledAt = `${a.appointment_date}T${a.appointment_time}`;
  const price = parseFloat(prod.price || 0);

  const realLocName = a.locations?.name || "จุดนัดรับ มทร.อีสาน";
  const meetingDetail = a.meeting_detail ? String(a.meeting_detail).trim() : null;

  const locObj = a.locations ? {
    ...a.locations,
    name: realLocName,
    latitude: parseFloat(a.locations.latitude),
    longitude: parseFloat(a.locations.longitude),
  } : null;
  return {
    id: a.id,
    transaction_id: a.transaction_id,
    transactionId: a.transaction_id,
    appointment_date: a.appointment_date,
    appointment_time: a.appointment_time,
    scheduledAt,
    scheduled_at: scheduledAt,
    location_id: a.location_id,
    locationId: a.location_id,
    location_detail: a.location_detail,
    locationDetail: a.location_detail,
    meeting_detail: meetingDetail,
    meetingDetail,
    note: meetingDetail || '',
    status_id: a.status_id,
    status: apptStatus.ui,
    statusCode: apptStatus.code,
    statusName: apptStatus.name,
    buyer_checked_in: !!a.buyer_checked_in,
    seller_checked_in: !!a.seller_checked_in,
    buyerCheckedIn: !!a.buyer_checked_in,
    sellerCheckedIn: !!a.seller_checked_in,
    buyer_checked_in_at: a.buyer_checked_in_at,
    seller_checked_in_at: a.seller_checked_in_at,
    cancelled_at: a.cancelled_at,
    cancellation_reason: a.cancellation_reason,
    created_at: a.created_at,
    confirmed_at: a.confirmed_at || null,
    confirmedAt: a.confirmed_at || null,
    created_by: a.created_by || null,
    createdBy: a.created_by || null,

    buyer_id: txn.buyer_id,
    seller_id: txn.seller_id,
    buyerId: txn.buyer_id,
    sellerId: txn.seller_id,
    product_id: txn.product_id,
    productId: txn.product_id,
    product_title: prod.title || "สินค้า",
    productTitle: prod.title || "สินค้า",
    product_image: primaryImg,
    productImage: primaryImg,
    image_url: primaryImg,
    imageUrl: primaryImg,
    agreed_price: price,
    agreedPrice: price,
    price,

    location: locObj,
    meetupPoint: locObj,
    meetup_points: locObj,
    locationName: realLocName,

    transaction: {
      id: txn.id,
      buyer_id: txn.buyer_id,
      seller_id: txn.seller_id,
      product_id: txn.product_id,
      price,
      agreed_price: price,
      status: txnStatus.ui,
      statusCode: txnStatus.code,
      buyer_received: !!txn.buyer_received,
      seller_handed_over: !!txn.seller_handed_over,
    },

    product: {
      id: prod.id,
      title: prod.title || "สินค้า",
      price,
      image_url: primaryImg,
      imageUrl: primaryImg,
      images: prodImgs,
    },
    listing: {
      id: prod.id,
      title: prod.title || "สินค้า",
      price,
      image_url: primaryImg,
      imageUrl: primaryImg,
      images: prodImgs,
    },

    buyer,
    seller,
    buyerInfo: buyer,
    sellerInfo: seller,
    reviews: txn.reviews || [],
  };
}

// ----------------------------------------------------------------
// Helper: ลบคำขอนัดที่ "เลยเวลานัดแล้วแต่ไม่มีใครกดยืนยัน" (PENDING = 1)
// ----------------------------------------------------------------
async function expireStalePendingAppointments() {
  try {
    const { data: pending, error } = await supabase
      .from("appointments")
      .select("id, appointment_date, appointment_time, transaction_id, transactions(id, product_id, buyer_id, seller_id)")
      .eq("status_id", 1)
      .lte("appointment_date", todayInBangkok());

    if (error || !pending?.length) return;

    const now = new Date();
    const nowIso = now.toISOString();

    for (const appt of pending) {
      const apptDate = appointmentToDate(appt.appointment_date, appt.appointment_time);
      if (isNaN(apptDate.getTime()) || apptDate > now) continue;

      const { data: removed } = await supabase
        .from("appointments")
        .delete()
        .eq("id", appt.id)
        .eq("status_id", 1)
        .select("id");
      if (!removed?.length) continue;

      const txn = appt.transactions || {};
      console.log(`🧹 [Expire Pending] Appointment #${appt.id} passed its time without confirmation — removed`);

      await cancelTransactionAndRelease(appt.transaction_id, txn.product_id, nowIso);

      for (const uid of [txn.buyer_id, txn.seller_id]) {
        if (!uid) continue;
        const notif = {
          user_id: uid,
          type: "meetup_cancelled",
          title: "คำขอนัดรับหมดอายุ",
          message: "คำขอนัดรับสินค้าถูกลบ เนื่องจากเลยเวลานัดโดยไม่มีการยืนยัน (ไม่มีการตัดคะแนน) สามารถขอนัดใหม่ได้",
          reference_type: "meetup",
          reference_id: appt.id,
        };
        try {
          const { data: ins } = await supabase.from("notifications").insert(notif).select("*").single();
          sendNotificationToUser(uid, ins || notif);
        } catch (_) {
          sendNotificationToUser(uid, notif);
        }
      }

      emitMeetupUpdate(appt.id, {
        meetupId: appt.id,
        status: "expired",
        statusCode: "EXPIRED",
        buyerId: txn.buyer_id,
        sellerId: txn.seller_id,
      });
    }
  } catch (err) {
    console.error("[expireStalePendingAppointments] error:", err.message);
  }
}

// ----------------------------------------------------------------
// Helper: ตรวจสอบและตัดจบนัดหมายที่เลยเวลา และตัดคะแนนคนไม่มาเช็คอิน
// ----------------------------------------------------------------
async function checkAndProcessNoShows() {
  try {
    await closeUnconfirmedDeliveries();
    await expireStalePendingAppointments();

    const noShowRule = await getPenaltyRule("NO_SHOW");
    const graceMin = noShowRule?.threshold_minutes ?? NO_SHOW_GRACE_MINUTES;

    const { data: confirmedAppts, error: fetchErr } = await supabase
      .from("appointments")
      .select(`
        id, appointment_date, appointment_time, transaction_id,
        buyer_checked_in, seller_checked_in, status_id,
        transactions(id, product_id, buyer_id, seller_id)
      `)
      .eq("status_id", 2);

    if (fetchErr || !confirmedAppts?.length) return;

    let noShowStatusId = 5;
    try {
      const { data: noShowDb } = await supabase
        .from("appointment_status")
        .select("id")
        .ilike("name", "%ไม่มา%")
        .limit(1)
        .maybeSingle();
      if (noShowDb?.id) noShowStatusId = noShowDb.id;
    } catch (_) {}

    const now = new Date();

    for (const appt of confirmedAppts) {
      if (!appt.appointment_date || !appt.appointment_time) continue;

      const apptDate = appointmentToDate(appt.appointment_date, appt.appointment_time);
      if (isNaN(apptDate.getTime())) continue;

      const deadline = new Date(apptDate.getTime() + graceMin * 60 * 1000);

      if (now > deadline) {
        const buyerCheckedIn = Boolean(appt.buyer_checked_in);
        const sellerCheckedIn = Boolean(appt.seller_checked_in);

        if (buyerCheckedIn && sellerCheckedIn) continue;

        const txn = appt.transactions || {};
        const nowIso = now.toISOString();

        const { data: claimed } = await supabase
          .from("appointments")
          .update({
            status_id: noShowStatusId,
            cancelled_at: nowIso,
            cancellation_reason: `หมดเวลาเช็คอิน (เกินเวลานัด ${graceMin} นาที ไม่มาตามนัด)`,
          })
          .eq("id", appt.id)
          .eq("status_id", 2)
          .select("id");

        if (!claimed?.length) continue;

        console.log(`🚨 [NO_SHOW Auto-Close] Appointment #${appt.id} passed ${graceMin}m deadline. Buyer checked in: ${buyerCheckedIn}, Seller checked in: ${sellerCheckedIn}`);

        await cancelTransactionAndRelease(appt.transaction_id, txn.product_id, nowIso);

        if (!buyerCheckedIn && txn.buyer_id) {
          const penalty = await recordPenalty(
            txn.buyer_id,
            "NO_SHOW",
            `ผู้ซื้อไม่มาตามนัดรับสินค้า (เกินเวลา ${graceMin} นาที) - นัดหมาย #${appt.id}`,
            appt.id
          );
          await persistAndSendNotification(txn.buyer_id, {
            type: penalty.penalized ? "penalty" : "meetup_cancelled",
            title: penalty.penalized ? "⚠️ คุณถูกตัดคะแนนเนื่องจากไม่มาตามนัด" : "นัดรับสิ้นสุดเนื่องจากไม่เช็คอิน",
            message: penalty.penalized
              ? `ระบบหัก ${penalty.pointsDeducted} คะแนนความน่าเชื่อถือ เนื่องจากไม่มาเช็คอินภายใน ${graceMin} นาที`
              : `นัดสิ้นสุดหลังเลยเวลาเช็คอิน ${graceMin} นาที โดยกฎคะแนนปัจจุบันไม่ได้บันทึกการหักคะแนน`,
            reference_type: "meetup",
            reference_id: appt.id,
          });
        }

        if (!sellerCheckedIn && txn.seller_id) {
          const penalty = await recordPenalty(
            txn.seller_id,
            "NO_SHOW",
            `ผู้ขายไม่มาตามนัดรับสินค้า (เกินเวลา ${graceMin} นาที) - นัดหมาย #${appt.id}`,
            appt.id
          );
          await persistAndSendNotification(txn.seller_id, {
            type: penalty.penalized ? "penalty" : "meetup_cancelled",
            title: penalty.penalized ? "⚠️ คุณถูกตัดคะแนนเนื่องจากไม่มาตามนัด" : "นัดรับสิ้นสุดเนื่องจากไม่เช็คอิน",
            message: penalty.penalized
              ? `ระบบหัก ${penalty.pointsDeducted} คะแนนความน่าเชื่อถือ เนื่องจากไม่มาเช็คอินภายใน ${graceMin} นาที`
              : `นัดสิ้นสุดหลังเลยเวลาเช็คอิน ${graceMin} นาที โดยกฎคะแนนปัจจุบันไม่ได้บันทึกการหักคะแนน`,
            reference_type: "meetup",
            reference_id: appt.id,
          });
        }

        if (buyerCheckedIn && !sellerCheckedIn && txn.buyer_id) {
          await persistAndSendNotification(txn.buyer_id, {
            type: "meetup_cancelled",
            title: "นัดหมายถูกตัดจบ (ผู้ขายไม่มาตามนัด)",
            message: `เนื่องจากผู้ขายไม่ได้มาเช็คอินภายใน ${graceMin} นาที ระบบจึงตัดจบนัดหมายและตัดคะแนนผู้ขาย`,
            reference_type: "meetup",
            reference_id: appt.id,
          });
        } else if (sellerCheckedIn && !buyerCheckedIn && txn.seller_id) {
          await persistAndSendNotification(txn.seller_id, {
            type: "meetup_cancelled",
            title: "นัดหมายถูกตัดจบ (ผู้ซื้อไม่มาตามนัด)",
            message: `เนื่องจากผู้ซื้อไม่ได้มาเช็คอินภายใน ${graceMin} นาที ระบบจึงตัดจบนัดหมายและนำสินค้ากลับสู่สถานะว่างขายใหม่`,
            reference_type: "meetup",
            reference_id: appt.id,
          });
        }

        emitMeetupUpdate(appt.id, {
          meetupId: appt.id,
          status: "no_show",
          statusCode: "NO_SHOW",
          buyerId: txn.buyer_id,
          sellerId: txn.seller_id,
        });
      }
    }
  } catch (err) {
    console.error("[checkAndProcessNoShows] error:", err.message);
  }
}

// ให้เวลา 24 ชั่วโมงหลังเช็คอินครบ สำหรับการกดยืนยันรับ/ส่งมอบสินค้า
// ถ้าฝ่ายไหนไม่กดยืนยัน จะถือว่าไม่มาตามนัดและโดนตัดคะแนน (NO_SHOW)
async function closeUnconfirmedDeliveries() {
  const PAGE_SIZE = 1000;
  let lastId = 0;

  const { data: unconfirmedStatus } = await supabase
    .from("transaction_status")
    .select("id, name")
    .ilike("name", "%UNCONFIRMED%")
    .maybeSingle();
  const unconfirmedId = unconfirmedStatus?.id || 6;

  while (true) {
    const { data: rows, error } = await supabase
      .from("appointments")
      .select("id, transaction_id, status_id, buyer_checked_in_at, seller_checked_in_at, transactions(id, product_id, buyer_id, seller_id, buyer_received, seller_handed_over, status_id)")
      .in("status_id", [2, 3])
      .eq("buyer_checked_in", true)
      .eq("seller_checked_in", true)
      .gt("id", lastId)
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);

    if (error || !rows?.length) break;
    lastId = rows[rows.length - 1].id;

    const now = Date.now();
    for (const appt of rows) {
      const checkedAt = [appt.buyer_checked_in_at, appt.seller_checked_in_at].map((v) => Date.parse(v)).filter(Number.isFinite);
      if (checkedAt.length !== 2 || now - Math.max(...checkedAt) < 24 * 60 * 60 * 1000) continue;
      const txn = appt.transactions;
      if (!txn || Number(txn.status_id) === 4 || Number(txn.status_id) === 5) continue;

      const buyerConfirmed = Boolean(txn.buyer_received);
      const sellerConfirmed = Boolean(txn.seller_handed_over);

      if (buyerConfirmed && sellerConfirmed) {
        if (Number(txn.status_id) !== 3) {
          await supabase.from("transactions").update({ status_id: 3, completed_at: new Date().toISOString() }).eq("id", txn.id);
          await supabase.from("appointments").update({ status_id: 3 }).eq("id", appt.id);
        }
        continue;
      }

      const reason = `ไม่กดยืนยันรับ/ส่งมอบสินค้าภายใน 24 ชั่วโมงหลังเช็คอินครบ (ถือว่าไม่มาตามนัด)`;
      const { data: claimed } = await supabase.from("appointments")
        .update({ status_id: 5, cancelled_at: new Date().toISOString(), cancellation_reason: reason })
        .eq("id", appt.id)
        .in("status_id", [2, 3])
        .select("id");
      if (!claimed?.length) continue;

      if (!buyerConfirmed && txn.buyer_id) {
        const penalty = await recordPenalty(
          txn.buyer_id,
          "NO_SHOW",
          `ผู้ซื้อไม่กดยืนยันรับสินค้าภายใน 24 ชั่วโมง (ถือว่าไม่มาตามนัด) - นัดหมาย #${appt.id}`,
          appt.id
        );
        await persistAndSendNotification(txn.buyer_id, {
          type: penalty.penalized ? "penalty" : "meetup_cancelled",
          title: "⚠️ คุณถูกตัดคะแนนเนื่องจากไม่กดยืนยันรับสินค้า",
          message: penalty.penalized
            ? `ระบบหัก ${penalty.pointsDeducted} คะแนนความน่าเชื่อถือ เนื่องจากคุณไม่กดยืนยันรับสินค้าตามกำหนด (ถือว่าไม่มาตามนัด)`
            : `คุณไม่กดยืนยันรับสินค้าตามกำหนด`,
          reference_type: "meetup",
          reference_id: appt.id,
        });
      }

      if (!sellerConfirmed && txn.seller_id) {
        const penalty = await recordPenalty(
          txn.seller_id,
          "NO_SHOW",
          `ผู้ขายไม่กดยืนยันส่งมอบสินค้าภายใน 24 ชั่วโมง (ถือว่าไม่มาตามนัด) - นัดหมาย #${appt.id}`,
          appt.id
        );
        await persistAndSendNotification(txn.seller_id, {
          type: penalty.penalized ? "penalty" : "meetup_cancelled",
          title: "⚠️ คุณถูกตัดคะแนนเนื่องจากไม่กดยืนยันส่งมอบสินค้า",
          message: penalty.penalized
            ? `ระบบหัก ${penalty.pointsDeducted} คะแนนความน่าเชื่อถือ เนื่องจากคุณไม่กดยืนยันส่งมอบสินค้าตามกำหนด (ถือว่าไม่มาตามนัด)`
            : `คุณไม่กดยืนยันส่งมอบสินค้าตามกำหนด`,
          reference_type: "meetup",
          reference_id: appt.id,
        });
      }

      if (buyerConfirmed && !sellerConfirmed && txn.buyer_id) {
        await persistAndSendNotification(txn.buyer_id, {
          type: "meetup_cancelled",
          title: "นัดหมายถูกตัดจบ (ผู้ขายไม่กดยืนยันส่งมอบ)",
          message: "คุณกดยืนยันรับสินค้าแล้ว แต่ผู้ขายไม่กดยืนยันส่งมอบตามกำหนด ระบบจึงตัดจบนัดหมายและตัดคะแนนผู้ขาย",
          reference_type: "meetup",
          reference_id: appt.id,
        });
      } else if (sellerConfirmed && !buyerConfirmed && txn.seller_id) {
        await persistAndSendNotification(txn.seller_id, {
          type: "meetup_cancelled",
          title: "นัดหมายถูกตัดจบ (ผู้ซื้อไม่กดยืนยันรับสินค้า)",
          message: "คุณกดยืนยันส่งมอบสินค้าแล้ว แต่ผู้ซื้อไม่กดยืนยันรับสินค้าตามกำหนด ระบบจึงตัดจบนัดหมายและตัดคะแนนผู้ซื้อ",
          reference_type: "meetup",
          reference_id: appt.id,
        });
      }

      await supabase.from("transactions").update({ status_id: unconfirmedId, cancelled_at: new Date().toISOString() }).eq("id", txn.id);

      if (!buyerConfirmed && !sellerConfirmed) {
        await supabase.from("products").update({ status_id: 1 }).eq("id", txn.product_id);
      }

      emitMeetupUpdate(appt.id, {
        meetupId: appt.id,
        status: "no_show",
        statusCode: "NO_SHOW",
        buyerId: txn.buyer_id,
        sellerId: txn.seller_id,
      });
    }

    if (rows.length < PAGE_SIZE) break;
  }
}

// กันไม่ให้ตรวจ No-show ถี่เกินไป (หน้าเช็คอินเรียก getMyMeetups ทุก 15 วินาที)
let lastNoShowCheck = 0;
async function maybeCheckNoShows() {
  const nowMs = Date.now();
  if (nowMs - lastNoShowCheck < 20000) return;
  lastNoShowCheck = nowMs;
  await checkAndProcessNoShows();
}

// ----------------------------------------------------------------
// GET /api/meetups  — นัดรับของฉัน
// ----------------------------------------------------------------
async function getMyMeetups(req, res, next) {
  try {
    await maybeCheckNoShows();

    const { status, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const { data: txns } = await supabase
      .from("transactions")
      .select("id")
      .or(`buyer_id.eq.${req.user.id},seller_id.eq.${req.user.id}`);

    const txnIds = txns?.map((t) => t.id) || [];
    if (!txnIds.length) return res.json({ meetups: [], total: 0 });

    let query = supabase
      .from("appointments")
      .select(`
        id, transaction_id, appointment_date, appointment_time,
        location_id, location_detail, meeting_detail, status_id,
        buyer_checked_in, seller_checked_in, buyer_checked_in_at, seller_checked_in_at,
        created_at, confirmed_at, created_by, cancelled_at, cancellation_reason,
        appointment_status(id, name),
        locations(id, name, description, latitude, longitude),
        transactions(
          id, product_id, buyer_id, seller_id, status_id, buyer_received, seller_handed_over,
          transaction_status(id, name),
          products(id, title, price, product_images(id, image_url, is_primary)),
          buyer:users!buyer_id(id, username, full_name, avatar_url, profile_image_url, status),
          seller:users!seller_id(id, username, full_name, avatar_url, profile_image_url, status),
          reviews(id, reviewer_id, reviewee_id, rating, comment, created_at)
        )
      `, { count: "exact" })
      .in("transaction_id", txnIds);

    if (status) {
      const statusId = getStatusId("appointment_status", status);
      if (statusId) query = query.eq("status_id", statusId);
    }

    query = query
      .order("created_at", { ascending: false })
      .range(offset, offset + parseInt(limit) - 1);

    const { data, error } = await query;
    if (error) throw error;

    // Auto-heal transactions/appointments where both sides confirmed delivery but status_id remained 2
    for (const a of data || []) {
      const t = a.transactions;
      if (
        t &&
        t.buyer_received &&
        t.seller_handed_over &&
        Number(t.status_id) !== 3 &&
        ![4, 5].includes(Number(t.status_id)) &&
        ![4, 5].includes(Number(a.status_id))
      ) {
        const nowIso = new Date().toISOString();
        await supabase.from("transactions").update({ status_id: 3, completed_at: nowIso }).eq("id", t.id);
        await supabase.from("appointments").update({ status_id: 3 }).eq("id", a.id);
        t.status_id = 3;
        a.status_id = 3;
        for (const rev of t.reviews || []) {
          if (rev.reviewee_id) {
            await recoverScoreOnDeal(rev.reviewee_id, t.id);
          }
        }
      }
    }

    const formatted = (data || []).map(mapAppointment).filter(Boolean);
    res.json({ meetups: formatted, total: formatted.length });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// GET /api/meetups/:id  — รายละเอียดนัดรับเดี่ยว (ไม่จำกัดด้วยหน้า 20 รายการ)
// ----------------------------------------------------------------
async function getMeetupById(req, res, next) {
  try {
    const meetupId = parseInt(req.params.id, 10);
    if (!Number.isInteger(meetupId) || meetupId <= 0) {
      return res.status(404).json({ error: "ไม่พบนัดรับสินค้านี้" });
    }

    await maybeCheckNoShows();

    const { data: appt, error } = await supabase
      .from("appointments")
      .select(`
        id, transaction_id, appointment_date, appointment_time,
        location_id, location_detail, meeting_detail, status_id,
        buyer_checked_in, seller_checked_in, buyer_checked_in_at, seller_checked_in_at,
        created_at, confirmed_at, created_by, cancelled_at, cancellation_reason,
        appointment_status(id, name),
        locations(id, name, description, latitude, longitude),
        transactions(
          id, product_id, buyer_id, seller_id, status_id, buyer_received, seller_handed_over,
          transaction_status(id, name),
          products(id, title, price, product_images(id, image_url, is_primary)),
          buyer:users!buyer_id(id, username, full_name, avatar_url, profile_image_url, status),
          seller:users!seller_id(id, username, full_name, avatar_url, profile_image_url, status),
          reviews(id, reviewer_id, reviewee_id, rating, comment, created_at)
        )
      `)
      .eq("id", meetupId)
      .maybeSingle();

    if (error) throw error;
    if (!appt || !appt.transactions) {
      return res.status(404).json({ error: "ไม่พบนัดรับสินค้านี้" });
    }
    if (!isParticipant(appt.transactions, req.user.id)) {
      return res.status(403).json({ error: "คุณไม่มีสิทธิ์เข้าถึงนัดรับนี้" });
    }

    const t = appt.transactions;
    if (
      t.buyer_received &&
      t.seller_handed_over &&
      Number(t.status_id) !== 3 &&
      ![4, 5].includes(Number(t.status_id)) &&
      ![4, 5].includes(Number(appt.status_id))
    ) {
      const nowIso = new Date().toISOString();
      await supabase.from("transactions").update({ status_id: 3, completed_at: nowIso }).eq("id", t.id);
      await supabase.from("appointments").update({ status_id: 3 }).eq("id", appt.id);
      t.status_id = 3;
      appt.status_id = 3;
      for (const rev of t.reviews || []) {
        if (rev.reviewee_id) {
          await recoverScoreOnDeal(rev.reviewee_id, t.id);
        }
      }
    }

    const mapped = mapAppointment(appt);
    if (!mapped) {
      return res.status(404).json({ error: "ไม่พบนัดรับสินค้านี้" });
    }

    res.json({ meetup: mapped });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// Helper: เปิดธุรกรรมใหม่
// ----------------------------------------------------------------
async function openNewTransaction(productId, buyerId, sellerId) {
  const { data: existingTxn } = await supabase
    .from("transactions")
    .select("id, buyer_id, seller_id, status_id, product_id")
    .eq("product_id", productId)
    .eq("buyer_id", buyerId)
    .is("cancelled_at", null)
    .is("completed_at", null)
    .in("status_id", [1, 2])
    .maybeSingle();

  if (existingTxn) {
    return { txn: existingTxn };
  }

  const { data: prod, error: pErr } = await supabase
    .from("products")
    .select("id, status_id")
    .eq("id", productId)
    .single();

  if (pErr || !prod) {
    return { error: "ไม่พบสินค้า" };
  }
  if (Number(prod.status_id) === 3) {
    return { error: "สินค้านี้ขายแล้ว ไม่สามารถนัดรับได้" };
  }
  if (Number(prod.status_id) === 2) {
    return { error: "สินค้านี้ติดจองกับผู้ซื้อรายอื่นแล้ว" };
  }

  const { data: newTxn, error: tErr } = await supabase
    .from("transactions")
    .insert({
      product_id: productId,
      buyer_id: buyerId,
      seller_id: sellerId,
      status_id: 1,
    })
    .select("id, buyer_id, seller_id, status_id, product_id")
    .single();

  if (tErr) throw tErr;
  return { txn: newTxn };
}

// ----------------------------------------------------------------
// POST /api/meetups  — นัดรับสินค้า
// ----------------------------------------------------------------
async function createMeetup(req, res, next) {
  let newlyCreatedTxn = null;
  try {
    let { transactionId, listingId, productId, sellerId, meetupPointId, locationId, scheduledAt, date, appointmentDate, time, appointmentTime, meetingDetail, locationName, locationLat, locationLng } = req.body;

    const targetProductId = productId || listingId;
    const finalLocationRaw = locationId || meetupPointId;
    const finalDate = appointmentDate || date || (scheduledAt ? scheduledAt.split("T")[0] : todayInBangkok());
    const finalTime = appointmentTime || time || (scheduledAt ? scheduledAt.split("T")[1]?.slice(0, 5) : "12:00");
    const finalMeetingDetail = meetingDetail == null ? null : String(meetingDetail).trim().slice(0, 300);

    if (!isWithinMeetupHours(finalTime)) {
      return res.status(400).json({ error: MEETUP_HOURS_TEXT });
    }
    if (!finalDate || String(finalDate) < todayInBangkok()) {
      return res.status(400).json({ error: "ไม่สามารถนัดรับย้อนหลังได้ กรุณาเลือกวันที่ตั้งแต่วันนี้เป็นต้นไป" });
    }
    if (appointmentToDate(finalDate, finalTime) <= new Date()) {
      return res.status(400).json({ error: "เวลานัดต้องเป็นเวลาในอนาคต" });
    }

    let resolvedLocationId = parseInt(finalLocationRaw);
    if (isNaN(resolvedLocationId) && (finalLocationRaw || locationName)) {
      const locationKeyMap = {
        'canteen39': 'โรงอาหาร 39',
        'library-cl': 'CL',
        'civil-eng': 'โยธา',
        'ee-building18': 'ตึก 18',
        'sci-arts': 'วิทยาศาสตร์',
        'student-center': 'กิจกรรม',
        'sports-complex': 'กีฬา',
        'admin-building': 'อาคารอำนวยการ',
        'it-building': 'IT',
        'mechanic-eng': 'เครื่องกล',
        'seven-eleven': '7-Eleven',
        'stadium': 'สนามกีฬา',
        'business-admin': 'บริหารธุรกิจ',
        'dormitory': 'หอพัก',
        'student-dev': 'พัฒนานักศึกษา',
        'eng-tech': 'วิศวกรรมศาสตร์',
        'boxing-gym': 'สนามมวย',
      };
      const searchName = locationKeyMap[finalLocationRaw] || locationName || finalLocationRaw;
      const { data: foundLoc } = await supabase
        .from("locations")
        .select("id, name")
        .ilike("name", `%${searchName}%`)
        .limit(1)
        .maybeSingle();
      if (foundLoc) {
        resolvedLocationId = foundLoc.id;
      }
    }
    if (isNaN(resolvedLocationId) || !resolvedLocationId) {
      return res.status(400).json({ error: "ไม่พบจุดนัดรับในระบบ กรุณาเลือกจุดอื่น" });
    }

    let txn = null;
    if (transactionId) {
      const { data } = await supabase
        .from("transactions")
        .select("id, buyer_id, seller_id, status_id, product_id")
        .eq("id", transactionId)
        .single();
      txn = data;
      if (!txn) {
        return res.status(404).json({ error: "ไม่พบข้อมูลรายการซื้อขาย" });
      }
      if (!isParticipant(txn, req.user.id)) {
        return res.status(403).json({ error: "คุณไม่ได้มีส่วนร่วมในรายการซื้อขายนี้" });
      }
      const { data: linkedProduct, error: linkedProductErr } = await supabase
        .from("products")
        .select("status_id")
        .eq("id", txn.product_id)
        .maybeSingle();
      if (linkedProductErr) throw linkedProductErr;
      if (Number(linkedProduct?.status_id) === 3) {
        return res.status(409).json({ error: "สินค้านี้ขายแล้ว ไม่สามารถนัดรับได้" });
      }
      if (Number(txn.status_id) === 3) {
        return res.status(400).json({ error: "รายการซื้อขายนี้เสร็จสิ้นแล้ว ไม่สามารถสร้างนัดใหม่ได้" });
      }
      if ([4, 5].includes(Number(txn.status_id))) {
        const r = await openNewTransaction(txn.product_id, txn.buyer_id, txn.seller_id);
        if (r.error) return res.status(400).json({ error: r.error });
        txn = r.txn;
        newlyCreatedTxn = txn;
      } else if (![1, 2].includes(Number(txn.status_id))) {
        return res.status(409).json({ error: "รายการนี้ไม่อยู่ในสถานะที่นัดรับได้" });
      }
    } else if (targetProductId) {
      const { data: product } = await supabase
        .from("products")
        .select("id, seller_id, price, title, status_id")
        .eq("id", targetProductId)
        .single();

      if (!product) return res.status(404).json({ error: "ไม่พบสินค้า" });
      if (product.seller_id === req.user.id) return res.status(400).json({ error: "ไม่สามารถซื้อสินค้าของตนเองได้" });
      if (Number(product.status_id) === 3) {
        return res.status(409).json({ error: "สินค้านี้ขายแล้ว ไม่สามารถนัดรับได้" });
      }

      const targetSellerId = sellerId ? parseInt(sellerId) : product.seller_id;
      if (String(targetSellerId) !== String(product.seller_id)) {
        return res.status(400).json({ error: "ผู้ขายไม่ตรงกับเจ้าของสินค้าจริง" });
      }

      const { data: existingTxns } = await supabase
        .from("transactions")
        .select("id, buyer_id, seller_id, status_id, product_id")
        .eq("product_id", targetProductId)
        .eq("buyer_id", req.user.id)
        .in("status_id", [1, 2])
        .limit(1);

      if (existingTxns?.length) {
        txn = existingTxns[0];
      } else {
        const r = await openNewTransaction(targetProductId, req.user.id, targetSellerId);
        if (r.error) return res.status(400).json({ error: r.error });
        txn = r.txn;
        newlyCreatedTxn = txn;
      }
    }

    if (!txn) {
      return res.status(400).json({ error: "ไม่พบข้อมูลรายการซื้อขาย" });
    }

    if (txn.seller_id) {
      const { data: sellerUser } = await supabase
        .from("users")
        .select("trust_score")
        .eq("id", txn.seller_id)
        .maybeSingle();
      if (sellerUser && (sellerUser.trust_score ?? 100) < 50) {
        if (newlyCreatedTxn) {
          await cancelTransactionAndRelease(txn.id, txn.product_id, new Date().toISOString());
          newlyCreatedTxn = null;
        }
        return res.status(403).json({
          error: "ผู้ขายรายนี้มีคะแนน Trust Score ต่ำกว่า 50 คะแนน จึงถูกระงับการทำธุรกรรมชั่วคราว",
          code: "SELLER_TRUST_SCORE_TOO_LOW",
        });
      }
    }

    const { data: confirmedAppointment, error: confirmedApptErr } = await supabase
      .from("appointments")
      .select("id")
      .eq("transaction_id", txn.id)
      .eq("status_id", 2)
      .limit(1)
      .maybeSingle();
    if (confirmedApptErr) throw confirmedApptErr;
    if (confirmedAppointment) {
      if (newlyCreatedTxn) {
        await cancelTransactionAndRelease(txn.id, txn.product_id, new Date().toISOString());
        newlyCreatedTxn = null;
      }
      return res.status(409).json({ error: "คุณมีนัดรับที่ยืนยันแล้วสำหรับสินค้านี้อยู่ ไม่สามารถนัดซ้อนเพิ่มได้" });
    }

    const { data: existingPending, error: pendingErr } = await supabase
      .from("appointments")
      .select("id")
      .eq("transaction_id", txn.id)
      .eq("status_id", 1);
    if (pendingErr) throw pendingErr;
    if (existingPending?.length) {
      const { error: cancelPendingErr } = await supabase.from("appointments").update({
        status_id: 4,
        cancelled_at: new Date().toISOString(),
        cancelled_by: req.user.id,
        cancellation_reason: "replaced_by_new_request",
      }).in("id", existingPending.map((a) => a.id)).eq("status_id", 1);
      if (cancelPendingErr) throw cancelPendingErr;
    }

    const { data: appointment, error: aErr } = await supabase
      .from("appointments")
      .insert({
        transaction_id: txn.id,
        appointment_date: finalDate,
        appointment_time: finalTime,
        location_id: resolvedLocationId,
        location_detail: locationName || null,
        meeting_detail: finalMeetingDetail || null,
        status_id: 1,
        created_by: req.user.id,
      })
      .select("id")
      .single();

    if (aErr) throw aErr;
    newlyCreatedTxn = null;

    const partnerId = txn.buyer_id === req.user.id ? txn.seller_id : txn.buyer_id;
    const notifData = {
      user_id: partnerId,
      type: "meetup_scheduled",
      title: "มีการนัดหมายรับสินค้าใหม่ 📍",
      message: `นัดรับวันที่ ${finalDate} เวลา ${finalTime}`,
      reference_type: "meetup",
      reference_id: appointment.id,
    };
    const { data: insertedNotif } = await supabase.from("notifications").insert(notifData).select("*").single();
    sendNotificationToUser(partnerId, insertedNotif || notifData);

    emitMeetupUpdate(appointment.id, {
      meetupId: appointment.id,
      status: "pending",
      statusCode: "PENDING",
      buyerId: txn.buyer_id,
      sellerId: txn.seller_id,
      productId: txn.product_id,
      appointmentDate: finalDate,
      appointmentTime: finalTime,
    });

    await postMeetupChatMessage({ appointmentId: appointment.id, event: "requested", actorId: req.user.id });

    res.status(201).json({
      message: "สร้างนัดรับสินค้าเรียบร้อยแล้ว",
      meetupId: appointment.id,
      appointment: { id: appointment.id },
      transactionId: txn.id,
    });
  } catch (err) {
    if (newlyCreatedTxn) {
      await cancelTransactionAndRelease(newlyCreatedTxn.id, newlyCreatedTxn.product_id, new Date().toISOString());
    }
    next(err);
  }
}

// ----------------------------------------------------------------
// POST /api/meetups/:id/accept  — ยืนยันนัดรับ
// ----------------------------------------------------------------
async function acceptMeetup(req, res, next) {
  try {
    const { id } = req.params;
    const { data: initialAppt } = await supabase
      .from("appointments")
      .select("id, status_id, created_by, appointment_date, appointment_time, transaction_id, transactions(id, product_id, buyer_id, seller_id, status_id)")
      .eq("id", id)
      .single();

    if (!initialAppt) return res.status(404).json({ error: "ไม่พบนัดรับ" });
    if (!isParticipant(initialAppt.transactions, req.user.id)) {
      return res.status(403).json({ error: "คุณไม่ได้มีส่วนร่วมในนัดรับนี้" });
    }

    if (initialAppt.created_by && String(initialAppt.created_by) === String(req.user.id)) {
      return res.status(403).json({ error: "คุณเป็นผู้สร้างนัดนี้ ต้องให้อีกฝ่ายเป็นผู้ยืนยัน" });
    }

    const productId = initialAppt.transactions?.product_id;
    if (!productId) {
      return res.status(404).json({ error: "ไม่พบสินค้าที่เกี่ยวข้องกับนัดรับนี้" });
    }

    const lockResult = await withProductLock(productId, async () => {
      const { data: appt } = await supabase
        .from("appointments")
        .select("id, status_id, created_by, appointment_date, appointment_time, transaction_id, transactions(id, product_id, buyer_id, seller_id, status_id)")
        .eq("id", id)
        .single();

      if (!appt) return { status: 404, body: { error: "ไม่พบนัดรับ" } };
      if (Number(appt.status_id) !== 1) {
        return { status: 400, body: { error: "นัดนี้ไม่อยู่ในสถานะรอยืนยัน" } };
      }
      if (appointmentToDate(appt.appointment_date, appt.appointment_time) <= new Date()) {
        return { status: 400, body: { error: "เลยเวลานัดแล้ว ไม่สามารถยืนยันได้ กรุณาสร้างนัดใหม่" } };
      }

      const { data: product, error: prodErr } = await supabase
        .from("products")
        .select("id, status_id")
        .eq("id", productId)
        .single();
      if (prodErr || !product) {
        return { status: 404, body: { error: "ไม่พบสินค้านี้ในระบบ" } };
      }
      if (Number(product.status_id) === 3) {
        return { status: 409, body: { error: "สินค้านี้ขายแล้ว ไม่สามารถยืนยันนัดได้" } };
      }

      // ตรวจสอบว่าสินค้านี้มีรายการซื้อขายหรือนัดรับที่ยืนยันแล้วกับผู้ซื้อรายอื่นหรือไม่
      const { data: productTxns, error: ptErr } = await supabase
        .from("transactions")
        .select("id, buyer_id, status_id")
        .eq("product_id", productId);
      if (ptErr) throw ptErr;

      const otherActiveTxn = (productTxns || []).find(
        (t) => Number(t.id) !== Number(appt.transaction_id) && [2, 3].includes(Number(t.status_id))
      );
      if (otherActiveTxn) {
        return { status: 409, body: { error: "สินค้านี้ถูกยืนยันนัดหรือขายให้ผู้ซื้อรายอื่นไปแล้ว" } };
      }

      const allProductTxnIds = (productTxns || []).map((t) => t.id);
      if (allProductTxnIds.length > 0) {
        const { data: confirmedAppts, error: caErr } = await supabase
          .from("appointments")
          .select("id, transaction_id")
          .in("transaction_id", allProductTxnIds)
          .in("status_id", [2, 3]);
        if (caErr) throw caErr;

        const conflicting = (confirmedAppts || []).find((a) => Number(a.id) !== Number(appt.id));
        if (conflicting) {
          return { status: 409, body: { error: "สินค้านี้ยืนยันนัดรับให้ผู้ซื้อรายอื่นแล้ว ไม่สามารถยืนยันซ้ำได้" } };
        }
      }

      // จองสินค้าแบบ compare-and-set ถ้ายังเป็น AVAILABLE (1 -> 2) เพื่อป้องกันกดพร้อมกัน
      let claimedProductFromAvailable = false;
      if (Number(product.status_id) === 1) {
        const { data: claimedProd, error: claimProdErr } = await supabase
          .from("products")
          .update({ status_id: 2 })
          .eq("id", productId)
          .eq("status_id", 1)
          .select("id");
        if (claimProdErr) throw claimProdErr;
        if (!claimedProd?.length) {
          return { status: 409, body: { error: "สินค้านี้ถูกจองหรือยืนยันนัดให้ผู้ซื้อรายอื่นแล้ว" } };
        }
        claimedProductFromAvailable = true;
      } else if (Number(product.status_id) !== 2) {
        return { status: 409, body: { error: "สินค้านี้ไม่อยู่ในสถานะที่ยืนยันนัดได้" } };
      }

      const prevTxnStatusId = appt.transactions?.status_id;
      const nowIso = new Date().toISOString();
      const { data: acc, error: accErr } = await supabase
        .from("appointments")
        .update({ status_id: 2, confirmed_at: nowIso })
        .eq("id", id)
        .eq("status_id", 1)
        .select("id");
      if (accErr || !acc?.length) {
        if (claimedProductFromAvailable) {
          await supabase.from("products").update({ status_id: 1 }).eq("id", productId).eq("status_id", 2);
        }
        return { status: 400, body: { error: "นัดนี้ถูกดำเนินการไปแล้ว" } };
      }

      const { error: txnUpErr } = await supabase
        .from("transactions")
        .update({ status_id: 2 })
        .eq("id", appt.transaction_id)
        .in("status_id", [1, 2]);
      if (txnUpErr) {
        await supabase.from("appointments").update({ status_id: 1, confirmed_at: null }).eq("id", id).eq("status_id", 2);
        if (claimedProductFromAvailable) {
          await supabase.from("products").update({ status_id: 1 }).eq("id", productId).eq("status_id", 2);
        }
        throw txnUpErr;
      }

      // ตรวจซ้ำหลังบันทึก เผื่อมีหลาย instance กดพร้อมกันขณะที่สินค้าเป็น status_id = 2 อยู่แล้ว
      if (allProductTxnIds.length > 0) {
        const { data: allConfirmedNow } = await supabase
          .from("appointments")
          .select("id, confirmed_at")
          .in("transaction_id", allProductTxnIds)
          .eq("status_id", 2)
          .order("confirmed_at", { ascending: true })
          .order("id", { ascending: true });

        if ((allConfirmedNow || []).length > 1 && Number(allConfirmedNow[0].id) !== Number(appt.id)) {
          await supabase.from("appointments").update({ status_id: 1, confirmed_at: null }).eq("id", id).eq("status_id", 2);
          if (Number(prevTxnStatusId) === 1) {
            await supabase.from("transactions").update({ status_id: 1 }).eq("id", appt.transaction_id).eq("status_id", 2);
          }
          if (claimedProductFromAvailable) {
            await supabase.from("products").update({ status_id: 1 }).eq("id", productId).eq("status_id", 2);
          }
          return { status: 409, body: { error: "สินค้านี้ยืนยันนัดรับให้ผู้ซื้อรายอื่นแล้ว ไม่สามารถยืนยันซ้ำได้" } };
        }
      }

      return { status: 200, appt };
    });

    if (lockResult.status !== 200) {
      return res.status(lockResult.status).json(lockResult.body);
    }
    const appt = lockResult.appt;

    const partnerId = appt.transactions?.buyer_id === req.user.id
      ? appt.transactions?.seller_id
      : appt.transactions?.buyer_id;

    if (partnerId) {
      try {
        const notifData = {
          user_id: partnerId,
          type: "meetup_confirmed",
          title: "คู่ค้ายืนยันการนัดรับเรียบร้อยแล้ว 🎉",
          message: "การนัดหมายได้รับการยืนยันแล้ว สามารถไปตามจุดนัดหมายได้เลย",
          reference_type: "meetup",
          reference_id: id,
        };
        const { data: insertedNotif } = await supabase.from("notifications").insert(notifData).select("*").single();
        sendNotificationToUser(partnerId, insertedNotif || notifData);
      } catch (nErr) {
        console.warn("[acceptMeetup] notification warning:", nErr.message);
      }
    }

    emitMeetupUpdate(id, {
      meetupId: Number(id),
      status: 'confirmed',
      statusCode: 'CONFIRMED',
      buyerId: appt.transactions?.buyer_id,
      sellerId: appt.transactions?.seller_id,
    });

    await postMeetupChatMessage({ appointmentId: Number(id), event: "confirmed", actorId: req.user.id });

    res.json({ message: "ยืนยันการนัดรับเรียบร้อยแล้ว" });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// POST /api/meetups/:id/checkin  — เช็คอินจุดนัดรับ
// backend ตรวจ: ความแม่นยำ GPS (<= 35 ม.) และระยะจากจุดนัด (<= 50 ม.) ก่อนส่งต่อให้ DB
// ----------------------------------------------------------------
function checkInErrorMessage(msg = "") {
  if (msg.includes("TOO_FAR")) {
    const m = msg.match(/TOO_FAR:\s*(\d+)/);
    return `คุณอยู่ไกลจากจุดนัดรับ${m ? ` ${Number(m[1]).toLocaleString()} เมตร` : ""} (ต้องอยู่ภายใน ${CHECKIN_RADIUS_M} เมตร) จึงเช็คอินไม่ได้`;
  }
  if (msg.includes("OUTSIDE_CHECKIN_WINDOW")) return "ยังไม่ถึงหรือเลยช่วงเวลาเช็คอินของนัดนี้";
  if (msg.includes("INVALID_COORDINATES")) return "ไม่พบพิกัด GPS กรุณาเปิด GPS แล้วลองใหม่";
  if (msg.includes("APPOINTMENT_NOT_ACTIVE")) return "นัดหมายนี้ยังไม่ได้ยืนยันหรือสิ้นสุดแล้ว";
  if (msg.includes("NOT_PARTICIPANT")) return "คุณไม่ได้มีส่วนร่วมในนัดรับนี้";
  if (msg.includes("APPOINTMENT_NOT_FOUND")) return "ไม่พบนัดรับ";
  return null;
}

async function checkInMeetup(req, res, next) {
  try {
    const { id } = req.params;
    const lat = parseFloat(req.body?.lat ?? req.body?.latitude);
    const lng = parseFloat(req.body?.lng ?? req.body?.longitude);
    const accuracy = parseFloat(req.body?.accuracy);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: "ไม่พบพิกัด GPS กรุณาเปิด GPS แล้วลองใหม่" });
    }

    // ตรวจระยะ 50 เมตรจากพิกัดจุดนัดใน DB ก่อน
    const { data: pre } = await supabase
      .from("appointments")
      .select("id, locations(latitude, longitude), transactions(buyer_id, seller_id)")
      .eq("id", id)
      .maybeSingle();
    if (!pre) return res.status(404).json({ error: "ไม่พบนัดรับ" });
    if (!isParticipant(pre.transactions, req.user.id)) {
      return res.status(403).json({ error: "คุณไม่ได้มีส่วนร่วมในนัดรับนี้" });
    }
    if (pre.locations) {
      const targetLat = parseFloat(pre.locations.latitude);
      const targetLng = parseFloat(pre.locations.longitude);
      if (Number.isFinite(targetLat) && Number.isFinite(targetLng)) {
        const dist = haversineMeters(lat, lng, targetLat, targetLng);
        if (dist > CHECKIN_RADIUS_M) {
          return res.status(400).json({
            error: `คุณอยู่ไกลจากจุดนัดรับ ${Math.round(dist).toLocaleString()} เมตร (ต้องอยู่ภายใน ${CHECKIN_RADIUS_M} เมตร) จึงเช็คอินไม่ได้`,
          });
        }
      }
    }

    // กันค่าตำแหน่งที่คลาดเคลื่อนมาก (เช่น เปิดบนคอมที่ใช้ Wi-Fi/IP)
    if (Number.isFinite(accuracy) && accuracy > CHECKIN_MAX_ACCURACY_M) {
      return res.status(400).json({
        error: `สัญญาณ GPS ยังไม่แม่นยำพอ (คลาดเคลื่อน ±${Math.round(accuracy)} ม. ต้องไม่เกิน ${CHECKIN_MAX_ACCURACY_M} ม.) กรุณาออกที่โล่ง เปิด GPS แบบความแม่นยำสูง แล้วลองใหม่`,
      });
    }

    const { data: r, error } = await supabase.rpc("check_in_appointment", {
      p_appointment_id: Number(id),
      p_user_id: req.user.id,
      p_lat: lat,
      p_lng: lng,
    });
    if (error) {
      const friendly = checkInErrorMessage(error.message);
      if (friendly) return res.status(400).json({ error: friendly });
      throw error;
    }

    const { data: appt } = await supabase
      .from("appointments")
      .select("id, transactions(buyer_id, seller_id)")
      .eq("id", id)
      .single();

    const isBuyer = appt.transactions?.buyer_id === req.user.id;
    const partnerId = isBuyer ? appt.transactions?.seller_id : appt.transactions?.buyer_id;

    const checkInData = {
      meetupId: Number(id),
      userId: req.user.id,
      role: isBuyer ? "buyer" : "seller",
      checkedInRole: isBuyer ? "buyer" : "seller",
      buyerCheckedIn: !!r.buyer_checked_in,
      sellerCheckedIn: !!r.seller_checked_in,
      buyerCheckedInAt: r.buyer_checked_in_at,
      sellerCheckedInAt: r.seller_checked_in_at,
      buyerId: appt.transactions?.buyer_id,
      sellerId: appt.transactions?.seller_id,
    };
    emitMeetupUpdate(id, checkInData);

    const bothCheckedIn = !!(r.buyer_checked_in && r.seller_checked_in);
    await postMeetupCheckInChatMessage({
      appointmentId: Number(id),
      actorId: req.user.id,
      bothCheckedIn,
    });

    if (partnerId) {
      try {
        const notifData = {
          user_id: partnerId,
          type: "meetup_checkin",
          title: "คู่ค้านัดรับเดินทางมาถึงแล้ว 📍",
          message: `${isBuyer ? "ผู้ซื้อ" : "ผู้ขาย"} เช็คอินที่จุดนัดรับแล้ว`,
          reference_type: "meetup",
          reference_id: id,
        };
        const { data: insertedNotif } = await supabase.from("notifications").insert(notifData).select("*").single();
        sendNotificationToUser(partnerId, insertedNotif || notifData);
      } catch (nErr) {
        console.warn("[checkInMeetup] notification warning:", nErr.message);
      }
    }

    res.json({
      message: "เช็คอินจุดนัดรับสำเร็จ",
      distanceM: r.distance_m,
      bothCheckedIn: !!(r.buyer_checked_in && r.seller_checked_in),
      checkInData,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// POST /api/meetups/:id/complete  — จบการนัดรับ & ยืนยันรับ/ส่งมอบสินค้า
// ----------------------------------------------------------------
async function completeMeetup(req, res, next) {
  try {
    const { id } = req.params;
    const { data: appt } = await supabase
      .from("appointments")
      .select("id, transaction_id, status_id, buyer_checked_in, seller_checked_in, buyer_checked_in_at, seller_checked_in_at, transactions(id, product_id, buyer_id, seller_id, status_id, buyer_received, seller_handed_over)")
      .eq("id", id)
      .single();

    if (!appt) return res.status(404).json({ error: "ไม่พบนัดรับ" });
    if (!isParticipant(appt.transactions, req.user.id)) {
      return res.status(403).json({ error: "คุณไม่ได้มีส่วนร่วมในนัดรับนี้" });
    }

    if (!appt.buyer_checked_in || !appt.seller_checked_in) {
      return res.status(400).json({ error: "ต้องเช็คอินที่จุดนัดรับให้ครบทั้งสองฝ่ายก่อน จึงจะยืนยันส่งมอบ/รับสินค้าได้" });
    }

    const txn = appt.transactions;
    if (!txn) return res.status(404).json({ error: "ไม่พบข้อมูลธุรกรรม" });

    if (Number(appt.status_id) === 4 || Number(appt.status_id) === 5 || Number(txn.status_id) === 4 || Number(txn.status_id) === 5) {
      return res.status(400).json({ error: "นัดหมายนี้ถูกยกเลิกหรือตัดจบไปแล้ว ไม่สามารถยืนยันได้" });
    }

    const isBuyer = String(txn.buyer_id) === String(req.user.id);
    const ownColumn = isBuyer ? "buyer_received" : "seller_handed_over";
    const otherColumn = isBuyer ? "seller_handed_over" : "buyer_received";
    const ownConfirmation = Boolean(txn[ownColumn]);

    if (ownConfirmation) {
      return res.json({
        message: isBuyer ? "คุณได้ยืนยันรับสินค้าไปแล้ว" : "คุณได้ยืนยันส่งมอบสินค้าไปแล้ว",
        transactionId: txn.id,
        readyForReview: true,
        isConfirmed: true,
        buyerReceived: isBuyer ? true : Boolean(txn.buyer_received),
        sellerHandedOver: !isBuyer ? true : Boolean(txn.seller_handed_over),
      });
    }

    const now = new Date().toISOString();

    const { error: confirmErr } = await supabase
      .from("transactions")
      .update({ [ownColumn]: true })
      .eq("id", txn.id);

    if (confirmErr) throw confirmErr;

    await supabase.from("products").update({ status_id: 3 }).eq("id", txn.product_id);

    const { data: latestTxn } = await supabase
      .from("transactions")
      .select("buyer_received, seller_handed_over")
      .eq("id", txn.id)
      .single();

    const bothConfirmed = Boolean(
      latestTxn
        ? latestTxn.buyer_received && latestTxn.seller_handed_over
        : txn[otherColumn]
    );

    if (bothConfirmed) {
      await supabase.from("transactions").update({
        status_id: 3,
        completed_at: now,
      }).eq("id", txn.id);

      await supabase.from("appointments").update({
        status_id: 3,
      }).eq("id", id);

      await postMeetupChatMessage({
        appointmentId: Number(id),
        event: "completed",
        actorId: req.user.id,
      });
    }
    // FIX: ถ้ายืนยันแค่ฝั่งเดียว ห้ามเปลี่ยนนัดเป็น COMPLETED
    // (เดิมทำให้ฝั่งตรงข้ามเห็นว่า "ยืนยันแล้ว" ทั้งที่ยังไม่ได้กด จึงรีวิวไม่ได้ได้ 400)

    const otherUserId = isBuyer ? txn.seller_id : txn.buyer_id;
    if (otherUserId) {
      const confirmNotif = {
        type: "delivery_confirmed",
        title: isBuyer ? "📦 ผู้ซื้อยืนยันรับสินค้าแล้ว" : "📦 ผู้ขายยืนยันส่งมอบสินค้าแล้ว",
        message: isBuyer
          ? "ผู้ซื้อกดยืนยันรับสินค้าเรียบร้อยแล้ว หากส่งมอบแล้วกรุณากดยืนยันส่งมอบสินค้าเพื่อจบงานของคุณ"
          : "ผู้ขายกดยืนยันส่งมอบสินค้าเรียบร้อยแล้ว หากตรวจสอบสินค้าแล้วกรุณากดยืนยันรับสินค้าเพื่อจบงานของคุณ",
        reference_type: "meetup",
        reference_id: appt.id,
      };
      await persistAndSendNotification(otherUserId, confirmNotif);
    }

    emitMeetupUpdate(appt.id, {
      meetupId: appt.id,
      status: bothConfirmed ? "completed" : "confirmed",
      statusCode: bothConfirmed ? "COMPLETED" : "CONFIRMED",
      buyerReceived: isBuyer ? true : txn.buyer_received,
      sellerHandedOver: !isBuyer ? true : txn.seller_handed_over,
      buyerId: txn.buyer_id,
      sellerId: txn.seller_id,
    });

    return res.json({
      message: isBuyer ? "ยืนยันรับสินค้าเรียบร้อยแล้ว (จบงานของคุณแล้ว)" : "ยืนยันส่งมอบสินค้าเรียบร้อยแล้ว (จบงานของคุณแล้ว)",
      transactionId: txn.id,
      readyForReview: true,
      isConfirmed: true,
      bothConfirmed,
      buyerReceived: isBuyer ? true : txn.buyer_received,
      sellerHandedOver: !isBuyer ? true : txn.seller_handed_over,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------
// POST /api/meetups/:id/cancel  — ยกเลิกนัดรับ
// ----------------------------------------------------------------
async function cancelMeetup(req, res, next) {
  try {
    const { id } = req.params;
    const reason = String(req.body?.reason || "ยกเลิกโดยผู้ใช้");
    const confirmPenalty = req.body?.confirmPenalty === true || req.body?.confirmPenalty === "true";

    const { data: appt } = await supabase
      .from("appointments")
      .select(`
        id, status_id, created_by, appointment_date, appointment_time, transaction_id,
        confirmed_at, buyer_checked_in, seller_checked_in,
        transactions(id, product_id, buyer_id, seller_id, buyer_received, seller_handed_over)
      `)
      .eq("id", id)
      .single();

    if (!appt) return res.status(404).json({ error: "ไม่พบนัดรับ" });
    if (!isParticipant(appt.transactions, req.user.id)) {
      return res.status(403).json({ error: "คุณไม่ได้มีส่วนร่วมในนัดรับนี้" });
    }
    if ([3, 4, 5].includes(appt.status_id)) {
      return res.status(400).json({ error: "นัดหมายนี้สิ้นสุดแล้ว ไม่สามารถยกเลิกได้" });
    }
    if (appt.transactions.buyer_received || appt.transactions.seller_handed_over) {
      return res.status(400).json({ error: "มีการยืนยันรับ/ส่งมอบสินค้าแล้ว ไม่สามารถยกเลิกได้" });
    }

    const now = new Date();
    const nowIso = now.toISOString();

    let lateRule = null;
    let minutesLeft = null;
    if (appt.status_id === 2) {
      const rule = await getPenaltyRule("LATE_CANCEL");
      if (rule && rule.is_active) {
        const isBuyer = String(appt.transactions.buyer_id) === String(req.user.id);
        const iCheckedIn = isBuyer ? appt.buyer_checked_in : appt.seller_checked_in;
        minutesLeft = (appointmentToDate(appt.appointment_date, appt.appointment_time).getTime() - now.getTime()) / 60000;
        const sinceConfirm = appt.confirmed_at
          ? (now.getTime() - new Date(appt.confirmed_at).getTime()) / 60000
          : Infinity;

        const threshold = rule.threshold_minutes ?? LATE_CANCEL_THRESHOLD_MINUTES;
        const grace = rule.grace_minutes ?? LATE_CANCEL_GRACE_MINUTES;

        if (!iCheckedIn && sinceConfirm > grace && minutesLeft < threshold) {
          lateRule = rule;
        }
      }
    }

    if (lateRule && !confirmPenalty) {
      const threshold = lateRule.threshold_minutes ?? LATE_CANCEL_THRESHOLD_MINUTES;
      return res.status(409).json({
        error: `การยกเลิกนัดที่ยืนยันแล้วก่อนเวลานัดน้อยกว่า ${threshold} นาที จะถูกตัด ${lateRule.points_deducted} คะแนนความน่าเชื่อถือ`,
        requiresConfirm: true,
        pointsDeducted: lateRule.points_deducted,
        thresholdMinutes: threshold,
        minutesLeft: Math.max(0, Math.round(minutesLeft)),
      });
    }

    const { data: claimed } = await supabase
      .from("appointments")
      .update({
        status_id: 4,
        cancelled_at: nowIso,
        cancelled_by: lateRule ? req.user.id : null,
        cancellation_reason: reason,
      })
      .eq("id", id)
      .in("status_id", [1, 2])
      .select("id");
    if (!claimed?.length) {
      return res.status(400).json({ error: "นัดหมายนี้สิ้นสุดแล้ว ไม่สามารถยกเลิกได้" });
    }

    await cancelTransactionAndRelease(appt.transaction_id, appt.transactions?.product_id, nowIso);

    let penaltyResult = { penalized: false, pointsDeducted: 0 };
    if (lateRule) {
      const threshold = lateRule.threshold_minutes ?? LATE_CANCEL_THRESHOLD_MINUTES;
      penaltyResult = await recordPenalty(
        req.user.id,
        "LATE_CANCEL",
        `ยกเลิกนัด #${id} ก่อนเวลานัดน้อยกว่า ${threshold} นาที: ${reason}`,
        Number(id)
      );
      await persistAndSendNotification(req.user.id, {
        type: penaltyResult.penalized ? "penalty" : "meetup_cancelled",
        title: penaltyResult.penalized ? "⚠️ คุณถูกตัดคะแนนจากการยกเลิกนัดกระชั้นชิด" : "ยกเลิกนัดรับแล้ว",
        message: penaltyResult.penalized
          ? `คุณยกเลิกนัดที่ยืนยันแล้วก่อนเวลานัดน้อยกว่า ${threshold} นาที ระบบหัก ${penaltyResult.pointsDeducted} คะแนนตามกฎคะแนน`
          : "ระบบไม่สามารถยืนยันการบันทึกคะแนนได้ กรุณาตรวจสอบประวัติคะแนนหรือติดต่อผู้ดูแลระบบ",
        reference_type: "meetup",
        reference_id: Number(id),
      });
    }

    const partnerId = String(appt.transactions.buyer_id) === String(req.user.id)
      ? appt.transactions.seller_id
      : appt.transactions.buyer_id;
    if (partnerId) {
      let prodTitle = "สินค้า";
      if (appt.transactions?.product_id) {
        const { data: p } = await supabase.from("products").select("title").eq("id", appt.transactions.product_id).maybeSingle();
        if (p?.title) prodTitle = p.title;
      }
      const cancellerName = req.user.username || req.user.full_name || "คู่ค้า";
      await persistAndSendNotification(partnerId, {
        type: "meetup_cancelled",
        title: `❌ คู่ค้ายกเลิกนัดรับ (${prodTitle})`,
        message: `${cancellerName} ได้ยกเลิกนัดรับสินค้า "${prodTitle}" (เหตุผล: ${reason || "ไม่ระบุเหตุผล"})`,
        reference_type: "meetup",
        reference_id: Number(id),
      });
    }

    emitMeetupUpdate(id, {
      meetupId: Number(id),
      status: "cancelled",
      statusCode: "CANCELLED",
      buyerId: appt.transactions.buyer_id,
      sellerId: appt.transactions.seller_id,
      productId: appt.transactions.product_id,
      reason,
      cancelledBy: req.user.id,
    });

    const wasPending = appt.status_id === 1;
    const iAmCreator = appt.created_by && String(appt.created_by) === String(req.user.id);
    await postMeetupChatMessage({
      appointmentId: Number(id),
      event: wasPending && !iAmCreator ? "rejected" : "cancelled",
      actorId: req.user.id,
    });

    res.json({
      message: "ยกเลิกนัดรับสำเร็จ",
      penalized: penaltyResult.penalized,
      pointsDeducted: penaltyResult.pointsDeducted,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getMeetupPoints,
  getMyMeetups,
  getMeetupById,
  createMeetup,
  acceptMeetup,
  checkInMeetup,
  completeMeetup,
  cancelMeetup,
  checkAndProcessNoShows,
  closeUnconfirmedDeliveries,
  processWeeklySundayRecovery,
  recoverScoreOnDeal,
};