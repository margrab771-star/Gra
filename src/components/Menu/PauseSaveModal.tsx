import React, { useEffect, useState } from 'react';
import { CONTACT_EMAIL } from '../../config/gameConfig';
import type { SaveSlotId, SaveSlotMeta } from '../../engine/types';
import { useI18n } from '../../i18n/useI18n';
import {
  formatCompactMoney,
  formatGameDate,
  formatTimeRemaining,
  localizeDateLabel,
} from '../../utils/formatters';
import { LanguageSwitcher } from '../HUD/LanguageSwitcher';
import { SupportCoffeeButton } from '../HUD/SupportCoffeeButton';
import { ContactModal } from './ContactModal';

interface PauseSaveModalProps {
  saveSlots: SaveSlotMeta[];
  isMultiplayer: boolean;
  isRankedIronman?: boolean;
  rankedWeekKey?: string;
  performanceMode: boolean;
  onTogglePerformanceMode: () => void;
  onSaveToSlot: (slotId: SaveSlotId) => void;
  onLoadFromSlot: (slotId: SaveSlotId) => void;
  onExitToMenu: () => void;
  onClose: () => void;
}

export const PauseSaveModal: React.FC<PauseSaveModalProps> = ({
  saveSlots,
  isMultiplayer,
  isRankedIronman = false,
  rankedWeekKey,
  performanceMode,
  onTogglePerformanceMode,
  onSaveToSlot,
  onLoadFromSlot,
  onExitToMenu,
  onClose,
}) => {
  const { lang, t } = useI18n();
  const [showContactModal, setShowContactModal] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showContactModal) return;
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, showContactModal]);

  const SLOTS: { id: SaveSlotId; title: string; subtitle: string }[] = [
    { id: 'autosave', title: t('pause.slotAuto'), subtitle: t('pause.slotAutoSub') },
    { id: 'slot1', title: t('pause.slot1'), subtitle: t('pause.slot1Sub') },
    { id: 'slot2', title: t('pause.slot2'), subtitle: t('pause.slot2Sub') },
    { id: 'slot3', title: t('pause.slot3'), subtitle: t('pause.slot3Sub') },
  ];

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 animate-fadeIn"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
      <div className="w-full max-w-lg max-h-[90dvh] rounded-2xl bg-[#111827] border border-[#243044] shadow-2xl flex flex-col overflow-hidden animate-scaleIn">
        <div className="px-4 py-3 border-b border-[#243044] bg-[#0b0f17] flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-base font-bold text-slate-100">{t('pause.title')}</h2>
            <p className="text-xs text-slate-400">{t('pause.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#1c2434] text-slate-300 hover:text-white flex items-center justify-center shrink-0"
          >
            ✕
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs overflow-y-auto flex-1">
          {/* Przełącznik języka w trakcie gry */}
          <div className="p-2.5 rounded-lg bg-[#0b0f17] border border-[#243044] flex items-center justify-between gap-2">
            <span className="text-slate-200 font-semibold">{t('pause.langLabel')}</span>
            <LanguageSwitcher />
          </div>

          {/* Tryb Wydajności (niskie zużycie CPU/GPU) */}
          <div className="p-2.5 rounded-lg bg-[#0b0f17] border border-[#243044] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-slate-200 font-semibold flex items-center gap-1.5">
                <span>⚡</span>
                <span>{t('perf.label')}</span>
              </div>
              <div className="text-[11px] text-slate-400 leading-snug mt-0.5">{t('perf.desc')}</div>
            </div>
            <button
              type="button"
              onClick={onTogglePerformanceMode}
              className={`px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold border shrink-0 transition-colors ${
                performanceMode
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                  : 'bg-[#111827] border-[#243044] text-slate-300 hover:border-slate-500'
              }`}
            >
              {performanceMode ? t('perf.on') : t('perf.off')}
            </button>
          </div>

          {/* Dyskretne wsparcie projektu (BuyCoffee.to) oraz kontakt */}
          <SupportCoffeeButton variant="menuRow" />

          <button
            type="button"
            onClick={() => setShowContactModal(true)}
            className="w-full p-2.5 rounded-lg bg-[#0b0f17] hover:bg-[#141c2c] border border-[#243044] hover:border-amber-400/50 flex items-center justify-between gap-3 transition-colors group text-left cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-md bg-amber-500/12 border border-amber-400/35 text-amber-300 flex items-center justify-center shrink-0 group-hover:bg-amber-500/20 transition-colors">
                ✉️
              </span>
              <div className="min-w-0">
                <div className="text-slate-200 group-hover:text-amber-100 font-semibold leading-tight">
                  {t('contact.title')}
                </div>
                <div className="text-[11px] text-slate-400 leading-snug truncate">
                  {t('contact.pauseRowSub', { email: CONTACT_EMAIL })}
                </div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-md bg-[#162032] border border-[#2d3b52] group-hover:border-amber-400/45 text-slate-200 group-hover:text-amber-200 font-semibold text-[11px] shrink-0 whitespace-nowrap transition-colors">
              {t('contact.pauseRowAction')}
            </span>
          </button>

          {isRankedIronman ? (
            <div className="p-3 rounded-lg bg-rose-950/35 border border-rose-500/45 text-rose-200 space-y-1">
              <div className="font-bold">
                🏆 {lang === 'en' ? `Ranked 1h Ironman (${rankedWeekKey ?? 'Weekly'})` : `Liga 1h Ironman (${rankedWeekKey ?? 'Tygodniowa'})`}
              </div>
              <div className="text-[11px] text-rose-200/90 leading-relaxed">
                {lang === 'en'
                  ? 'Continuous single-slot auto-save is active. Manual save/load slots are disabled to prevent save-scumming. You can safely exit and resume later from the Main Menu.'
                  : 'Działa ciągły pojedynczy autozapis sesji. Ręczne zapisywanie i wczytywanie slotów jest zablokowane (ochrona przed save-scummingiem). Możesz wyjść do Menu i wznowić bieg później.'}
              </div>
            </div>
          ) : isMultiplayer ? (
            <div className="p-3 rounded-lg bg-sky-950/35 border border-sky-500/40 text-sky-200">
              {t('pause.mpNotice')}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onSaveToSlot('slot1')}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm transition-colors"
            >
              {t('pause.saveNow')}
            </button>
          )}

          {!isMultiplayer && !isRankedIronman && (
            <div className="space-y-2">
              {SLOTS.map((slot) => {
                const meta = saveSlots.find((m) => m.slotId === slot.id);
                return (
                  <div
                    key={slot.id}
                    className="p-3 rounded-lg bg-[#0b0f17] border border-[#243044] flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-100">{slot.title}</div>
                      {meta ? (
                        <div className="text-[11px] text-slate-400">
                          {meta.companyName} ·{' '}
                          {meta.gameTime
                            ? formatGameDate(meta.gameTime, lang)
                            : localizeDateLabel(meta.gameDateLabel, lang)}{' '}
                          ·{' '}
                          <span className="text-amber-300 font-mono">
                            {formatCompactMoney(meta.netWorth)}
                          </span>
                          {meta.challengeTimeRemaining > 0 &&
                            ` · ${formatTimeRemaining(meta.challengeTimeRemaining)}`}
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-500">{slot.subtitle}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {slot.id !== 'autosave' && (
                        <button
                          type="button"
                          onClick={() => onSaveToSlot(slot.id)}
                          className="px-2.5 py-1.5 rounded bg-sky-600/25 hover:bg-sky-600/40 border border-sky-400/40 text-sky-200 font-semibold"
                        >
                          {t('common.save')}
                        </button>
                      )}
                      {meta && (
                        <button
                          type="button"
                          onClick={() => onLoadFromSlot(slot.id)}
                          className="px-2.5 py-1.5 rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 font-semibold"
                        >
                          {t('common.load')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-2 border-t border-[#243044] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onExitToMenu}
              className="px-3.5 py-2 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/40 text-rose-200 font-semibold"
            >
              {t('pause.exitToMenu')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-[#1c2434] hover:bg-[#253147] text-slate-200 font-semibold"
            >
              {t('pause.resumeGame')}
            </button>
          </div>
        </div>
      </div>
      </div>

      {showContactModal && <ContactModal onClose={() => setShowContactModal(false)} />}
    </>
  );
};
