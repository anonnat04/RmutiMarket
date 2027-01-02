const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const { RATE_LIMITS, JWT_SECRET, ADMIN_JWT_SECRET } = require("../config/constants");

function resolveRateLimitKey(req) {
  const auth = req.headers?.authorization || "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7);
    try {
      const payload = jwt.verify(token, JWT_SECRET, { issuer: "campus-market-user" });
      if (payload?.sub) return `user:${payload.sub}`;
    } catch (_) {
      try {
        const adminPayload = jwt.verify(token, ADMIN_JWT_SECRET, { issuer: "campus-market-admin" });
        if (adminPayload?.sub) return `admin:${adminPayload.sub}`;
      } catch (_) {
        // Fallback to IP if token is invalid or expired
      }
    }
  }
  return `ip:${req.ip || "unknown"}`;
}

function isPassiveOrPublicRead(req) {
  if (req.method !== "GET") return false;
  return (
    req.path === "/api/health" ||
    req.path === "/api/admin/badges" ||
    req.path === "/api/admin/notifications" ||
    req.path === "/api/meetups" ||
    /^\/api\/meetups\/\d+$/.test(req.path) ||
    req.path === "/api/auth/faculties-and-majors" ||
    req.path === "/api/auth/me" ||
    req.path === "/api/listings" ||
    req.path.startsWith("/api/listings/") ||
    req.path === "/api/want-to-buy" ||
    req.path.startsWith("/api/want-to-buy/") ||
    req.path === "/api/chat/conversations" ||
    req.path === "/api/notifications" ||
    req.path === "/api/profile/interests"
  );
}

function resolveAuthActionKey(req) {
  const rawAcct =
    req.body?.email ||
    req.body?.identifier ||
    req.body?.studentId ||
    req.body?.username ||
    "";
  const acct = String(rawAcct).trim().toLowerCase();
  const ip = req.ip || "unknown";
  return acct ? `ip:${ip}:acct:${acct}` : `ip:${ip}`;
}

function buildRateLimitHandler(label, customMessage) {
  return (req, res, _next, options) => {
    const resetTime = req.rateLimit?.resetTime;
    const rawRetrySec = resetTime
      ? Math.ceil((resetTime.getTime() - Date.now()) / 1000)
      : Math.ceil((options.windowMs || 60000) / 1000);
    const retryAfterSec = Math.max(1, Math.min(rawRetrySec, 60));
    res.setHeader("Retry-After", String(retryAfterSec));
    console.warn(
      `⚠️ [${label}] ${new Date().toISOString()} [${req.method}] ${req.originalUrl} key=${resolveRateLimitKey(req)} retryAfter=${retryAfterSec}s`
    );
    res.status(429).json({
      error: customMessage || "คำขอมากเกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง",
      retryAfter: retryAfterSec,
    });
  };
}

// Separate generous limiter for public catalog & passive read endpoints so
// high page-load/navigation traffic never blocks mutations or locks out the UI.
const readLimiter = rateLimit({
  windowMs: RATE_LIMITS.GLOBAL_WINDOW_MS,
  max: RATE_LIMITS.READ_MAX || 3000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: resolveRateLimitKey,
  handler: buildRateLimitHandler("READ_LIMIT_429"),
  skip: (req) => !isPassiveOrPublicRead(req) || req.path === "/api/health" || req.path === "/api/meetups",
});

// Global per-user/IP rate limit for mutations and remaining endpoints
const globalLimiter = rateLimit({
  windowMs: RATE_LIMITS.GLOBAL_WINDOW_MS,
  max: RATE_LIMITS.GLOBAL_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: resolveRateLimitKey,
  handler: buildRateLimitHandler("RATE_LIMIT_429"),
  // หน้านัดรับ polling สถานะเพื่อรับการเช็คอินของอีกฝ่าย และ public/passive GET
  // แยกไปใช้ readLimiter เพื่อไม่ให้กินโควตารวมจนหน้าเว็บแสดงข้อมูลไม่ได้
  skip: (req) =>
    isPassiveOrPublicRead(req) ||
    (req.method === "POST" && /^\/api\/meetups\/[^/]+\/checkin$/.test(req.path)),
});

// เช็คอินจำกัดแยกต่างหากหลังยืนยันตัวตนแล้ว เพื่อป้องกันกดย้ำ แต่ไม่ปิดกั้น
// ผู้ใช้เพราะ traffic ปกติของหน้าแผนที่/GPS
const checkInLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user.id),
  handler: buildRateLimitHandler("CHECKIN_LIMIT_429", "กดเช็คอินบ่อยเกินไป กรุณารอ 1 นาทีแล้วลองใหม่"),
});

// User Login rate limit (แยกโควตาตาม IP + บัญชี เพื่อให้ผู้ใช้หลายสิบคนใน Wi-Fi เดียวกันล็อกอินพร้อมกันได้)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: RATE_LIMITS.USER_LOGIN_MAX,
  keyGenerator: resolveAuthActionKey,
  handler: buildRateLimitHandler("LOGIN_LIMIT_429", "พยายามเข้าสู่ระบบมากเกินไป กรุณารอสักครู่แล้วลองใหม่"),
  standardHeaders: true,
  legacyHeaders: false,
});

// Admin Login rate limit
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: RATE_LIMITS.ADMIN_LOGIN_MAX,
  keyGenerator: resolveAuthActionKey,
  handler: buildRateLimitHandler("ADMIN_LOGIN_LIMIT_429", "พยายามเข้าสู่ระบบผู้ดูแลมากเกินไป กรุณารอ 15 นาที"),
  standardHeaders: true,
  legacyHeaders: false,
});

// OTP Verification rate limit (แยกโควตาตาม IP + อีเมล รองรับการสมัครพร้อมกันใน Wi-Fi เดียวกัน)
const otpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: RATE_LIMITS.OTP_VERIFY_MAX,
  keyGenerator: resolveAuthActionKey,
  handler: buildRateLimitHandler("OTP_VERIFY_LIMIT_429", "ทำรายการยืนยัน OTP มากเกินไป กรุณาลองใหม่ภายหลัง"),
  standardHeaders: true,
  legacyHeaders: false,
});

// Forgot Password rate limit
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: RATE_LIMITS.FORGOT_PASSWORD_MAX,
  keyGenerator: resolveAuthActionKey,
  message: { message: "หากอีเมลนี้ลงทะเบียนไว้ เราได้ส่งรหัส OTP ไปให้แล้ว" },
  standardHeaders: true,
  legacyHeaders: false,
});

module.exports = {
  globalLimiter,
  readLimiter,
  checkInLimiter,
  loginLimiter,
  adminLoginLimiter,
  otpVerifyLimiter,
  forgotPasswordLimiter,
};
