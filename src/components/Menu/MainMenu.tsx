import React, { useState } from 'react';
import { ACHIEVEMENTS, TITLES_CATALOG } from '../../data/achievements';
import {
  BATTLE_PASS_SEASON_1,
  computeBattlePassLevel,
  computePvPDivision,
} from '../../data/battlePass';
import { getLevelProgressFromXp } from '../../engine/profileManager';
import {
  localizeAchievement,
  localizePvPDivisionLabel,
  localizeTitle,
} from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import type {
  LastMpSession,
  SaveSlotId,
  SaveSlotMeta,
  UserAccountProfile,
} from '../../engine/types';
import { formatCompactMoney, formatTimeRemaining } from '../../utils/formatters';
import { AudioControl } from '../HUD/AudioControl';
import { LanguageSwitcher } from '../HUD/LanguageSwitcher';
import { MCoinIcon } from '../HUD/MCoinIcon';
import { LegalModal, ReportModal } from './LegalAndReportModal';

interface MainMenuProps {
  activeProfile: UserAccountProfile;
  hasSavedGame: boolean;
  latestSaveMeta: SaveSlotMeta | null;
  saveSlots: SaveSlotMeta[];
  lastMpSession: LastMpSession | null;
  onNewSinglePlayer: () => void;
  onOpenMultiplayer: () => void;
  onOpenWeeklyChallenge: () => void;
  onOpenProfile: () => void;
  onOpenShop: () => void;
  onOpenBattlePass: () => void;
  onOpenAuth: () => void;
  onOpenRegister?: () => void;
  onContinueGame: () => void;
  onLoadSlot: (slotId: SaveSlotId) => void;
  onQuickRejoinMp: (roomCode: string) => void;
  onOpenLeaderboard: () => void;
  onStartTutorial: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  activeProfile,
  hasSavedGame,
  latestSaveMeta,
  saveSlots,
  lastMpSession,
  onNewSinglePlayer,
  onOpenMultiplayer,
  onOpenWeeklyChallenge,
  onOpenProfile,
  onOpenShop,
  onOpenBattlePass,
  onOpenAuth,
  onOpenRegister,
  onContinueGame,
  onLoadSlot,
  onQuickRejoinMp,
  onOpenLeaderboard,
  onStartTutorial,
}) => {
  const { lang, t } = useI18n();
  const [showLegalModal, setShowLegalModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const rawTitleObj = TITLES_CATALOG.find((x) => x.id === activeProfile.titleId) ?? TITLES_CATALOG[0];
  const titleObj = localizeTitle(rawTitleObj, lang);
  const xpProg = getLevelProgressFromXp(activeProfile.xp);
  const xpPct = xpProg.xpPercent;
  const division = computePvPDivision(
    activeProfile.pvpMatches,
    activeProfile.pvpWins,
    activeProfile.prestigeLevel
  );
  const bp = computeBattlePassLevel(activeProfile.battlePassXp);
  const claimableBp = BATTLE_PASS_SEASON_1.filter(
    (tier) => bp.level >= tier.level && !activeProfile.claimedPassLevels.includes(tier.level)
  ).length;
  const pinnedBadges = activeProfile.pinnedBadgeIds
    .map((bid) => ACHIEVEMENTS.find((a) => a.id === bid))
    .filter((b): b is NonNullable<typeof b> => Boolean(b))
    .map((b) => localizeAchievement(b, lang));

  const MODE_LABELS: Record<string, string> =
    lang === 'en'
      ? {
          endless: 'Endless Campaign',
          challenge1h: '1h Challenge',
          mp_fast: 'Fast MP',
          mp_long: 'Long MP',
          weekly: 'Weekly Challenge',
        }
      : {
          endless: 'Kampania Endless',
          challenge1h: 'Wyzwanie 1h',
          mp_fast: 'Szybki MP',
          mp_long: 'Długi MP',
          weekly: 'Wyzwanie Tygodnia',
        };

  return (
    <div className="min-h-dvh w-full bg-[#080c14] text-slate-100 flex flex-col justify-center p-2.5 sm:p-4 2xl:p-6 relative overflow-y-auto overflow-x-hidden">
      {/* Animowane tło izometryczne i linie fintech */}
      <div
        className="absolute -inset-8 opacity-15 pointer-events-none menu-grid-drift"
        style={{
          backgroundImage:
            'linear-gradient(to right, #1e293b 1px, transparent 1px), linear-gradient(to bottom, #1e293b 1px, transparent 1px)',
          backgroundSize: '44px 44px',
        }}
      />
      <svg
        viewBox="0 0 1440 420"
        preserveAspectRatio="none"
        className="absolute inset-x-0 bottom-0 w-full h-72 opacity-20 pointer-events-none"
      >
        <path
          d="M 0 360 L 140 310 L 290 330 L 470 250 L 650 275 L 820 175 L 1010 210 L 1180 110 L 1340 135 L 1440 75"
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.5"
        />
        <path
          d="M 0 390 L 190 365 L 360 375 L 540 300 L 720 325 L 910 235 L 1100 260 L 1280 170 L 1440 185"
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2"
        />
      </svg>

      <div className="relative z-10 w-full max-w-[1280px] mx-auto px-0.5 sm:px-2 space-y-2.5 sm:space-y-3.5 2xl:space-y-5 my-auto">
        {/* Pasek górny z przełącznikiem PL | EN oraz sterowaniem muzyką */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] sm:text-xs 2xl:text-sm font-mono uppercase tracking-wider">
            ● {t('menu.liveBadge')}
          </div>
          <div className="flex items-center gap-2">
            <AudioControl />
            <LanguageSwitcher />
          </div>
        </div>

        {/* Szeroki 2-kolumnowy Dashboard Desktopowy (1 kolumna poniżej 1024px) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4 2xl:gap-6 items-stretch">
          {/* LEWA KOLUMNA: Hero & Główne Akcje */}
          <div className="lg:col-span-7 rounded-2xl bg-[#111827]/95 border border-[#243044] p-4 sm:p-5 2xl:p-7 shadow-2xl flex flex-col justify-between gap-3.5 2xl:gap-5 backdrop-blur-md">
            <div className="space-y-3 2xl:space-y-4">
              <div>
                <h1 className="text-3xl sm:text-4xl lg:text-[42px] 2xl:text-6xl font-black tracking-tight text-white leading-none">
                  MARKET <span className="text-amber-400">DOMINION</span>
                </h1>
                <p className="text-xs sm:text-sm lg:text-base 2xl:text-lg text-slate-300 mt-1.5 sm:mt-2">
                  {t('menu.subtitle')}
                </p>
              </div>

              {/* Wznowienie ostatniej rozgrywki */}
              {hasSavedGame && latestSaveMeta && (
                <div className="p-3.5 xl:p-4 rounded-xl bg-gradient-to-br from-[#162235] to-[#111827] border border-amber-500/45 shadow-lg space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] xl:text-xs font-mono text-amber-300 uppercase tracking-wider">
                        ⚡ {t('menu.resumeBanner', { label: latestSaveMeta.label })}
                      </div>
                      <div className="text-base xl:text-lg font-bold text-white">
                        {latestSaveMeta.companyName}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onContinueGame}
                      className="px-4 xl:px-5 py-2 xl:py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs md:text-sm xl:text-base transition-colors cursor-pointer"
                    >
                      {t('menu.resumeBtn')}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs xl:text-sm bg-[#0b0f17]/85 p-2.5 rounded-lg border border-[#243044]">
                    <div>
                      <div className="text-slate-400 text-[11px]">{t('menu.mode')}</div>
                      <div className="font-semibold text-slate-200 truncate">
                        {MODE_LABELS[latestSaveMeta.mode] ?? latestSaveMeta.mode}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400 text-[11px]">{t('menu.gameDate')}</div>
                      <div className="font-mono text-slate-200">{latestSaveMeta.gameDateLabel}</div>
                    </div>
                    <div>
                      <div className="text-slate-400 text-[11px]">{t('menu.netWorth')}</div>
                      <div className="font-mono font-semibold text-amber-300">
                        {formatCompactMoney(latestSaveMeta.netWorth)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400 text-[11px]">
                        {latestSaveMeta.challengeTimeRemaining > 0
                          ? t('menu.remaining')
                          : t('menu.savedAt')}
                      </div>
                      <div className="font-mono text-emerald-300">
                        {latestSaveMeta.challengeTimeRemaining > 0
                          ? formatTimeRemaining(latestSaveMeta.challengeTimeRemaining)
                          : new Date(latestSaveMeta.savedAt).toLocaleTimeString(
                              lang === 'en' ? 'en-US' : 'pl-PL',
                              { hour: '2-digit', minute: '2-digit' }
                            )}
                      </div>
                    </div>
                  </div>

                  {saveSlots.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-slate-400 mr-1">{t('menu.slots')}</span>
                      {saveSlots.map((slot) => (
                        <button
                          key={slot.slotId}
                          type="button"
                          onClick={() => onLoadSlot(slot.slotId)}
                          className="px-2.5 py-1 rounded-lg bg-[#0b0f17] hover:bg-[#1a2438] border border-[#243044] text-xs text-slate-200 cursor-pointer"
                        >
                          {slot.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Ostatnia sesja sieciowa */}
              {lastMpSession && (
                <div className="p-3 xl:p-3.5 rounded-xl bg-sky-950/30 border border-sky-500/35 flex flex-wrap items-center justify-between gap-2 text-xs xl:text-sm">
                  <div>
                    <div className="font-semibold text-sky-300">
                      {t('menu.lastMp', { code: lastMpSession.roomCode })}
                    </div>
                    <div className="text-slate-400 text-[11px] xl:text-xs">
                      {lastMpSession.companyName} ({lastMpSession.playerName})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onQuickRejoinMp(lastMpSession.roomCode)}
                    className="px-3.5 py-1.5 xl:py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
                  >
                    {t('menu.openLobby')}
                  </button>
                </div>
              )}
            </div>

            {/* Przyciski trybów rozgrywki */}
            <div className="space-y-2 2xl:space-y-3">
              <button
                type="button"
                onClick={onNewSinglePlayer}
                className="w-full py-2.5 sm:py-3 2xl:py-4 px-4 sm:px-5 2xl:px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm sm:text-base 2xl:text-xl transition-all shadow-lg shadow-emerald-950/50 flex flex-wrap items-center justify-between gap-1.5 cursor-pointer"
              >
                <span>🏢 {t('menu.newSp')}</span>
                <span className="text-[11px] sm:text-xs 2xl:text-sm font-medium opacity-95">{t('menu.newSpSub')}</span>
              </button>

              <button
                type="button"
                onClick={onOpenMultiplayer}
                className="w-full py-2.5 sm:py-3 2xl:py-4 px-4 sm:px-5 2xl:px-6 rounded-2xl bg-sky-600 hover:bg-sky-500 text-white font-extrabold text-sm sm:text-base 2xl:text-xl transition-all shadow-lg shadow-sky-950/50 flex flex-wrap items-center justify-between gap-1.5 cursor-pointer"
              >
                <span>🌐 {t('menu.multiplayer')}</span>
                <span className="text-[11px] sm:text-xs 2xl:text-sm font-medium opacity-95">{t('menu.multiplayerSub')}</span>
              </button>

              <button
                type="button"
                onClick={onOpenWeeklyChallenge}
                className="w-full py-2.5 sm:py-3 2xl:py-3.5 px-4 sm:px-5 2xl:px-6 rounded-2xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/45 text-amber-200 font-bold text-xs sm:text-sm 2xl:text-lg transition-all flex flex-wrap items-center justify-between gap-1.5 cursor-pointer"
              >
                <span>🏆 {t('menu.weeklyChallenge')}</span>
                <span className="text-[11px] sm:text-xs 2xl:text-sm font-medium text-amber-300">
                  {t('menu.weeklySub', { xp: 450 })}
                </span>
              </button>
            </div>
          </div>

          {/* PRAWA KOLUMNA: Centrum Prezesa & Progresja */}
          <div className="lg:col-span-5 rounded-2xl bg-[#111827]/95 border border-[#243044] p-4 sm:p-5 2xl:p-7 shadow-2xl flex flex-col justify-between gap-3.5 2xl:gap-5 backdrop-blur-md">
            <div className="space-y-3 2xl:space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs 2xl:text-sm font-mono uppercase tracking-wider text-amber-300 font-bold">
                  {t('menu.ceoCenter')}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg bg-[#151c28] hover:bg-[#1e293d] border border-amber-500/40 text-amber-200 text-xs 2xl:text-sm font-semibold cursor-pointer"
                  >
                    {t('menu.profileBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg bg-[#151c28] hover:bg-[#1e293d] border border-[#2d3b52] text-slate-200 text-xs 2xl:text-sm font-semibold cursor-pointer"
                  >
                    {activeProfile.isGuest ? t('menu.loginBtn') : t('menu.accountBtn')}
                  </button>
                </div>
              </div>

              {/* Karta Prezesa */}
              <div className="p-3 sm:p-3.5 2xl:p-4 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-2 text-xs 2xl:text-sm">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 2xl:w-16 2xl:h-16 rounded-xl bg-[#151c28] border border-amber-500/40 flex items-center justify-center text-2xl 2xl:text-3xl shrink-0">
                    {activeProfile.avatar}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-white text-base xl:text-lg truncate">
                        {activeProfile.prestigeLevel > 0
                          ? '★'.repeat(Math.min(3, activeProfile.prestigeLevel)) + ' '
                          : ''}
                        {activeProfile.nick}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 font-mono text-[11px]">
                        {t('common.lvl')} {xpProg.level}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${division.badgeClass}`}
                      >
                        {division.icon} {localizePvPDivisionLabel(division.id, division.label, lang)}
                      </span>
                      {activeProfile.isGuest && (
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[11px]">
                          {t('common.guest')}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-sky-300 truncate mt-0.5">
                      {titleObj.label} ·{' '}
                      {t('menu.badgesCount', {
                        count: activeProfile.unlockedAchievements.length,
                        total: ACHIEVEMENTS.length,
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2.5 pt-1">
                  <div className="flex-1 space-y-1">
                    <div className="flex justify-between text-[11px] font-mono text-slate-400">
                      <span>
                        {xpProg.isMaxLevel
                          ? `XP ${activeProfile.xp} (MAX)`
                          : `XP ${xpProg.currentLevelXp} / ${xpProg.nextLevelXp}`}
                      </span>
                      <span className="text-emerald-300">{xpPct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-[#151c28] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-amber-500 to-emerald-400"
                        style={{ width: `${xpPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="px-3 py-1.5 rounded-lg bg-amber-950/50 border border-amber-400/50 text-amber-200 font-mono text-xs xl:text-sm font-bold flex items-center gap-1.5 shrink-0">
                    <MCoinIcon size={15} />
                    <span>{activeProfile.mCoins} M</span>
                  </div>
                </div>

                {pinnedBadges.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-[#1b2434]">
                    {pinnedBadges.map((b) => (
                      <span
                        key={b.id}
                        className="px-2 py-0.5 rounded bg-[#151c28] border border-amber-500/35 text-[11px] text-amber-200"
                      >
                        {b.badgeEmoji} {b.badgeLabel}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Baner zachęty do darmowego konta chmurowego dla Gościa */}
              {activeProfile.isGuest && (
                <div className="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/40 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-emerald-200 leading-snug">
                    ☁️ {t('menu.guestCloudCta')}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenRegister ?? onOpenAuth}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold shrink-0 cursor-pointer"
                  >
                    {t('auth.tabRegister')}
                  </button>
                </div>
              )}

              {/* Siatka 2x2: Sklep, Karnet, Tabela Wyników, Samouczek */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onOpenShop}
                  className="p-3 2xl:p-4 rounded-xl bg-amber-950/35 hover:bg-amber-900/45 border border-amber-400/50 text-amber-200 flex flex-col items-start justify-between gap-1 min-h-[64px] 2xl:min-h-[84px] text-left transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 font-bold text-xs sm:text-sm 2xl:text-base">
                    <MCoinIcon size={16} />
                    <span>{t('menu.shopBtn')}</span>
                  </span>
                  <span className="text-xs font-mono text-amber-300">
                    {activeProfile.mCoins} M
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onOpenBattlePass}
                  className="relative p-3 2xl:p-4 rounded-xl bg-sky-950/35 hover:bg-sky-900/45 border border-sky-400/50 text-sky-200 flex flex-col items-start justify-between gap-1 min-h-[64px] 2xl:min-h-[84px] text-left transition-colors cursor-pointer"
                >
                  <span className="font-bold text-xs sm:text-sm 2xl:text-base">
                    🎖️ {t('menu.battlePassBtn', { lvl: bp.level })}
                  </span>
                  <span className="text-xs font-mono text-sky-300">
                    {bp.intoLevelXp}/{bp.neededPerLevel} BP XP
                  </span>
                  {claimableBp > 0 && (
                    <span className="absolute -top-2 -right-2 px-2 py-0.5 rounded-full bg-emerald-500 text-slate-950 font-mono text-xs font-bold animate-pulse shadow">
                      +{claimableBp}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={onOpenLeaderboard}
                  className="p-3 2xl:p-4 rounded-xl bg-[#0b0f17] hover:bg-[#151c28] border border-[#243044] text-slate-100 text-xs sm:text-sm 2xl:text-base font-bold text-left min-h-[56px] 2xl:min-h-[76px] flex items-center transition-colors cursor-pointer"
                >
                  {t('menu.leaderboardBtn')}
                </button>

                <button
                  type="button"
                  onClick={onStartTutorial}
                  className="p-3 2xl:p-4 rounded-xl bg-[#0b0f17] hover:bg-[#151c28] border border-sky-500/40 text-sky-200 text-xs sm:text-sm 2xl:text-base font-bold text-left min-h-[56px] 2xl:min-h-[76px] flex items-center transition-colors cursor-pointer"
                >
                  {t('menu.tutorialBtn')}
                </button>
              </div>
            </div>

            {/* Skrót statystyk na dole prawej kolumny */}
            <div className="pt-2.5 border-t border-[#1e293b] grid grid-cols-1 sm:grid-cols-3 gap-2 text-center text-xs text-slate-400">
              <div className="p-2 rounded-xl bg-[#0b0f17] border border-[#1a2232]">
                <div className="font-bold text-slate-200">{t('menu.statStructures')}</div>
                <div className="text-[11px] truncate mt-0.5">{t('menu.statStructuresSub')}</div>
              </div>
              <div className="p-2 rounded-xl bg-[#0b0f17] border border-[#1a2232]">
                <div className="font-bold text-slate-200">{t('menu.statBestNetWorth')}</div>
                <div className="font-mono text-amber-300 text-xs font-semibold mt-0.5">
                  {formatCompactMoney(activeProfile.records.highestNetWorth)}
                </div>
              </div>
              <div className="p-2 rounded-xl bg-[#0b0f17] border border-[#1a2232]">
                <div className="font-bold text-slate-200">{t('menu.statWinRate')}</div>
                <div className="font-mono text-emerald-300 text-xs font-semibold mt-0.5">
                  {activeProfile.records.matchesWon} / {activeProfile.records.matchesPlayed}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Stopka prawna, zgłoszenia błędów i moderacja */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setShowLegalModal(true)}
              className="hover:text-sky-300 transition-colors cursor-pointer"
            >
              📜 {t('legal.shortLink')}
            </button>
            <button
              type="button"
              onClick={() => setShowReportModal(true)}
              className="hover:text-rose-300 transition-colors cursor-pointer"
            >
              🚩 {t('report.footerBtn')}
            </button>
          </div>
          <span className="font-mono text-slate-500">Market Dominion v1.3 Online</span>
        </div>
      </div>

      {showLegalModal && <LegalModal onClose={() => setShowLegalModal(false)} />}
      {showReportModal && <ReportModal onClose={() => setShowReportModal(false)} />}
    </div>
  );
};
