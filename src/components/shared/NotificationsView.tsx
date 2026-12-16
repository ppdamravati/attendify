import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, BellRing } from 'lucide-react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { isFcmClientConfigured, registerFcmDeviceToken } from '../../lib/fcmClient';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { StatusBadge } from '../ui/StatusBadge';
import { TableSkeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import type { NotificationItem } from '../../types/database';

export function NotificationsView() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [pushSupported] = useState(() => typeof window !== 'undefined' && 'Notification' in window);
  const [pushPerm, setPushPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50);
    if (data) setItems(data as NotificationItem[]);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!user) return;
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void load();
    }, 30_000);
    return () => {
      window.clearInterval(pollTimer);
    };
  }, [user, load]);

  const markAsRead = async (id: string) => {
    await supabase.from('notifications').update({ is_read: true }).eq('id', id);
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
  };

  const markAllRead = async () => {
    if (!user) return;
    await supabase.from('notifications').update({ is_read: true }).eq('user_id', user.id).eq('is_read', false);
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    showToast('All notifications marked as read', { variant: 'success' });
  };

  const [pushSyncError, setPushSyncError] = useState<string | null>(null);

  const requestPush = async () => {
    if (!pushSupported) return;
    setPushSyncError(null);
    const perm = await Notification.requestPermission();
    setPushPerm(perm);
    if (perm === 'granted' && isFcmClientConfigured()) {
      const res = await registerFcmDeviceToken(user?.id);
      if (!res.ok) {
        setPushSyncError(res.reason ?? 'token_registration_failed');
      }
      showToast(
        res.ok
          ? 'Push alerts enabled and device registered'
          : `Notification permission granted, but device sync failed: ${res.reason ?? 'unknown error'}`,
        { variant: res.ok ? 'success' : 'error' }
      );
      return;
    }
    if (perm === 'denied') {
      const hint = 'Browser blocked notifications for this site. Allow Notifications in site settings (lock icon) or avoid Incognito, then retry.';
      setPushSyncError(hint);
      showToast(hint, { variant: 'error' });
      return;
    }
    if (perm === 'default') {
      const hint = 'Permission prompt remained Default (dismissed or suppressed in private/incognito window). Click the site lock icon -> Notifications -> Allow.';
      setPushSyncError(hint);
      showToast(hint, { variant: 'info' });
      return;
    }
    showToast('Browser notifications enabled', { variant: 'success' });
  };

  const unreadCount = items.filter((i) => !i.is_read).length;
  const filtered = categoryFilter === 'all' ? items : items.filter((i) => i.category === categoryFilter);

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <Bell className="w-6 h-6 text-[#4F46E5]" />
            Notification Center
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Real-time attendance updates, shortage warnings, and timetable changes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pushSupported && (
            <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#27272A] text-[#64748B] dark:text-[#A1A1AA]">
              <BellRing className="w-3.5 h-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
              Push: <strong className="text-[#0F172A] dark:text-[#FAFAFA] capitalize">{pushPerm}</strong>
            </span>
          )}
          {pushSupported && pushPerm !== 'granted' && (
            <button type="button" onClick={() => void requestPush()} className="btn-secondary text-xs px-3 py-2 min-h-[38px]">
              Enable Browser Alerts
            </button>
          )}
          {pushSupported && pushPerm === 'granted' && isFcmClientConfigured() && (
            <button type="button" onClick={() => void requestPush()} className="btn-secondary text-xs px-3 py-2 min-h-[38px]">
              Sync Push Device
            </button>
          )}
          {unreadCount > 0 && (
            <button type="button" onClick={() => void markAllRead()} className="btn-secondary text-xs px-3 py-2 min-h-[38px]">
              <CheckCheck className="w-4 h-4" /> Mark All Read ({unreadCount})
            </button>
          )}
        </div>
      </div>

      {pushSyncError && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200"
        >
          {pushSyncError}
        </div>
      )}

      {/* Categories */}
      <div className="flex flex-wrap gap-2">
        {['all', 'attendance', 'shortage', 'correction', 'timetable', 'approval'].map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border ${
              categoryFilter === cat
                ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState title="No notifications" description="Attendance alerts and schedule updates appear here in real time." />
      ) : (
        <div className="card-surface divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
          {filtered.map((n) => (
            <div
              key={n.id}
              className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                !n.is_read ? 'bg-indigo-50/40 dark:bg-indigo-950/20' : ''
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <StatusBadge status={n.category} />
                  {!n.is_read && <span className="w-2 h-2 rounded-full bg-[#4F46E5]" />}
                  <h3 className="text-sm font-semibold">{n.title}</h3>
                </div>
                <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">{n.message}</p>
                <p className="text-[11px] text-[#64748B]">
                  {new Date(n.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {n.link && (
                  <Link to={n.link} className="text-xs font-semibold text-[#4F46E5] hover:underline">
                    Open &rarr;
                  </Link>
                )}
                {!n.is_read && (
                  <button type="button" onClick={() => void markAsRead(n.id)} className="btn-secondary px-3 py-1.5 min-h-[36px] text-xs">
                    Mark Read
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
