import React, { useEffect, useMemo, useState } from 'react';
import { GUIDE_CHAPTERS_EN, GUIDE_CHAPTERS_PL } from '../../data/guideChapters';
import { useI18n } from '../../i18n/useI18n';

interface TutorialModalProps {
  onClose: () => void;
  onStartTrainingMap?: () => void;
  inLobby?: boolean;
}

export const TutorialModal: React.FC<TutorialModalProps> = ({
  onClose,
  onStartTrainingMap,
  inLobby = false,
}) => {
  const { lang, t } = useI18n();
  const chapters = lang === 'en' ? GUIDE_CHAPTERS_EN : GUIDE_CHAPTERS_PL;
  const [searchQuery, setSearchQuery] = useState('');
  const [activeId, setActiveId] = useState(chapters[0]?.id ?? 'first_10_min');

  const filteredChapters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return chapters;
    return chapters.filter((ch) => {
      if (ch.title.toLowerCase().includes(q) || ch.subtitle.toLowerCase().includes(q)) return true;
      if (ch.tip.toLowerCase().includes(q)) return true;
      return ch.sections.some(
        (sec) =>
          sec.heading.toLowerCase().includes(q) ||
          sec.points.some((pt) => pt.toLowerCase().includes(q))
      );
    });
  }, [chapters, searchQuery]);

  const activeIdx = Math.max(
    0,
    filteredChapters.findIndex((c) => c.id === activeId)
  );
  const chapter = filteredChapters[activeIdx] ?? filteredChapters[0] ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSelectChapter = (id: string) => {
    setActiveId(id);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 md:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl h-[92dvh] max-h-[92dvh] rounded-2xl bg-[#0e1420] border border-sky-500/40 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 md:px-6 py-3 bg-[#0b0f17] border-b border-[#243044] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-mono text-sky-400 uppercase tracking-wider flex items-center gap-2 flex-wrap">
              <span>{t('guide.eyebrow')}</span>
              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-sky-200">
                {t('guide.chaptersCount', { n: chapters.length })}
              </span>
            </div>
            <h2 className="text-base sm:text-lg md:text-xl font-extrabold text-white truncate">
              {t('guide.title')}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onStartTrainingMap && !inLobby && (
              <button
                type="button"
                onClick={onStartTrainingMap}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow cursor-pointer"
              >
                {t('guide.launchTraining')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-[#1a2438] hover:bg-[#24314a] border border-[#2d3b52] text-slate-200 text-xs font-semibold cursor-pointer"
            >
              {t('guide.close')}
            </button>
          </div>
        </div>

        {/* Search strip */}
        <div className="px-4 md:px-6 py-2 bg-[#0b0f17]/80 border-b border-[#1b2434] flex items-center gap-2 shrink-0">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('guide.searchPlaceholder')}
            className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#111827] border border-[#243044] focus:border-sky-400/60 focus:outline-none text-xs text-slate-100 placeholder:text-slate-500"
          />
          {searchQuery.trim() && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="px-2.5 py-1.5 rounded-lg bg-[#161f30] hover:bg-[#1e2a40] border border-[#243044] text-[11px] text-slate-300 shrink-0 cursor-pointer"
            >
              {t('guide.clearSearch')}
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Spis rozdziałów */}
          <aside className="md:w-72 shrink-0 bg-[#0b0f17] border-b md:border-b-0 md:border-r border-[#243044] p-2.5 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-x-hidden md:overflow-y-auto">
            {filteredChapters.map((ch) => {
              const isActive = chapter?.id === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => handleSelectChapter(ch.id)}
                  className={`shrink-0 md:shrink max-w-[220px] md:max-w-none text-left px-3 py-2 rounded-xl border text-xs transition-all flex items-center gap-2 cursor-pointer ${
                    isActive
                      ? 'bg-sky-950/55 border-sky-400/75 text-white font-semibold shadow-sm'
                      : 'bg-[#111827]/70 border-[#1e293b] text-slate-400 hover:text-slate-200 hover:border-slate-600'
                  }`}
                >
                  <span className="text-base shrink-0">{ch.icon}</span>
                  <span className="line-clamp-2">{ch.title}</span>
                </button>
              );
            })}
          </aside>

          {/* Treść aktywnego rozdziału */}
          <main className="flex-1 min-h-0 p-4 md:p-6 overflow-y-auto space-y-4">
            {!chapter ? (
              <div className="py-12 text-center space-y-3">
                <div className="text-sm text-slate-400">{t('guide.noResults')}</div>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
                >
                  {t('guide.clearSearch')}
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#243044] pb-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-lg sm:text-xl md:text-2xl font-extrabold text-white">
                      <span className="shrink-0">{chapter.icon}</span>
                      <h3>{chapter.title}</h3>
                    </div>
                    <p className="text-xs md:text-sm text-sky-300 mt-1 leading-relaxed">
                      {chapter.subtitle}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded bg-[#161f30] border border-[#243044] font-mono text-[11px] text-slate-300 shrink-0">
                    {t('guide.chapterProgress', {
                      curr: activeIdx + 1,
                      total: filteredChapters.length,
                    })}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3.5">
                  {chapter.sections.map((sec) => (
                    <div
                      key={sec.heading}
                      className="p-3.5 sm:p-4 rounded-xl bg-[#111827] border border-[#243044] space-y-2"
                    >
                      <div className="text-xs sm:text-sm font-bold text-amber-300">
                        {sec.heading}
                      </div>
                      <ul className="space-y-2 text-xs md:text-[13px] text-slate-200 leading-relaxed">
                        {sec.points.map((pt, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="text-sky-400 font-bold mt-0.5 shrink-0">•</span>
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>

                <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-500/40 text-xs md:text-[13px] text-emerald-200 flex items-start gap-2.5 leading-relaxed">
                  <span className="text-base leading-none shrink-0">💡</span>
                  <div>
                    <strong>{t('guide.tacticalTipLabel')}</strong> {chapter.tip}
                  </div>
                </div>
              </>
            )}
          </main>
        </div>

        {/* Footer nawigacji */}
        <div className="px-4 md:px-6 py-3 bg-[#0b0f17] border-t border-[#243044] flex items-center justify-between gap-2 text-xs shrink-0">
          <button
            type="button"
            disabled={!chapter || activeIdx <= 0}
            onClick={() => {
              const prev = filteredChapters[activeIdx - 1];
              if (prev) setActiveId(prev.id);
            }}
            className="px-3 sm:px-3.5 py-2 rounded-lg bg-[#161f30] border border-[#243044] text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            {t('guide.prevChapter')}
          </button>
          <div className="text-[11px] text-slate-400 hidden sm:block text-center">
            {inLobby ? t('guide.footerLobby') : t('guide.footerMenu')}
          </div>
          {chapter && activeIdx < filteredChapters.length - 1 ? (
            <button
              type="button"
              onClick={() => {
                const next = filteredChapters[activeIdx + 1];
                if (next) setActiveId(next.id);
              }}
              className="px-3 sm:px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
            >
              {t('guide.nextChapter')}
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
            >
              {t('guide.finishBtn')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
