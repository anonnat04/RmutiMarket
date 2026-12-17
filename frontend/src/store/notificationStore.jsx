import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api } from '@/lib/api';
import { getSocket, authenticateSocketNow } from '@/services/socket';
import { useAuthStore } from '@/store/authStore';

// แปลง type/reference ของแจ้งเตือนจาก backend ให้เป็นลิงก์ที่กดแล้วพาไปหน้าที่เกี่ยวข้องแบบตรงจุด
export function buildNotificationLink(n) {
  if (!n) return '/meetups';
  const type = String(n.type || '').toLowerCase();
  const refType = String(n.reference_type || n.ref_type || '').toLowerCase();
  const refId = n.reference_id || n.referenceId || n.ref_id;
  const title = String(n.title || '').toLowerCase();
  const message = String(n.message || '').toLowerCase();
  const meetupTarget = (tab) => `/meetups?tab=${tab}${refId ? `&highlight=${encodeURIComponent(refId)}` : ''}`;

  // 1. แชท (พาไปหน้าแชท พร้อมเปิดห้องแชทนั้นถ้ามี id)
  if (type.includes('chat') || type.includes('message') || refType === 'conversation') {
    return refId ? `/chat?conversationId=${refId}` : '/chat';
  }

  // คะแนนความน่าเชื่อถือ (รวมแจ้งเตือน penalty ที่อ้างอิง meetup)
  if (
    type.includes('penalty') || type.includes('score') || type.includes('trust') ||
    title.includes('คะแนนความน่าเชื่อถือ') || title.includes('ถูกตัดคะแนน') ||
    title.includes('คะแนนของคุณเพิ่ม') || message.includes('คะแนนความน่าเชื่อถือ')
  ) {
    return '/my-score';
  }

  // รายงาน/แจ้งปัญหา: ผู้ดูแลไปหน้าจัดการโดยเปิดแท็บที่ตรงประเภท
  const isAdmin = useAuthStore.getState().user?.role === 'admin';
  const isSupportNotice =
    type.includes('support') || type.includes('ticket') ||
    refType.includes('support') || refType.includes('ticket') ||
    title.includes('แจ้งปัญหา') || message.includes('แจ้งปัญหา');
  if (isSupportNotice) {
    return isAdmin ? '/admin/disputes?tab=support' : '/my-reports';
  }
  if (type.includes('report') || refType.includes('report') || title.includes('รายงาน') || message.includes('รายงาน')) {
    return isAdmin ? '/admin/disputes?tab=reports' : '/my-reports';
  }

  // 2. รีวิว (พาไปหน้ารวมรีวิว)
  if (type.includes('review') || refType === 'review') {
    return '/reviews';
  }

  // 3. การคืนสินค้า
  if (type.includes('return') || refType === 'return') {
    return '/returns';
  }

  // 4. สินค้า
  if ((type.includes('product') || refType === 'product') && refId) {
    return `/products/${refId}`;
  }

  // 5. นัดรับสินค้า / ซื้อขาย (ส่งไปแท็บที่ถูกต้องตามประเภทแจ้งเตือน + เลื่อนไปที่การ์ดนั้น)
  if (
    type.includes('meetup') ||
    type.includes('appointment') ||
    type.includes('deal') ||
    type.includes('transaction') ||
    type.includes('order') ||
    refType === 'meetup' ||
    refType === 'appointment' ||
    refType === 'transaction'
  ) {
    // ตรวจสถานะปลายทางก่อนคำกว้าง ๆ เช่น “คำขอ” หรือ “นัดหมาย”
    if (type.includes('no_show') || type.includes('noshow') || type.includes('missed') || title.includes('ไม่มาตามนัด') || title.includes('no-show') || message.includes('ไม่มาตามนัด')) {
      return meetupTarget('no_show');
    }
    if (type.includes('completed') || title.includes('เสร็จสมบูรณ์') || title.includes('เสร็จสิ้น') || title.includes('ส่งมอบสำเร็จ') || title.includes('รับสินค้าเรียบร้อย')) {
      return meetupTarget('completed');
    }
    if (type.includes('cancel') || type.includes('reject') || title.includes('ยกเลิก') || title.includes('ปฏิเสธ') || title.includes('หมดอายุ') || title.includes('ตัดจบ')) {
      return meetupTarget('cancelled');
    }
    if (type === 'delivery_confirmed' || type.includes('checkin') || type.includes('check_in') || title.includes('เดินทางมาถึง') || title.includes('ยืนยันส่งมอบ') || title.includes('ยืนยันรับสินค้า')) {
      return meetupTarget('all');
    }
    if (type.includes('confirmed') || title.includes('ยืนยันการนัดรับ')) {
      return meetupTarget('confirmed');
    }
    if (type.includes('scheduled') || title.includes('นัดหมายรับสินค้าใหม่') || title.includes('ขอนัดรับ') || title.includes('คำขอนัดรับ')) {
      return meetupTarget('pending');
    }
    // แจ้งเตือนที่อ้างถึงนัดรับแต่ไม่มีสถานะชัดเจน แสดงในทั้งหมดเพื่อไม่พาไปผิดแท็บ
    return meetupTarget('all');
  }

  if (n.link && n.link !== '#' && n.link !== '') return n.link;
  return '/meetups';
}

function dedupeNotifications(list) {
  const seenIds = new Set();
  return (list || []).filter((n) => {
    if (!n) return false;
    if (n.id != null) {
      if (seenIds.has(String(n.id))) return false;
      seenIds.add(String(n.id));
    }
    return true;
  });
}

// แปลงแถวดิบจากตาราง notifications (backend) ให้เป็นรูปแบบที่ UI ใช้
function mapBackendNotification(n) {
  return {
    id: n.id,
    userId: n.user_id != null ? String(n.user_id) : undefined,
    title: n.title,
    message: n.message,
    type: n.type,
    reference_type: n.reference_type,
    reference_id: n.reference_id,
    link: buildNotificationLink(n),
    read: !!n.is_read,
    createdAt: n.created_at,
  };
}

let notifInflight = false;
let notifLastFetchedAt = 0;
let notifRateLimitedUntil = 0;
let notifBackoffMs = 15000;
const NOTIF_MIN_PASSIVE_GAP_MS = 25000;

export const useNotificationStore = create()(
  persist(
    (set, get) => ({
      notifications: [],
      loaded: false,

      // ดึงแจ้งเตือนจริงจาก backend (ตาราง notifications)
      fetchNotifications: async (force = false) => {
        const token = useAuthStore.getState().token;
        if (!token) return;
        const now = Date.now();
        if (now < notifRateLimitedUntil) return;
        if (!force && now - notifLastFetchedAt < NOTIF_MIN_PASSIVE_GAP_MS) return;
        if (notifInflight) return;

        notifInflight = true;
        try {
          const res = await api.getNotifications();
          if (res?.notifications) {
            const backendList = res.notifications.map(mapBackendNotification);
            set(() => ({
              notifications: dedupeNotifications(backendList),
              loaded: true,
            }));
          }
          notifLastFetchedAt = Date.now();
          notifBackoffMs = 15000;
          notifRateLimitedUntil = 0;
        } catch (err) {
          if (err?.status === 429) {
            const retryMs = (err?.retryAfter || 15) * 1000;
            notifRateLimitedUntil = Date.now() + Math.max(retryMs, notifBackoffMs);
            notifBackoffMs = Math.min(notifBackoffMs * 2, 120000);
          }
          console.warn('Could not fetch notifications:', err?.message || err);
        } finally {
          notifInflight = false;
        }
      },

      // เพิ่มแจ้งเตือนทันทีตอนได้รับ event แบบ real-time จาก socket ("new_notification")
      pushRealtimeNotification: (rawNotif) => {
        const mapped = mapBackendNotification(rawNotif);
        set((state) => {
          if (
            mapped.id != null &&
            state.notifications.some((n) => String(n.id) === String(mapped.id))
          ) {
            return state; // กันซ้ำด้วย id เท่านั้น
          }
          return { notifications: [mapped, ...state.notifications] };
        });
      },

      // การแจ้งเตือนทั้งหมดต้องมาจากฐานข้อมูล: action ฝั่งหน้าเว็บจะรีเฟรช
      // รายการจริง แทนการสร้าง notification ปลอมในเครื่อง
      addNotification: () => get().fetchNotifications(),

      markAsRead: (id) => {
        set((state) => ({
          notifications: state.notifications.map((n) =>
            n.id === id ? { ...n, read: true } : n
          ),
        }));
        // sync ไป backend ด้วย (เฉพาะ id ที่เป็นของจริงจาก DB ไม่ใช่ id ปลอมแบบ "notif-...")
        if (typeof id === 'number' || /^\d+$/.test(String(id))) {
          api.markNotificationRead(id).catch((err) =>
            console.warn('markNotificationRead sync error:', err)
          );
        }
      },

      markAllAsRead: () => {
        set((state) => ({
          notifications: state.notifications.map((n) => ({ ...n, read: true })),
        }));
        api.markAllNotificationsRead().catch((err) =>
          console.warn('markAllNotificationsRead sync error:', err)
        );
      },

      // หมายเหตุ: backend ยังไม่มี endpoint ลบแจ้งเตือนทั้งหมด ตอนนี้ทำได้แค่ซ่อนออกจากหน้าจอ
      // (mark ว่าอ่านแล้วทั้งหมด + เคลียร์ local state) ถ้าต้องการลบถาวรใน DB ด้วย ต้องเพิ่ม endpoint ฝั่ง backend
      clearNotifications: () => {
        api.markAllNotificationsRead().catch(() => {});
        set({ notifications: [] });
      },

      getNotificationsForUser: () => get().notifications,

      getUnreadCount: () => get().notifications.filter((n) => !n.read).length,
    }),
    { name: 'cm-notifications', version: 1, migrate: () => ({}), partialize: () => ({}) }
  )
);

// ── ฟัง event แจ้งเตือนแบบ real-time จาก backend (ผูกไว้ตั้งแต่โหลดแอป) ──
// เมื่อ chatSocket.js ฝั่ง backend insert แจ้งเตือนใหม่แล้วเจ้าตัว user นั้นออนไลน์อยู่
// จะ emit "new_notification" มาที่ socket ของ user คนนั้นโดยตรง ให้เด้งขึ้นทันทีไม่ต้องรอ refresh
const socket = getSocket();
socket.on('new_notification', (rawNotif) => {
  useNotificationStore.getState().pushRealtimeNotification(rawNotif);
  const t = String(rawNotif?.type || '').toLowerCase();
  if (t.includes('score') || t.includes('trust') || t.includes('penalty') || t.includes('review')) {
    useAuthStore.getState().verifyToken();
  }
});

socket.on('connect', () => {
  authenticateSocketNow();
  useNotificationStore.getState().fetchNotifications();
});

// ยืนยันตัวตน socket และโหลดแจ้งเตือนทันทีเมื่อ token โหลดเสร็จหรือมีการเปลี่ยนบัญชี
if (useAuthStore.persist?.hasHydrated?.()) {
  authenticateSocketNow();
  useNotificationStore.getState().fetchNotifications();
} else {
  useAuthStore.persist?.onFinishHydration?.(() => {
    authenticateSocketNow();
    useNotificationStore.getState().fetchNotifications();
  });
}

let prevAuthToken = useAuthStore.getState().token;
useAuthStore.subscribe((state) => {
  if (state.token !== prevAuthToken) {
    prevAuthToken = state.token;
    if (state.token) {
      authenticateSocketNow();
      useNotificationStore.getState().fetchNotifications();
    }
  }
});
