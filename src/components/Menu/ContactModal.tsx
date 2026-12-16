import React, { useEffect, useRef, useState } from 'react';
import { CONTACT_EMAIL, CONTACT_MAILTO_URL } from '../../config/gameConfig';
import { useI18n } from '../../i18n/useI18n';
import { copyTextToClipboard } from '../../utils/clipboard';
import { LanguageSwitcher } from '../HUD/LanguageSwitcher';

interface ContactModalProps {
  onClose: () => void;
}

const EnvelopeIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
  </svg>
);

const CopyIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const ContactModal: React.FC<ContactModalProps> = ({ onClose }) => {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    window.umami?.track?.('contact-open');
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, [onClose]);

  const handleCopyEmail = async () => {
    await copyTextToClipboard(CONTACT_EMAIL);
    window.umami?.track?.('contact-copy-email');
    setCopied(true);
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      resetTimerRef.current = null;
    }, 2200);
  };

  return (
    <div
      id="contact-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="contact-modal-title"
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-gradient-to-b from-[#131a27] via-[#0f1623] to-[#0b101b] border border-amber-400/50 shadow-[0_0_48px_rgba(245,158,11,0.16)] p-5 space-y-4 animate-scaleIn">
        {/* Nagłówek */}
        <div className="flex items-center justify-between border-b border-amber-500/20 pb-3 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/45 text-amber-300 flex items-center justify-center shrink-0">
              <EnvelopeIcon className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2
                id="contact-modal-title"
                className="text-base font-extrabold text-amber-100 leading-tight"
              >
                {t('contact.title')}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">{t('contact.subtitle')}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="w-8 h-8 rounded-lg bg-[#1c2434] hover:bg-[#2a364d] text-slate-200 flex items-center justify-center cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Przyjazna zachęta */}
        <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed">
          {t('contact.description')}
        </p>

        {/* Wyeksponowany adres e-mail */}
        <div className="p-4 rounded-xl bg-[#090d16] border border-amber-400/35 text-center space-y-1.5 shadow-[inset_0_0_24px_rgba(245,158,11,0.06)]">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-amber-300/80">
            {t('contact.emailLabel')}
          </div>
          <a
            href={CONTACT_MAILTO_URL}
            className="block font-mono text-base sm:text-lg font-extrabold text-amber-300 hover:text-amber-200 tracking-wide select-all break-all transition-colors"
          >
            {CONTACT_EMAIL}
          </a>
        </div>

        {/* Przyciski akcji: Kopiuj adres + Napisz e-mail */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5">
          <button
            type="button"
            onClick={handleCopyEmail}
            className={`py-2.5 px-3.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              copied
                ? 'bg-emerald-500/20 border-emerald-400/65 text-emerald-200'
                : 'bg-[#162032] hover:bg-[#1e2c44] border-[#2d3b52] hover:border-amber-400/50 text-slate-100'
            }`}
          >
            {copied ? (
              <>
                <span>✓</span>
                <span>{t('contact.copiedBtn')}</span>
              </>
            ) : (
              <>
                <CopyIcon className="w-3.5 h-3.5 text-amber-300" />
                <span>{t('contact.copyBtn')}</span>
              </>
            )}
          </button>

          <a
            href={CONTACT_MAILTO_URL}
            className="py-2.5 px-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-amber-950/30 transition-colors"
          >
            <EnvelopeIcon className="w-3.5 h-3.5" />
            <span>{t('contact.sendBtn')}</span>
          </a>
        </div>
      </div>
    </div>
  );
};
