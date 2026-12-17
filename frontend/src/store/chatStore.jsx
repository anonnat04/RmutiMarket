import { create } from 'zustand';
import { api } from '@/lib/api';
import { getSocket } from '@/services/socket';
import { useAuthStore } from '@/store/authStore';

// กัน fetch ซ้อนกัน, รวมการเรียกถี่ๆ และป้องกัน 429 ด้วย Exponential Backoff
let inflight = false;
let debounceTimer = null;
let lastFetchedAt = 0;
let rateLimitedUntil = 0;
let backoffMs = 15000;
const MIN_PASSIVE_GAP_MS = 30000;

export const useChatStore = create((set, get) => ({
  unreadCount: 0,
  loading: false,
  rateLimitMessage: '',

  fetchUnreadCount: async ({ force = false } = {}) => {
    const token = useAuthStore.getState().token;
    if (!token) {
      set({ unreadCount: 0, rateLimitMessage: '' });
      return;
    }
    const now = Date.now();
    if (now < rateLimitedUntil) return;
    if (!force && now - lastFetchedAt < MIN_PASSIVE_GAP_MS) return;
    if (inflight) return;

    inflight = true;
    try {
      set({ loading: true });
      const res = await api.getConversations();
      if (res?.conversations && Array.isArray(res.conversations)) {
        // รวม unreadCount จากทุกบทสนทนา
        const total = res.conversations.reduce((acc, c) => {
          return acc + (Number(c.unreadCount) || (c.unread ? 1 : 0));
        }, 0);
        set({ unreadCount: total, rateLimitMessage: '' });
      }
      lastFetchedAt = Date.now();
      backoffMs = 15000;
      rateLimitedUntil = 0;
    } catch (err) {
      if (err?.status === 429) {
        const retryMs = err?.retryAfter ? err.retryAfter * 1000 : backoffMs;
        rateLimitedUntil = Date.now() + Math.max(retryMs, backoffMs);
        backoffMs = Math.min(backoffMs * 2, 120000);
        set({ rateLimitMessage: err?.message || 'คำขอมากเกินไปชั่วคราว กรุณารอสักครู่' });
      }
      console.warn('[useChatStore] fetchUnreadCount error:', err?.message);
    } finally {
      inflight = false;
      set({ loading: false });
    }
  },

  // เรียกแบบ debounce ใช้กับ event จาก socket ที่อาจมาถี่
  scheduleFetch: (delay = 350, force = false) => {
    if (Date.now() < rateLimitedUntil) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => get().fetchUnreadCount({ force }), delay);
  },

  incrementUnread: () => {
    set((state) => ({ unreadCount: state.unreadCount + 1 }));
  },

  decrementUnread: (count = 1) => {
    set((state) => ({ unreadCount: Math.max(0, state.unreadCount - count) }));
  },

  setUnreadCount: (count) => {
    set({ unreadCount: Math.max(0, count) });
  },
}));

// ─── Realtime socket listeners ───────────────────────────────────
const socket = getSocket();

// หมายเหตุ: server ส่ง new_message เฉพาะเข้าห้อง conv_ ที่ผู้ใช้ join อยู่ (เปิดหน้าแชทค้างไว้)
// ส่วนผู้ใช้ที่อยู่หน้าอื่นจะได้รับ new_notification ทางห้อง user_ แทน (ด้านล่าง)
socket.on('new_message', (msg) => {
  const currentUser = useAuthStore.getState().user;
  const senderId = msg?.sender?.id || msg?.sender_id;
  // ถ้าไม่ใช่ข้อความที่ตัวเองส่ง ให้ดึงยอด unread ใหม่
  if (!currentUser || String(senderId) !== String(currentUser?.id)) {
    // รอให้หน้าแชทที่เปิดอยู่ mark read ก่อน แล้วค่อยเทียบยอดกับฐานข้อมูล
    useChatStore.getState().scheduleFetch(400, true);
  }
});

// มีคนทักมา/ส่งข้อความมา หรือส่งคำขอนัดรับเข้าแชท ขณะที่ผู้ใช้ไม่ได้เปิดห้องนั้น
socket.on('new_notification', (n) => {
  const t = String(n?.type || '').toLowerCase();
  if (
    ['message', 'chat_message', 'meetup_scheduled', 'meetup_confirmed', 'meetup_cancelled', 'deal_completed', 'transaction_update'].includes(t) ||
    t.includes('meetup')
  ) {
    useChatStore.getState().scheduleFetch(300, true);
  }
});

socket.on('meetup_updated', () => {
  useChatStore.getState().scheduleFetch(400);
});

socket.on('meetup_status_update', () => {
  useChatStore.getState().scheduleFetch(400);
});

// อ่านข้อความแล้ว (เช่น เปิดอ่านจากอีกแท็บ) ให้ลดยอดตาม
socket.on('messages_read', () => {
  useChatStore.getState().scheduleFetch(350, true);
});

socket.on('connect', () => {
  useChatStore.getState().scheduleFetch(500);
});

// ─── Refresh สำรอง: เฉพาะเมื่อ Socket.IO ไม่ได้เชื่อมต่อ หรือทุก 2 นาที ───
if (typeof window !== 'undefined') {
  window.setInterval(() => {
    if (
      document.visibilityState === 'visible' &&
      useAuthStore.getState().token &&
      !socket.connected
    ) {
      useChatStore.getState().fetchUnreadCount();
    }
  }, 60000);

  window.addEventListener('focus', () => {
    if (!socket.connected || Date.now() - lastFetchedAt >= MIN_PASSIVE_GAP_MS) {
      useChatStore.getState().scheduleFetch(400);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (!socket.connected || Date.now() - lastFetchedAt >= MIN_PASSIVE_GAP_MS)) {
      useChatStore.getState().scheduleFetch(400);
    }
  });
}

// Refresh the badge immediately after login/account switch, not on initial hydration
// (hydration + socket connect already trigger scheduleFetch cleanly without bypassing MIN_PASSIVE_GAP_MS).
useAuthStore.subscribe((state, previousState) => {
  if (state.token !== previousState.token) {
    if (!state.token) {
      useChatStore.getState().setUnreadCount(0);
    } else if (previousState.isHydrated) {
      useChatStore.getState().fetchUnreadCount({ force: true });
    } else {
      useChatStore.getState().scheduleFetch(200);
    }
  }
});

// ตรวจสอบเมื่อ token เปลี่ยนหรือ hydrate
if (useAuthStore.persist?.hasHydrated?.()) {
  useChatStore.getState().scheduleFetch(200);
} else {
  useAuthStore.persist?.onFinishHydration?.(() => {
    useChatStore.getState().scheduleFetch(200);
  });
}