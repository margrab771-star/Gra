import React, { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { submitPlayerOrBugReport, type SubmitReportPayload } from '../../network/authManager';
import { LanguageSwitcher } from '../HUD/LanguageSwitcher';

interface LegalModalProps {
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({ onClose }) => {
  const { lang, t } = useI18n();
  const en = lang === 'en';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[88dvh] rounded-2xl bg-[#111827] border border-[#243044] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 bg-[#0b0f17] border-b border-[#243044] flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-white">
              📜 {t('legal.title')}
            </h2>
            <p className="text-[11px] text-slate-400">{t('legal.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-[#1c2434] hover:bg-[#2a364d] text-slate-200 flex items-center justify-center"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs sm:text-[13px] text-slate-300 leading-relaxed">
          <section className="space-y-1.5">
            <h3 className="font-bold text-amber-300 text-sm">
              {en ? '1. Account Data & Privacy (GDPR / RODO)' : '1. Dane Konta i Prywatność (RODO / GDPR)'}
            </h3>
            <p>
              {en
                ? 'Market Dominion stores only the minimum data needed to operate online accounts and multiplayer sessions: your email address (handled by Supabase Auth), chosen CEO nickname, company name, cosmetic unlocks, XP, level, M-Coins balance, and verified match results.'
                : 'Market Dominion przechowuje wyłącznie dane niezbędne do działania kont online i sesji multiplayer: adres e-mail (obsługiwany przez Supabase Auth), wybrany pseudonim Prezesa, nazwę firmy, odblokowania kosmetyczne, XP, poziom, saldo Monet M oraz zweryfikowane wyniki meczów.'}
            </p>
            <p>
              {en
                ? 'Guest Mode saves progress locally in browser storage (localStorage). Registered users may permanently delete their account and associated profile data at any time from Account Settings.'
                : 'Tryb Gościa zapisuje postępy lokalnie w przeglądarce (localStorage). Zarejestrowani gracze mogą w dowolnym momencie trwale usunąć swoje konto oraz powiązane dane w Ustawieniach Konta.'}
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-bold text-sky-300 text-sm">
              {en ? '2. Fair Play, Anti-Cheat & Virtual Currency' : '2. Zasady Fair Play, Anty-Cheat i Waluta M'}
            </h3>
            <p>
              {en
                ? 'M-Coins are earned solely through gameplay progression and can only unlock cosmetic themes, HQ skins, frames, monuments, and non-P2W scenarios/archetypes. Attempting to tamper with network packets, client requests, or scores triggers server rejection.'
                : 'Monety M zdobywa się wyłącznie poprzez rozgrywkę i służą do odblokowywania kosmetyki, skórek HQ, ramek, pomników oraz zbalansowanych scenariuszy i archetypów (0% Pay-to-Win). Próby manipulacji pakietami, żądaniami lub wynikami są odrzucane po stronie serwera.'}
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-bold text-emerald-300 text-sm">
              {en ? '3. Community Conduct & Moderation' : '3. Kultura Rozgrywki i Moderacja'}
            </h3>
            <p>
              {en
                ? 'Profanity, hate speech, XSS/HTML payloads, and impersonation of administrators or moderators are prohibited in nicknames, company names, lobby titles, and live chat. Room Hosts may kick disruptive participants from their lobby.'
                : 'Zabronione jest używanie wulgaryzmów, mowy nienawiści, wstrzykiwania HTML/XSS oraz podszywania się pod administrację lub moderatorów w nickach, nazwach firm, nazwach pokoi i czacie. Host pokoju może usunąć gracza łamiącego zasady.'}
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-bold text-rose-300 text-sm">
              {en ? '4. Online Reports & Multiplayer Disclaimer' : '4. Zgłoszenia i Rozgrywka Sieciowa'}
            </h3>
            <p>
              {en
                ? 'Players can report technical bugs or abusive behavior using the built-in Report form. Multiplayer rooms rely on real-time WebSocket / WebRTC connections with a 60-second reconnection window on accidental drops.'
                : 'Gracze mogą zgłaszać błędy techniczne lub nadużycia za pomocą wbudowanego formularza. Sesje multiplayer korzystają z połączeń WebSocket / WebRTC z 60-sekundowym oknem na powrót po zerwaniu łącza.'}
            </p>
          </section>
        </div>

        <div className="px-5 py-3 bg-[#0b0f17] border-t border-[#243044] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
};

interface ReportModalProps {
  defaultCategory?: SubmitReportPayload['category'];
  defaultTargetName?: string;
  defaultRoomCode?: string;
  onClose: () => void;
}

export const ReportModal: React.FC<ReportModalProps> = ({
  defaultCategory = 'bug',
  defaultTargetName = '',
  defaultRoomCode = '',
  onClose,
}) => {
  const { lang, t } = useI18n();
  const en = lang === 'en';
  const [category, setCategory] = useState<SubmitReportPayload['category']>(defaultCategory);
  const [targetName, setTargetName] = useState(defaultTargetName);
  const [roomCode, setRoomCode] = useState(defaultRoomCode);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setStatus(null);
    const res = await submitPlayerOrBugReport({
      category,
      targetName: targetName.trim() || undefined,
      roomCode: roomCode.trim() || undefined,
      description,
      metadata: {
        lang,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : '',
      },
    });
    setSubmitting(false);
    setStatus({ ok: res.ok, text: res.message });
    if (res.ok) {
      setDescription('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-[#111827] border border-[#243044] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-[#243044] pb-3 gap-2">
          <div>
            <h2 className="text-base font-extrabold text-white">🚩 {t('report.title')}</h2>
            <p className="text-[11px] text-slate-400">{t('report.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-[#1c2434] hover:bg-[#2a364d] text-slate-200 flex items-center justify-center"
            >
              ✕
            </button>
          </div>
        </div>

        {status && (
          <div
            className={`p-2.5 rounded-lg border text-xs ${
              status.ok
                ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-200'
                : 'bg-rose-950/40 border-rose-500/50 text-rose-200'
            }`}
          >
            {status.ok ? '✅' : '⚠️'} {status.text}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-400 mb-1">{t('report.categoryLabel')}</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as SubmitReportPayload['category'])}
              className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
            >
              <option value="bug">{en ? 'Technical Bug / UI Glitch' : 'Błąd techniczny / UI'}</option>
              <option value="player">{en ? 'Player Misconduct / Griefing' : 'Gracz / Nadużycie w sesji'}</option>
              <option value="abuse">{en ? 'Profanity / Chat Abuse' : 'Wulgaryzmy / Czat'}</option>
              <option value="balance">{en ? 'Economy / Scenario Feedback' : 'Balans ekonomii / Scenariusz'}</option>
              <option value="other">{en ? 'Other' : 'Inne'}</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-400 mb-1">{t('report.targetLabel')}</label>
              <input
                type="text"
                maxLength={40}
                value={targetName}
                onChange={(e) => setTargetName(e.target.value)}
                placeholder={en ? 'Optional nickname' : 'Opcjonalny nick'}
                className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">{t('report.roomLabel')}</label>
              <input
                type="text"
                maxLength={16}
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                placeholder="MD-XXXX"
                className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100 font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-400 mb-1">{t('report.descLabel')}</label>
            <textarea
              rows={4}
              maxLength={1500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                en
                  ? 'Describe what happened, steps to reproduce, or abusive behavior...'
                  : 'Opisz dokładnie problem, kroki odtworzenia lub zachowanie gracza...'
              }
              className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100 resize-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || description.trim().length < 5}
            className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white font-bold text-sm"
          >
            {submitting ? t('common.loading') : t('report.submitBtn')}
          </button>
        </form>
      </div>
    </div>
  );
};
