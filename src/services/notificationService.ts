import { useEffect, useRef } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { firestore } from '../config/firebase';
import { ActionLog, Product } from '../types/database';
import { TabId } from '../context/AuthContext';

export const PUSH_PREF_KEY = 'echo_push_notifications_enabled';
export const TRAY_ON_CLOSE_KEY = 'echo_tray_on_close';

export function isPushNotificationsEnabled(): boolean {
  try {
    const val = localStorage.getItem(PUSH_PREF_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setPushNotificationsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(PUSH_PREF_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}

export function isTrayOnCloseEnabled(): boolean {
  try {
    return localStorage.getItem(TRAY_ON_CLOSE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setTrayOnCloseEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(TRAY_ON_CLOSE_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
  (window as any).ECHO_NATIVE_CPP?.setMinimizeToTray?.(enabled);
}

export interface NativePushOptions {
  tabId?: string;
  onlyWhenBackground?: boolean;
  force?: boolean;
}

export function sendNativePush(
  title: string,
  body: string,
  options?: NativePushOptions
): void {
  if (!options?.force && !isPushNotificationsEnabled()) return;

  if (options?.onlyWhenBackground && typeof document !== 'undefined') {
    const isVisibleAndFocused = !document.hidden && document.hasFocus();
    if (isVisibleAndFocused) return;
  }

  const nativeBridge = (window as any).ECHO_NATIVE_CPP;
  if (nativeBridge && typeof nativeBridge.notify === 'function') {
    nativeBridge.notify(title, body, { tabId: options?.tabId || '' });
    return;
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    if (Notification.permission === 'granted') {
      const notif = new Notification(title, {
        body,
        data: { tabId: options?.tabId || '' }
      });
      notif.onclick = () => {
        window.focus();
        if (options?.tabId) {
          window.dispatchEvent(
            new CustomEvent('ai-action', {
              detail: { action: 'navigateToTab', args: { tabId: options.tabId } }
            })
          );
        }
      };
    } else if (Notification.permission === 'default') {
      Notification.requestPermission().then((perm) => {
        if (perm === 'granted') {
          new Notification(title, { body });
        }
      }).catch(() => {});
    }
  }
}

const ACTION_TITLES: Record<string, string> = {
  create: 'Nouvel enregistrement',
  update: 'Mise à jour',
  delete: 'Suppression',
  export: 'Export généré',
  ai_command: 'Activité Copilote IA'
};

export function useRealtimePushNotifications(params: {
  isLoggedIn: boolean;
  userEmail?: string | null;
  hasAccess: (tab: TabId, action?: 'view' | 'add' | 'edit' | 'delete') => boolean;
}) {
  const { isLoggedIn, userEmail, hasAccess } = params;
  const seenLogIdsRef = useRef<Set<string>>(new Set());
  const logsInitializedRef = useRef(false);
  const alertedLowStockIdsRef = useRef<Set<number>>(new Set());
  const stockInitializedRef = useRef(false);

  // Sync tray preference on startup
  useEffect(() => {
    if (isLoggedIn) {
      (window as any).ECHO_NATIVE_CPP?.setMinimizeToTray?.(isTrayOnCloseEnabled());
    }
  }, [isLoggedIn]);

  // 1. Alertes temps réel sur les actions des autres utilisateurs (Firestore actionLogs)
  useEffect(() => {
    if (!isLoggedIn) {
      logsInitializedRef.current = false;
      seenLogIdsRef.current.clear();
      return;
    }

    const normalizedSelf = (userEmail || '').toLowerCase().trim();
    const unsub = onSnapshot(
      collection(firestore, 'actionLogs'),
      (snap: any) => {
        if (!logsInitializedRef.current) {
          snap.docs.forEach((d: any) => seenLogIdsRef.current.add(d.id));
          logsInitializedRef.current = true;
          return;
        }

        const now = Date.now();
        snap.docChanges().forEach((change: any) => {
          if (change.type !== 'added') return;
          if (seenLogIdsRef.current.has(change.doc.id)) return;
          seenLogIdsRef.current.add(change.doc.id);

          const log = change.doc.data() as ActionLog;
          if (!log || !log.timestamp) return;
          if (now - log.timestamp > 2 * 60 * 1000) return; // ignorer anciens logs

          const logEmail = (log.userEmail || '').toLowerCase().trim();
          if (normalizedSelf && logEmail === normalizedSelf) return;
          if (log.action === 'login' || log.action === 'auth_fail') return;

          const rawTabId = String(log.tabId || '');
          if (rawTabId && rawTabId !== 'copilot' && !hasAccess(rawTabId as TabId, 'view')) return;

          const title = `Echo Gestion — ${ACTION_TITLES[log.action] || 'Nouvelle activité'}`;
          const actor = log.userName || log.userEmail || 'Un collaborateur';
          const body = `${actor} : ${log.details || log.tabId}`;
          sendNativePush(title, body, { tabId: rawTabId && rawTabId !== 'copilot' ? rawTabId : undefined });
        });
      },
      (err: any) => {
        console.warn('[Push] Écoute actionLogs ignorée:', err?.message || err);
      }
    );

    return () => unsub();
  }, [isLoggedIn, userEmail, hasAccess]);

  // 2. Alertes de stock critique (<= 5 unités)
  useEffect(() => {
    if (!isLoggedIn || !hasAccess('stock', 'view')) {
      stockInitializedRef.current = false;
      alertedLowStockIdsRef.current.clear();
      return;
    }

    const unsub = onSnapshot(
      collection(firestore, 'inventory'),
      (snap: any) => {
        if (!stockInitializedRef.current) {
          snap.docs.forEach((d: any) => {
            const p = d.data() as Product;
            if (Number(p?.stock ?? 0) <= 5) {
              alertedLowStockIdsRef.current.add(Number(p.id));
            }
          });
          stockInitializedRef.current = true;
          return;
        }

        snap.docChanges().forEach((change: any) => {
          if (change.type !== 'added' && change.type !== 'modified') return;
          const p = change.doc.data() as Product;
          if (!p) return;
          const stock = Number(p.stock ?? 0);
          const id = Number(p.id);

          if (stock <= 5 && !alertedLowStockIdsRef.current.has(id)) {
            alertedLowStockIdsRef.current.add(id);
            sendNativePush(
              'Alerte Stock Critique',
              `${p.name} : il ne reste que ${stock} ${p.saleUnit || 'unité(s)'} en stock.`,
              { tabId: 'stock' }
            );
          } else if (stock > 5) {
            alertedLowStockIdsRef.current.delete(id);
          }
        });
      },
      (err: any) => {
        console.warn('[Push] Écoute inventory ignorée:', err?.message || err);
      }
    );

    return () => unsub();
  }, [isLoggedIn, hasAccess]);

  // 3. Relais des rappels de sauvegarde automatique (useBackupScheduler)
  useEffect(() => {
    if (!isLoggedIn) return;
    const handleToast = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const msg = String(detail.message || '');
      if (msg.includes('Sauvegarde automatique') || msg.includes('pensez à sauvegarder')) {
        sendNativePush('Echo Gestion — Sauvegarde', msg, { tabId: 'settings' });
      }
    };
    window.addEventListener('show-toast', handleToast);
    return () => window.removeEventListener('show-toast', handleToast);
  }, [isLoggedIn]);
}
