const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const { RATE_LIMITS, JWT_SECRET } = require("../config/constants");

function resolveRateLimitKey(req) {
  const auth = req.headers?.authorization || "";
  if (auth.startsWith("Bearer ")) {
    try {
      const payload = jwt.verify(auth.slice(7), JWT_SECRET);
      if (payload?.sub) return `user:${payload.sub}`;
    } catch (_) {
      // Fallback to IP if token is invalid/expired/admin
    }
  }
  return `ip:${req.ip || "unknown"}`;
}

// Global per-user/IP rate limit
const globalLimiter = rateLimit({
  windowMs: RATE_LIMITS.GLOBAL_WINDOW_MS,
  max: RATE_LIMITS.GLOBAL_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: resolveRateLimitKey,
  handler: (req, res, _next, options) => {
    const retryAfterSec = Math.ceil((options.windowMs || 60000) / 1000);
    res.setHeader("Retry-After", String(Math.min(retryAfterSec, 60)));
    console.warn(
      `⚠️ [RATE_LIMIT_429] ${new Date().toISOString()} [${req.method}] ${req.originalUrl} key=${resolveRateLimitKey(req)}`
    );
    res.status(429).json({
      error: "คำขอมากเกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง",
      retryAfter: Math.min(retryAfterSec, 60),
    });
  },
  // หน้านัดรับ polling สถานะเพื่อรับการเช็คอินของอีกฝ่าย จึงต้องไม่กิน
  // quota รวมของทั้ง IP (มือถือหลายเครื่องใน Wi-Fi เดียวกันจะชนกันได้ง่าย)
  skip: (req) =>
    (req.method === "GET" && req.path === "/api/meetups") ||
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
  message: { error: "กดเช็คอินบ่อยเกินไป กรุณารอ 1 นาทีแล้วลองใหม่" },
});

// User Login rate limit
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: RATE_LIMITS.USER_LOGIN_MAX,
  message: { error: "พยายามเข้าสู่ระบบมากเกินไป กรุณารอสักครู่แล้วลองใหม่" },
  standardHeaders: true,
  legacyHeaders: false,
});

// Admin Login rate limit
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: RATE_LIMITS.ADMIN_LOGIN_MAX,
  message: { error: "พยายามเข้าสู่ระบบผู้ดูแลมากเกินไป กรุณารอ 15 นาที" },
  standardHeaders: true,
  legacyHeaders: false,
});

// OTP Verification rate limit
const otpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: RATE_LIMITS.OTP_VERIFY_MAX,
  message: { error: "ทำรายการยืนยัน OTP มากเกินไป กรุณาลองใหม่ภายหลัง" },
});

// Forgot Password rate limit
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: RATE_LIMITS.FORGOT_PASSWORD_MAX,
  message: { message: "หากอีเมลนี้ลงทะเบียนไว้ เราได้ส่งรหัส OTP ไปให้แล้ว" },
});

module.exports = {
  globalLimiter,
  checkInLimiter,
  loginLimiter,
  adminLoginLimiter,
  otpVerifyLimiter,
  forgotPasswordLimiter,
};
