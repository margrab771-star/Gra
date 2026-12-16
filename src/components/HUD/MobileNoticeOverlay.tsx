import React, { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { LanguageSwitcher } from './LanguageSwitcher';

const STORAGE_KEY = 'md_mobile_notice_dismissed';
const MIN_COMFORT_WIDTH = 768;

function readSessionDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function getIsSmallViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < MIN_COMFORT_WIDTH;
}

/**
 * Elegancka, ciemno-złota nakładka dla małych ekranów (< 768px).
 * Automatycznie znika po obróceniu urządzenia / poszerzeniu okna >= 768px
 * lub po dyskretnym kliknięciu "Kontynuuj mimo to" (zapamiętywanym w sessionStorage).
 */
export const MobileNoticeOverlay: React.FC = () => {
  const { t } = useI18n();
  const [isSmallScreen, setIsSmallScreen] = useState<boolean>(getIsSmallViewport);
  const [dismissed, setDismissed] = useState<boolean>(readSessionDismissed);

  useEffect(() => {
    const update = () => {
      setIsSmallScreen(window.innerWidth < MIN_COMFORT_WIDTH);
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, []);

  if (!isSmallScreen || dismissed) {
    return null;
  }

  const handleDismiss = () => {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // Ignore restricted sessionStorage contexts
    }
    setDismissed(true);
  };

  return (
    <div
      id="mobile-notice-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-notice-title"
      className="fixed inset-0 z-[220] h-dvh w-full bg-[#060910]/94 backdrop-blur-md flex flex-col p-4 overflow-y-auto animate-fadeIn"
    >
      <div className="w-full max-w-sm mx-auto my-auto rounded-2xl bg-gradient-to-b from-[#131926] via-[#0e1420] to-[#0a0e17] border border-amber-400/45 shadow-[0_0_52px_rgba(245,158,11,0.16)] p-5 sm:p-6 text-center space-y-4">
        {/* Pasek górny: marka + przełącznik języka */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-amber-500/15">
          <div className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-sm bg-amber-400 shadow-[0_0_8px_#f59e0b]" />
            <span className="text-[11px] font-extrabold tracking-widest uppercase text-amber-300/90">
              Market Dominion
            </span>
          </div>
          <LanguageSwitcher compact />
        </div>

        {/* Ikona komputera + tabletu poziomego */}
        <div className="mx-auto w-20 h-20 rounded-2xl bg-gradient-to-br from-amber-500/18 via-amber-400/8 to-transparent border border-amber-400/40 flex items-center justify-center shadow-[inset_0_0_20px_rgba(245,158,11,0.12)]">
          <svg
            viewBox="0 0 64 64"
            className="w-12 h-12 text-amber-300"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {/* Monitor desktop */}
            <rect x="6" y="10" width="38" height="26" rx="3" />
            <path d="M18 42h14" />
            <path d="M25 36v6" />
            {/* Wykres na monitorze */}
            <path d="M12 29l6-6 5 4 8-9 6 4" stroke="#fbbf24" strokeWidth="2" />
            {/* Tablet w pozycji poziomej */}
            <rect x="30" y="30" width="28" height="20" rx="3" fill="#0d1320" />
            <circle cx="54.5" cy="40" r="1.2" fill="currentColor" stroke="none" />
            <path d="M35 43l4-4 4 2.5 5-5.5" stroke="#38bdf8" strokeWidth="1.8" />
          </svg>
        </div>

        {/* Treść komunikatu */}
        <div className="space-y-2">
          <h2
            id="mobile-notice-title"
            className="text-lg font-extrabold tracking-tight text-amber-100 leading-snug"
          >
            {t('mobileNotice.title')}
          </h2>
          <p className="text-xs leading-relaxed text-slate-300">{t('mobileNotice.description')}</p>
        </div>

        {/* Wskazówka orientacji */}
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-400/30 text-[11px] font-medium text-amber-200/90">
          <span>📱↻</span>
          <span>{t('mobileNotice.rotateHint')}</span>
        </div>

        {/* Dyskretny przycisk kontynuacji */}
        <div className="pt-1">
          <button
            type="button"
            onClick={handleDismiss}
            className="w-full py-2.5 px-4 rounded-xl bg-[#161f30]/90 hover:bg-[#1e2a40] border border-[#2c3a54] hover:border-amber-400/45 text-xs font-medium text-slate-300 hover:text-amber-100 transition-colors cursor-pointer"
          >
            {t('mobileNotice.continueAnyway')}
          </button>
        </div>
      </div>
    </div>
  );
};
