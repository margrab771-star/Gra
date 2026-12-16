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
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[88dvh] rounded-2xl bg-[#111827] border border-[#243044] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 bg-[#0b0f17] border-b border-[#243044] flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-white">
              {t('legal.title')}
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
              {en ? '1. Data Controller, Contact & Minimum Age (GDPR / RODO)' : '1. Administrator Danych, Kontakt i Minimalny Wiek (RODO / GDPR)'}
            </h3>
            <p>
              {en
                ? 'The Data Controller for Market Dominion Online is the operator of the Market Dominion web service. For all privacy, account, and GDPR/RODO inquiries, contact the operator via the built-in Report & Contact form ("Other" category) or the publisher contact address listed on the official project page.'
                : 'Administratorem danych osobowych w serwisie Market Dominion Online jest operator projektu Market Dominion. W sprawach dotyczących prywatności, konta oraz realizacji praw RODO możesz skontaktować się przez wbudowany formularz zgłoszeń (kategoria „Inne”) lub adres kontaktowy wskazany na oficjalnej stronie projektu.'}
            </p>
            <p>
              {en
                ? 'Creating an online Cloud Account requires being at least 16 years old (in accordance with Art. 8 GDPR / Polish data protection law) or having verifiable parental/guardian consent. Guest Mode requires no account and stores progress strictly locally in your browser (localStorage).'
                : 'Założenie konta w Chmurze wymaga ukończenia co najmniej 16 roku życia (zgodnie z art. 8 RODO) lub zgody opiekuna prawnego. Tryb Gościa nie wymaga rejestracji i zapisuje postęp wyłącznie lokalnie w Twojej przeglądarce (localStorage).'}
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-bold text-sky-300 text-sm">
              {en ? '2. Data Processed, Purposes & Legal Bases (Art. 6 GDPR)' : '2. Zakres Danych, Cele i Podstawy Prawne (Art. 6 RODO)'}
            </h3>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                {en
                  ? 'Account & Profile Data (Art. 6(1)(b) GDPR — service delivery): email address (authentication & password recovery via Supabase Auth), CEO nickname, company name, cosmetic unlocks, Battle Pass claims, XP, level, M-Coins balance, and verified leaderboard entries.'
                  : 'Dane konta i profilu (art. 6 ust. 1 lit. b RODO — wykonanie usługi): adres e-mail (logowanie i odzyskiwanie hasła w Supabase Auth), pseudonim Prezesa, nazwa firmy, odblokowania kosmetyczne, postęp Karnetu, XP, poziom, saldo Monet M oraz zweryfikowane wyniki rankingu.'}
              </li>
              <li>
                {en
                  ? 'Security, Anti-Cheat & Reports (Art. 6(1)(f) GDPR — legitimate interest): rate-limit timestamps, session validation tokens, lobby directory metadata, and optional bug/abuse reports submitted by players to protect fair play and service availability.'
                  : 'Bezpieczeństwo, Anty-Cheat i Zgłoszenia (art. 6 ust. 1 lit. f RODO — prawnie uzasadniony interes): znaczniki anty-spamowe, tokeny sesji, metadane pokoi oraz zgłoszenia błędów/nadużyć w celu zapewnienia bezpieczeństwa i uczciwej rozgrywki.'}
              </li>
            </ul>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-bold text-purple-300 text-sm">
              {en ? '3. Sub-Processors & Multiplayer P2P IP Disclosure Notice' : '3. Podmioty Przetwarzające i Informacja o Adresie IP w Trybie P2P'}
            </h3>
            <p>
              {en
                ? 'To deliver the game online, data may be processed by trusted technical sub-processors: Supabase Inc. (authentication, PostgreSQL database, Realtime WebSocket relay), GitHub Pages / Cloudflare (static hosting & CDN), and PeerJS signaling / STUN-TURN relay providers (Metered) for establishing multiplayer connections. Where data is transferred outside the EEA, transfers rely on Standard Contractual Clauses (SCC).'
                : 'W celu działania gry online korzystamy z zaufanych dostawców infrastruktury: Supabase Inc. (uwierzytelnianie, baza PostgreSQL, przekaźnik Realtime WebSocket), GitHub Pages / Cloudflare (hosting aplikacji i CDN) oraz serwerów sygnalizacyjnych PeerJS i przekaźników STUN/TURN (Metered). W przypadku transferu danych poza EOG stosowane są Standardowe Klauzule Umowne (SCC).'}
            </p>
            <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-500/40 text-amber-200 text-[11px] sm:text-xs">
              <strong>{en ? '⚠️ Important P2P Privacy Notice: ' : '⚠️ Ważna informacja o prywatności P2P: '}</strong>
              {en
                ? 'In Standard Multiplayer Mode (direct WebRTC P2P), your public IP address is technically visible to other players in the same lobby so browsers can connect directly. If you prefer not to share your IP address with peers, switch to Fallback / Cloud Mode (Hotspot / Relay) in the Multiplayer Lobby or play Single Player.'
                : 'W Trybie Standardowym Multiplayer (bezpośrednie połączenie WebRTC P2P) Twój publiczny adres IP jest technicznie widoczny dla pozostałych uczestników tego samego pokoju w celu zestawienia połączenia. Jeśli nie chcesz udostępniać adresu IP innym graczom, przełącz pokój na Tryb Awaryjny / Chmura (Hotspot) lub graj w Single Player.'}
            </div>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-bold text-emerald-300 text-sm">
              {en ? '4. Retention Periods & Your GDPR Rights (Art. 15–21)' : '4. Okres Przechowywania i Twoje Prawa RODO (Art. 15–21)'}
            </h3>
            <p>
              {en
                ? 'Cloud account data is retained until you delete your account. Idle public lobby entries are automatically purged after 2 minutes of inactivity. Submitted reports are kept for up to 12 months and are anonymized if you delete your account.'
                : 'Dane konta w chmurze są przechowywane do momentu jego usunięcia. Nieaktywne wpisy na liście pokoi publicznych są automatycznie usuwane po 2 minutach. Zgłoszenia błędów i nadużyć przechowujemy maksymalnie 12 miesięcy — przy usunięciu konta zostają zanonimizowane.'}
            </p>
            <p>
              {en
                ? 'You have the right to access (Art. 15), rectify (Art. 16), erase ("right to be forgotten", Art. 17 — available immediately via "Permanently delete account" in Account Settings, which deletes your cloud profile, leaderboard records, and local PII), restrict processing (Art. 18), export local profile data (Art. 20), and object to processing (Art. 21). You also have the right to lodge a complaint with a supervisory authority (in Poland: Prezes Urzędu Ochrony Danych Osobowych — PUODO, uodo.gov.pl).'
                : 'Masz prawo dostępu do danych (art. 15), ich sprostowania (art. 16), usunięcia („prawo do bycia zapomnianym”, art. 17 — dostępne natychmiast przyciskiem „Trwale usuń konto” w Ustawieniach Konta, które usuwa profil w chmurze, wpisy w rankingu i lokalne dane), ograniczenia przetwarzania (art. 18), przenoszenia danych (art. 20 — eksport profilu) oraz sprzeciwu (art. 21). Przysługuje Ci również prawo wniesienia skargi do organu nadzorczego: Prezesa Urzędu Ochrony Danych Osobowych (PUODO, uodo.gov.pl).'}
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-bold text-rose-300 text-sm">
              {en ? '5. Fair Play, 0% Pay-to-Win & Community Conduct' : '5. Fair Play, 0% Pay-to-Win i Kultura Rozgrywki'}
            </h3>
            <p>
              {en
                ? 'M-Coins are earned strictly through gameplay and unlock only cosmetic themes, HQ skins, frames, decorative monuments (0% Pay-to-Win, identical stats to standard parks), and balanced scenarios/archetypes. Tampering with packets, scores, or client requests triggers server-side rejection. Profanity, hate speech, XSS/HTML payloads, and staff impersonation are prohibited in nicknames, company names, lobby titles, and chat; room Hosts may kick disruptive participants. Multiplayer sessions support a 60-second reconnection window.'
                : 'Monety M zdobywa się wyłącznie w rozgrywce i służą do odblokowywania kosmetyki, skórek HQ, ramek, dekoracyjnych pomników (0% Pay-to-Win — statystyki identyczne ze zwykłym parkiem) oraz zbalansowanych scenariuszy i archetypów. Próby manipulacji pakietami, wynikami lub żądaniami są odrzucane po stronie serwera. Zabronione są wulgaryzmy, mowa nienawiści, wstrzykiwanie HTML/XSS oraz podszywanie się pod administrację; Host pokoju może wyrzucić gracza łamiącego zasady. Sesje online oferują 60-sekundowe okno ponownego połączenia.'}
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
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#111827] border border-[#243044] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-[#243044] pb-3 gap-2">
          <div>
            <h2 className="text-base font-extrabold text-white">{t('report.title')}</h2>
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
