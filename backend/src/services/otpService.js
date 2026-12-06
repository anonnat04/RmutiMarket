const crypto = require("crypto");
const { sendEmail } = require("./mailService");
const {
  OTP_TTL_MS,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_REQUESTS_PER_HOUR,
  OTP_RESEND_COOLDOWN_SEC,
  RESET_TOKEN_TTL_MS,
} = require("../config/constants");

/**
 * Generate a cryptographically secure 6-digit numeric OTP code
 */
function generateOtp() {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/**
 * Hash OTP using SHA-256 for secure storage
 */
function hashOtp(code) {
  return crypto.createHash("sha256").update(code).digest("hex");
}

/**
 * Generate a 32-byte secure hex token for password reset
 */
function generateResetToken() {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Hash Reset Token using SHA-256
 */
function hashResetToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// ข้อความและหัวข้ออีเมลแยกตามวัตถุประสงค์ (ปรับแต่งข้อความภาษาไทยได้จากจุดนี้จุดเดียว)
const PURPOSE_COPY = {
  register_verify: {
    subject: "🔐 รหัส OTP ยืนยันอีเมลเพื่อสมัครสมาชิก - RmutiMarket",
    badge: "ยืนยันการสมัครสมาชิก",
    headline: "ยืนยันอีเมลมหาวิทยาลัยของคุณ",
    description:
      "ขอบคุณที่สมัครใช้งาน RmutiMarket กรุณานำรหัส OTP 6 หลักด้านล่างไปกรอกในหน้าสมัครสมาชิกเพื่อยืนยันตัวตน",
  },
  login_verify: {
    subject: "🔐 รหัส OTP สำหรับยืนยันการเข้าสู่ระบบ - RmutiMarket",
    badge: "ยืนยันการเข้าสู่ระบบ",
    headline: "ยืนยันตัวตนเพื่อเข้าสู่ระบบ",
    description:
      "กรุณานำรหัส OTP 6 หลักด้านล่างไปกรอกเพื่อยืนยันการเข้าสู่ระบบบัญชี RmutiMarket ของคุณ",
  },
  login_2fa: {
    subject: "🔐 รหัส OTP สำหรับเข้าสู่ระบบ - RmutiMarket",
    badge: "ยืนยันความปลอดภัย",
    headline: "ยืนยันการเข้าสู่ระบบ",
    description:
      "กรุณานำรหัส OTP 6 หลักด้านล่างไปกรอกเพื่อยืนยันการเข้าสู่ระบบบัญชี RmutiMarket ของคุณ",
  },
  email_change: {
    subject: "🔐 รหัส OTP ยืนยันการเปลี่ยนอีเมล - RmutiMarket",
    badge: "เปลี่ยนอีเมล",
    headline: "ยืนยันอีเมลใหม่ของคุณ",
    description:
      "กรุณานำรหัส OTP 6 หลักด้านล่างไปกรอกเพื่อยืนยันการเปลี่ยนอีเมลบัญชี RmutiMarket ของคุณ",
  },
  password_reset: {
    subject: "🔐 รหัส OTP สำหรับตั้งรหัสผ่านใหม่ - RmutiMarket",
    badge: "รีเซ็ตรหัสผ่าน",
    headline: "คำขอตั้งรหัสผ่านใหม่",
    description:
      "เราได้รับคำขอตั้งรหัสผ่านใหม่สำหรับบัญชี RmutiMarket ของคุณ กรุณานำรหัส OTP 6 หลักด้านล่างไปกรอกเพื่อดำเนินการต่อ",
  },
};

const DEFAULT_PURPOSE_COPY = {
  subject: "🔐 รหัสยืนยัน OTP ของคุณ - RmutiMarket",
  badge: "ยืนยันตัวตน",
  headline: "รหัสยืนยันตัวตน (OTP)",
  description: "กรุณานำรหัส OTP 6 หลักด้านล่างไปกรอกเพื่อดำเนินการต่อในระบบ RmutiMarket",
};

function getPurposeCopy(purpose) {
  return PURPOSE_COPY[purpose] || DEFAULT_PURPOSE_COPY;
}

function otpEmailHtml(code, purpose) {
  const copy = getPurposeCopy(purpose);
  const ttlMinutes = Math.max(1, Math.round(OTP_TTL_MS / 60000));

  return `
    <!DOCTYPE html>
    <html lang="th">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${copy.subject}</title>
    </head>
    <body style="margin:0; padding:24px 12px; background-color:#FFF7F2; font-family:'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color:#1A1A1A;">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px; margin:0 auto; background-color:#FFFFFF; border-radius:20px; overflow:hidden; border:1px solid #F3E4DA; box-shadow:0 6px 20px rgba(249,87,33,0.08);">
        <tr>
          <td style="background:linear-gradient(135deg, #f95721 0%, #E8631C 100%); padding:28px 24px; text-align:center;">
            <div style="display:inline-block; background-color:rgba(255,255,255,0.18); color:#FFFFFF; font-size:12px; font-weight:700; padding:4px 12px; border-radius:999px; margin-bottom:10px;">
              ${copy.badge}
            </div>
            <h1 style="margin:0; font-size:24px; font-weight:800; color:#FFFFFF; letter-spacing:0.3px;">
              RmutiMarket
            </h1>
            <p style="margin:4px 0 0; font-size:12px; color:#FFE8DC;">
              ตลาดซื้อขายสินค้าภายในมหาวิทยาลัยเทคโนโลยีราชมงคลอีสาน
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding:32px 28px; text-align:center;">
            <h2 style="margin:0 0 10px; font-size:20px; font-weight:700; color:#1A1A1A;">
              ${copy.headline}
            </h2>
            <p style="margin:0 0 24px; font-size:14px; line-height:1.65; color:#555555;">
              ${copy.description}
            </p>

            <div style="background-color:#FFF4EE; border:2px dashed #f95721; border-radius:16px; padding:18px 24px; margin:0 auto 24px; display:inline-block;">
              <div style="font-size:11px; font-weight:700; color:#C24E12; text-transform:uppercase; letter-spacing:1px; margin-bottom:6px;">
                รหัส OTP 6 หลักของคุณ
              </div>
              <div style="font-size:38px; font-weight:800; color:#f95721; letter-spacing:10px; line-height:1.1; font-family:'Courier New', Courier, monospace;">
                ${code}
              </div>
            </div>

            <div style="background-color:#FAFAFA; border:1px solid #EEEEEE; border-radius:12px; padding:16px 18px; text-align:left; font-size:13px; line-height:1.7; color:#4D4D4D;">
              <div style="font-weight:700; color:#1A1A1A; margin-bottom:6px;">
                คำแนะนำและความปลอดภัย
              </div>
              <div>• รหัสนี้ใช้ได้ครั้งเดียว และจะหมดอายุภายใน <strong>${ttlMinutes} นาที</strong></div>
              <div>• สามารถกรอกรหัสผิดได้สูงสุด <strong>${OTP_MAX_ATTEMPTS} ครั้ง</strong> ก่อนระบบระงับรหัสนี้ชั่วคราว</div>
              <div>• <strong>ห้ามแจ้งรหัส OTP ให้ผู้อื่นทราบ</strong> (ทีมงาน RmutiMarket จะไม่ขอรหัสนี้จากคุณ)</div>
              <div>• หากคุณไม่ได้เป็นผู้ทำรายการนี้ กรุณาเพิกเฉยต่ออีเมลฉบับนี้</div>
            </div>
          </td>
        </tr>
        <tr>
          <td style="background-color:#FAF7F5; padding:16px 24px; text-align:center; border-top:1px solid #F0EAE6;">
            <p style="margin:0; font-size:12px; color:#8A8A8A;">
              อีเมลฉบับนี้ส่งโดยระบบอัตโนมัติ กรุณาอย่าตอบกลับ
            </p>
            <p style="margin:4px 0 0; font-size:11px; color:#A6A6A6;">
              © ${new Date().getFullYear()} RmutiMarket — RMUTI Market
            </p>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;
}

/**
 * Dispatch OTP email to user
 */
async function sendOtpEmail(toEmail, code, purpose = "register_verify") {
  const copy = getPurposeCopy(purpose);
  const ttlMinutes = Math.max(1, Math.round(OTP_TTL_MS / 60000));
  return await sendEmail({
    to: toEmail,
    subject: copy.subject,
    text: `${copy.headline}\n${copy.description}\n\nรหัส OTP ของคุณคือ: ${code}\nรหัสนี้หมดอายุภายใน ${ttlMinutes} นาที และห้ามเปิดเผยให้ผู้อื่นทราบ`,
    html: otpEmailHtml(code, purpose),
  });
}

module.exports = {
  OTP_TTL_MS,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_REQUESTS_PER_HOUR,
  OTP_RESEND_COOLDOWN_SEC,
  RESET_TOKEN_TTL_MS,
  generateOtp,
  hashOtp,
  generateResetToken,
  hashResetToken,
  sendOtpEmail,
};
