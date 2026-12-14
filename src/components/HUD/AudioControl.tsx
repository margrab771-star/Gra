import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import { audioManager } from '../../utils/audioManager';

interface AudioControlProps {
  compact?: boolean;
  showPercent?: boolean;
  align?: 'left' | 'right';
  className?: string;
}

export const AudioControl: React.FC<AudioControlProps> = ({
  compact = false,
  showPercent = true,
  align = 'right',
  className = '',
}) => {
  const { t } = useI18n();
  const audio = useSyncExternalStore(
    audioManager.subscribe,
    audioManager.getSnapshot,
    audioManager.getSnapshot
  );
  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 48, left: 8 });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const isAudible = audio.enabled && audio.volume > 0;
  const volumePct = isAudible ? Math.round(audio.volume * 100) : 0;
  const trackLabel =
    audio.activeTrack === 'gameplay' ? t('audio.trackGameplay') : t('audio.trackLobby');

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const computePopoverPos = useCallback(() => {
    const el = rootRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const popWidth = Math.min(192, window.innerWidth - 16);
    const rawLeft = align === 'left' ? rect.left : rect.right - popWidth;
    const clampedLeft = Math.max(8, Math.min(rawLeft, window.innerWidth - popWidth - 8));
    const top = Math.min(rect.bottom + 6, window.innerHeight - 132);
    setPopoverPos({ top: Math.max(8, top), left: clampedLeft });
  }, [align]);

  const openPopover = () => {
    clearCloseTimer();
    computePopoverPos();
    setOpen(true);
  };

  const handleMouseEnter = () => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) {
      return;
    }
    openPopover();
  };

  const handleMouseLeave = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 180);
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onReposition = () => computePopoverPos();
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, computePopoverPos]);

  useEffect(() => () => clearCloseTimer(), []);

  const popoverNode =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            onMouseEnter={clearCloseTimer}
            onMouseLeave={handleMouseLeave}
            style={{ top: popoverPos.top, left: popoverPos.left }}
            className="fixed z-[200] w-48 max-w-[calc(100vw-16px)] p-3 rounded-xl bg-[#0e1523]/98 border border-[#2d3b52] shadow-2xl backdrop-blur-md space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-slate-200 truncate">
                🎵 {t('audio.soundtrack')}
                {audio.activeTrack && (
                  <span className="ml-1 text-[10px] font-mono text-sky-300">· {trackLabel}</span>
                )}
              </span>
              <span
                className={`font-mono font-bold shrink-0 ${
                  isAudible ? 'text-amber-300' : 'text-slate-400'
                }`}
              >
                {isAudible ? `${volumePct}%` : t('audio.mutedState')}
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={volumePct}
              aria-label={t('audio.volume')}
              onChange={(e) => audioManager.setVolume(Number(e.target.value) / 100)}
              className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-amber-400"
            />

            <button
              type="button"
              onClick={() => audioManager.toggleEnabled()}
              className={`w-full px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                isAudible
                  ? 'bg-[#151c28] hover:bg-rose-950/50 border-[#243044] text-slate-200 hover:text-rose-200'
                  : 'bg-emerald-600/20 hover:bg-emerald-600/35 border-emerald-500/45 text-emerald-200'
              }`}
            >
              {isAudible ? `🔇 ${t('audio.mute')}` : `🎵 ${t('audio.unmute')}`}
            </button>
          </div>,
          document.body
        )
      : null;

  return (
    <div
      ref={rootRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`relative inline-flex items-center shrink-0 ${className}`}
    >
      <div
        className={`inline-flex items-center rounded-lg bg-[#0b0f17] border transition-colors ${
          isAudible
            ? 'border-amber-500/45 hover:border-amber-400/75'
            : 'border-[#243044] hover:border-slate-500'
        }`}
      >
        <button
          type="button"
          onClick={() => audioManager.toggleEnabled()}
          aria-label={isAudible ? t('audio.mute') : t('audio.unmute')}
          title={
            audio.awaitingGesture && isAudible
              ? `${t('audio.soundtrack')} — click anywhere to start`
              : isAudible
                ? t('audio.mute')
                : t('audio.unmute')
          }
          className={`${
            compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 xl:px-2.5 py-0.5 xl:py-1 text-xs'
          } relative flex items-center justify-center rounded-l-lg transition-colors cursor-pointer ${
            isAudible
              ? 'text-amber-300 hover:text-amber-200 hover:bg-[#151e2e]'
              : 'text-slate-400 hover:text-slate-200 hover:bg-[#151e2e]'
          }`}
        >
          <span>{isAudible ? '🎵' : '🔇'}</span>
          {audio.awaitingGesture && isAudible && (
            <span
              className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-400 animate-ping"
              aria-hidden="true"
            />
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            if (open) {
              setOpen(false);
            } else {
              openPopover();
            }
          }}
          aria-label={t('audio.adjustVolume')}
          aria-expanded={open}
          title={`${t('audio.volume')}: ${volumePct}%`}
          className={`${
            compact ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 xl:px-2 py-0.5 xl:py-1 text-[11px]'
          } flex items-center gap-0.5 border-l border-[#1e293b] font-mono text-slate-300 hover:text-white hover:bg-[#151e2e] rounded-r-lg transition-colors cursor-pointer`}
        >
          {showPercent && <span>{volumePct}%</span>}
          <span className="text-[9px] text-slate-400">{open ? '▲' : '▾'}</span>
        </button>
      </div>

      {popoverNode}
    </div>
  );
};
