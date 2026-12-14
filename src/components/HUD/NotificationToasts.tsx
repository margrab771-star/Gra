import React, { useEffect, useState } from 'react';
import type { GameNotification } from '../../engine/types';
import { useI18n } from '../../i18n/useI18n';
import { localizeNotification } from '../../i18n/dataTranslations';

interface NotificationToastsProps {
  notifications: GameNotification[];
  bottomOffsetClass?: string;
}

export const NotificationToasts: React.FC<NotificationToastsProps> = React.memo(
  ({ notifications, bottomOffsetClass = 'bottom-[76px]' }) => {
    const { lang } = useI18n();
    const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
    const [seenAtById, setSeenAtById] = useState<Record<string, number>>({});
    const [nowMs, setNowMs] = useState(() => Date.now());

    useEffect(() => {
      if (notifications.length === 0) return;
      const now = Date.now();
      setSeenAtById((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const n of notifications.slice(0, 6)) {
          if (next[n.id] === undefined) {
            next[n.id] = now;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, [notifications]);

    useEffect(() => {
      if (notifications.length === 0) return;
      const timer = window.setInterval(() => {
        setNowMs(Date.now());
      }, 500);
      return () => window.clearInterval(timer);
    }, [notifications.length]);

    const visible = notifications
      .filter((n) => {
        if (dismissedIds.has(n.id)) return false;
        const seenAt = seenAtById[n.id];
        if (!seenAt) return true;
        return nowMs - seenAt < 4_800;
      })
      .slice(0, 3);

    if (visible.length === 0) return null;

    const dismiss = (id: string) => {
      setDismissedIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
    };

    return (
      <div
        id="notification-toasts"
        aria-live="polite"
        className={`fixed left-2.5 md:left-4 z-[45] flex flex-col-reverse gap-2 w-[310px] max-w-[calc(100vw-24px)] pointer-events-none ${bottomOffsetClass}`}
      >
        {visible.map((rawItem) => {
          const item = localizeNotification(rawItem, lang);
          const toneClass =
            item.severity === 'danger'
              ? 'bg-rose-950/95 border-rose-500/60 text-rose-100'
              : item.severity === 'warning'
                ? 'bg-amber-950/95 border-amber-500/60 text-amber-100'
                : item.severity === 'success'
                  ? 'bg-emerald-950/95 border-emerald-500/60 text-emerald-100'
                  : 'bg-[#0e1523]/95 border-sky-500/45 text-slate-100';
          return (
            <div
              key={item.id}
              className={`pointer-events-auto rounded-xl border px-3 py-2.5 shadow-2xl backdrop-blur-md text-xs flex items-start justify-between gap-2 animate-fadeIn ${toneClass}`}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="font-bold leading-snug truncate">{item.title}</div>
                <div className="text-[11px] opacity-90 leading-snug line-clamp-3">
                  {item.message}
                </div>
              </div>
              <button
                type="button"
                aria-label={lang === 'en' ? 'Dismiss' : 'Zamknij'}
                onClick={() => dismiss(item.id)}
                className="text-slate-300/80 hover:text-white text-xs shrink-0 px-1"
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>
    );
  }
);
