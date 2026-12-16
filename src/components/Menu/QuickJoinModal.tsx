import React, { useEffect, useState } from 'react';
import type { UserAccountProfile } from '../../engine/types';
import { localizeDisplayName } from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import { getProfanityErrorMessage, validateCleanText } from '../../utils/profanityFilter';

interface QuickJoinModalProps {
  roomCode: string;
  activeProfile: UserAccountProfile;
  onJoin: (opts: {
    roomCode: string;
    playerName: string;
    companyName: string;
    password?: string;
  }) => void;
  onOpenFullLobby: (roomCode: string) => void;
  onClose: () => void;
}

export const QuickJoinModal: React.FC<QuickJoinModalProps> = ({
  roomCode,
  activeProfile,
  onJoin,
  onOpenFullLobby,
  onClose,
}) => {
  const { lang } = useI18n();
  const [nickname, setNickname] = useState(
    activeProfile.isGuest ? '' : localizeDisplayName(activeProfile.nick, lang)
  );
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNick = nickname.trim() || (lang === 'en' ? 'Guest CEO' : 'Prezes');
    const cleanCompany = `${cleanNick} Corp.`;
    const check = validateCleanText(cleanNick, { minLen: 2, maxLen: 24, checkReserved: true });
    if (!check.ok) {
      setError(getProfanityErrorMessage(check, lang));
      return;
    }
    setError(null);
    onJoin({
      roomCode,
      playerName: cleanNick,
      companyName: cleanCompany,
      password: password.trim() || undefined,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#111827] border border-emerald-500/55 shadow-2xl p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-widest text-emerald-300">
              {lang === 'en' ? 'Multiplayer Invite' : 'Zaproszenie do Gry Online'}
            </div>
            <h2 className="text-lg font-extrabold text-white mt-0.5">
              {lang === 'en' ? 'Join Friend’s Match' : 'Dołącz do Gry Znajomego'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'en' ? 'Close' : 'Zamknij'}
            className="w-8 h-8 rounded-lg bg-[#1c2434] hover:bg-[#2a364d] text-slate-300 hover:text-white flex items-center justify-center"
          >
            ✕
          </button>
        </div>

        <div className="p-3 rounded-xl bg-[#0b0f17] border border-sky-500/35 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-400">
            {lang === 'en' ? 'Room Code' : 'Kod Pokoju'}
          </span>
          <span className="font-mono font-extrabold text-base tracking-wider text-sky-300">
            {roomCode}
          </span>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-slate-200">
            {lang === 'en' ? 'Your Nickname' : 'Twój Pseudonim'}
          </label>
          <input
            type="text"
            autoFocus
            maxLength={24}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={lang === 'en' ? 'e.g. AlexCEO' : 'np. JanPrezes'}
            className="w-full rounded-xl bg-[#0b0f17] border border-[#2d3b52] focus:border-emerald-400 outline-none px-3.5 py-2.5 text-sm text-white"
          />
        </div>

        {showPassword ? (
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-300">
              {lang === 'en' ? 'Room Password / PIN (if private)' : 'Hasło / PIN pokoju (jeśli prywatny)'}
            </label>
            <input
              type="password"
              maxLength={32}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••"
              className="w-full rounded-xl bg-[#0b0f17] border border-[#2d3b52] focus:border-sky-400 outline-none px-3.5 py-2 text-sm text-white"
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowPassword(true)}
            className="text-[11px] text-sky-300 hover:text-sky-200 underline"
          >
            {lang === 'en' ? '🔒 Room has a password/PIN?' : '🔒 Pokój wymaga hasła / PIN-u?'}
          </button>
        )}

        {error && (
          <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-500/50 text-xs text-rose-200">
            ⚠️ {error}
          </div>
        )}

        <div className="space-y-2 pt-1">
          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-lg transition-colors cursor-pointer"
          >
            🚀 {lang === 'en' ? 'Enter Room' : 'Wejdź do Pokoju'}
          </button>
          <button
            type="button"
            onClick={() => onOpenFullLobby(roomCode)}
            className="w-full py-2 rounded-xl bg-[#162032] hover:bg-[#1f2d45] border border-[#2d3b52] text-slate-300 text-xs font-semibold cursor-pointer"
          >
            {lang === 'en' ? 'Advanced Lobby Options →' : 'Zaawansowane opcje Lobby →'}
          </button>
        </div>
      </form>
    </div>
  );
};
