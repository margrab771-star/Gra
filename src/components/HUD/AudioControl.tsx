import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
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
  const rootRef = useRef<HTMLDivElement | null>(null);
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

  const handleMouseEnter = () => {
    clearCloseTimer();
    setOpen(true);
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
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => () => clearCloseTimer(), []);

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
          title={isAudible ? t('audio.mute') : t('audio.unmute')}
          className={`${
            compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
          } flex items-center justify-center rounded-l-lg transition-colors cursor-pointer ${
            isAudible
              ? 'text-amber-300 hover:text-amber-200 hover:bg-[#151e2e]'
              : 'text-slate-400 hover:text-slate-200 hover:bg-[#151e2e]'
          }`}
        >
          <span>{isAudible ? '🎵' : '🔇'}</span>
        </button>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={t('audio.adjustVolume')}
          aria-expanded={open}
          title={`${t('audio.volume')}: ${volumePct}%`}
          className={`${
            compact ? 'px-1 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]'
          } flex items-center gap-0.5 border-l border-[#1e293b] font-mono text-slate-300 hover:text-white hover:bg-[#151e2e] rounded-r-lg transition-colors cursor-pointer`}
        >
          {showPercent && <span>{volumePct}%</span>}
          <span className="text-[9px] text-slate-400">{open ? '▲' : '▾'}</span>
        </button>
      </div>

      {open && (
        <div
          className={`absolute top-full mt-1.5 z-50 w-52 p-3 rounded-xl bg-[#0e1523]/98 border border-[#2d3b52] shadow-2xl backdrop-blur-md space-y-2.5 ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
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
        </div>
      )}
    </div>
  );
};
