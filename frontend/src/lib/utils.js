// เครื่องมือกลางที่ใช้ร่วมกันหลายหน้า (validation, styling helper)

export function cx(...classNames) {
  return classNames.filter(Boolean).join(" ");
}

export const UNIVERSITY_EMAIL_REGEX = /^[^\s@]+@(rmuti\.ac\.th|[a-z0-9.-]+\.rmuti\.ac\.th|gmail\.com)$/i;

// รหัสผ่านผู้ใช้: อย่างน้อย 8 ตัวอักษร ไม่มีช่องว่าง และมีตัวอักษรพิมพ์เล็กกับพิมพ์ใหญ่ (ไม่ต้องมีตัวเลขหรืออักขระพิเศษ)
export const USER_PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])\S{8,}$/;

export function isValidUserPassword(pw) {
  return typeof pw === "string" && USER_PASSWORD_REGEX.test(pw);
}

export function scorePassword(pw) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return Math.min(score, 4);
}

export const STRENGTH_LABEL = ["อ่อนมาก", "อ่อน", "พอใช้", "ดี", "แข็งแรงมาก"];
export const STRENGTH_COLOR = ["#C0392B", "#E8631C", "#C24E12", "#8A5230", "#1A1A1A"];
