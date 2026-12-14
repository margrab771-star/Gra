import React, { useEffect, useRef, useState } from 'react';
import { TUTORIAL_STEPS } from '../../config/gameConfig';
import { localizeTutorialStep } from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import { useGameStore } from '../../store/gameStore';
import type { GameSpeed } from '../../engine/types';

interface QuickStartProps {
  step: number;
  onNext: () => void;
  onSkip: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const QuickStart: React.FC<QuickStartProps> = ({ step, onNext, onSkip }) => {
  const { lang, t } = useI18n();
  const raw = TUTORIAL_STEPS[step];
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const prevSpeedRef = useRef<GameSpeed | null>(null);

  // Automatyczna pauza symulacji na czas otwartego samouczka i przywrócenie prędkości po zamknięciu
  useEffect(() => {
    const store = useGameStore.getState();
    const curSpeed = store.gameState?.speed ?? 1;
    if (prevSpeedRef.current === null) {
      prevSpeedRef.current = curSpeed === 0 ? 1 : curSpeed;
    }
    if (store.gameState && store.gameState.speed !== 0 && !store.isMultiplayer) {
      store.setSpeed(0);
    }
    return () => {
      const latest = useGameStore.getState();
      if (latest.gameState && !latest.isMultiplayer && latest.gameState.speed === 0) {
        latest.setSpeed(prevSpeedRef.current ?? 1);
      }
    };
  }, []);

  // Realne podświetlanie (spotlight) elementu wskazanego przez targetSelector
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const selector = raw?.targetSelector;

    const measure = () => {
      if (!selector) {
        setSpotlight(null);
        return;
      }
      const el = document.querySelector(selector);
      if (!el) {
        setSpotlight(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        setSpotlight(null);
        return;
      }
      const pad = 6;
      setSpotlight({
        top: Math.max(4, rect.top - pad),
        left: Math.max(4, rect.left - pad),
        width: Math.min(window.innerWidth - 8, rect.width + pad * 2),
        height: Math.min(window.innerHeight - 8, rect.height + pad * 2),
      });
    };

    const raf = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [raw?.targetSelector, step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSkip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSkip]);

  if (!raw) return null;
  const current = localizeTutorialStep(raw, step, lang);
  const isLast = step >= TUTORIAL_STEPS.length - 1;

  // Ustaw kartę tak, aby nie zasłaniała podświetlanego elementu
  const targetInTopHalf = spotlight ? spotlight.top < window.innerHeight * 0.45 : false;
  const alignClass = spotlight
    ? targetInTopHalf
      ? 'items-end pb-6 md:pb-10'
      : 'items-start pt-24 md:pt-28'
    : 'items-end md:items-center';

  return (
    <div
      role="dialog"
      aria-modal="true"
      className={`fixed inset-0 z-50 flex justify-center p-4 ${alignClass} ${
        spotlight ? 'bg-transparent' : 'bg-black/60 backdrop-blur-[2px]'
      }`}
    >
      {spotlight && (
        <div
          aria-hidden="true"
          className="fixed z-40 pointer-events-none rounded-xl border-2 border-amber-400 shadow-[0_0_0_9999px_rgba(2,6,16,0.68),0_0_24px_rgba(251,191,36,0.55)] transition-all duration-200"
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
          }}
        />
      )}

      <div className="relative z-50 w-full max-w-md rounded-2xl bg-[#111827] border border-amber-400/70 p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono text-[11px]">
              {t('qs.badge', { step: step + 1, total: TUTORIAL_STEPS.length })}
            </span>
            <span className="text-[10px] font-mono text-sky-300">
              {lang === 'en' ? '⏸ Paused' : '⏸ Pauza'}
            </span>
          </div>
          <button
            type="button"
            onClick={onSkip}
            className="text-xs text-slate-400 hover:text-slate-200"
          >
            {t('qs.skip')}
          </button>
        </div>

        <h3 className="text-lg font-bold text-slate-100">{current.title}</h3>
        <p className="text-xs md:text-sm text-slate-300 leading-relaxed">{current.content}</p>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={isLast ? onSkip : onNext}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
          >
            {isLast ? t('qs.finish') : t('qs.next')}
          </button>
        </div>
      </div>
    </div>
  );
};
