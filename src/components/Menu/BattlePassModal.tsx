import React, { useEffect, useState } from 'react';
import {
  BATTLE_PASS_MAX_LEVEL,
  BATTLE_PASS_SEASON_1,
  computeBattlePassLevel,
  computePvPDivision,
} from '../../data/battlePass';
import { claimBattlePassReward } from '../../engine/profileManager';
import type { UserAccountProfile } from '../../engine/types';
import {
  localizeBattlePassTierTitle,
  localizePvPDivisionLabel,
  localizeQuest,
} from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import { claimBattlePassRewardCloud } from '../../network/authManager';
import { LanguageSwitcher } from '../HUD/LanguageSwitcher';
import { MCoinIcon } from '../HUD/MCoinIcon';

interface BattlePassModalProps {
  profile: UserAccountProfile;
  onUpdateProfile: (profile: UserAccountProfile) => void;
  onClose: () => void;
}

export const BattlePassModal: React.FC<BattlePassModalProps> = ({
  profile,
  onUpdateProfile,
  onClose,
}) => {
  const [tab, setTab] = useState<'pass' | 'quests'>('pass');
  const [feedback, setFeedback] = useState<string | null>(null);
  const { lang, t } = useI18n();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const bp = computeBattlePassLevel(profile.battlePassXp);
  const division = computePvPDivision(profile.pvpMatches, profile.pvpWins, profile.prestigeLevel);
  const quests = (profile.questState?.quests ?? []).map((q) => localizeQuest(q, lang));
  const dailyQuests = quests.filter((q) => q.period === 'daily');
  const weeklyQuests = quests.filter((q) => q.period === 'weekly');

  const claimableLevels = BATTLE_PASS_SEASON_1.filter(
    (tier) => bp.level >= tier.level && !profile.claimedPassLevels.includes(tier.level)
  ).map((tier) => tier.level);

  const [claiming, setClaiming] = useState(false);

  const handleClaim = async (lvl: number) => {
    if (claiming) return;
    setClaiming(true);
    try {
      if (!profile.isGuest && profile.isCloudVerified) {
        const cloudRes = await claimBattlePassRewardCloud(lvl);
        if (cloudRes.ok && cloudRes.profile) {
          onUpdateProfile(cloudRes.profile);
          setFeedback(lang === 'en' ? `Claimed Tier ${lvl} (Cloud)!` : `Odebrano Poziom ${lvl} (zapis w chmurze)!`);
        } else {
          setFeedback(cloudRes.error ?? (lang === 'en' ? 'Failed to claim reward.' : 'Nie udało się odebrać nagrody.'));
        }
        return;
      }
      const res = claimBattlePassReward(profile, lvl);
      if (res.ok) {
        onUpdateProfile(res.profile);
        setFeedback(
          lang === 'en' ? `Claimed Tier ${lvl}!` : res.message ?? `Odebrano Poziom ${lvl}!`
        );
      }
    } finally {
      setClaiming(false);
    }
  };

  const handleClaimAll = async () => {
    if (claiming || claimableLevels.length === 0) return;
    setClaiming(true);
    try {
      if (!profile.isGuest && profile.isCloudVerified) {
        let latestProfile = profile;
        let count = 0;
        for (const lvl of claimableLevels) {
          const cloudRes = await claimBattlePassRewardCloud(lvl);
          if (cloudRes.ok && cloudRes.profile) {
            latestProfile = cloudRes.profile;
            count++;
          }
        }
        if (count > 0) {
          onUpdateProfile(latestProfile);
          setFeedback(
            lang === 'en'
              ? `Claimed ${count} Season 1 Pass rewards (Cloud)!`
              : `Odebrano ${count} nagród z Karnetu Sezon 1 (chmura)!`
          );
        }
        return;
      }
      let cur = profile;
      let count = 0;
      for (const lvl of claimableLevels) {
        const res = claimBattlePassReward(cur, lvl);
        if (res.ok) {
          cur = res.profile;
          count++;
        }
      }
      if (count > 0) {
        onUpdateProfile(cur);
        setFeedback(
          lang === 'en'
            ? `Claimed ${count} Season 1 Pass rewards!`
            : `Odebrano ${count} nagród z Karnetu Sezon 1!`
        );
      }
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 md:p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#111827] border border-sky-500/45 shadow-2xl flex flex-col">
        <div className="sticky top-0 z-20 px-5 py-4 bg-[#0b0f17]/95 backdrop-blur-md border-b border-[#243044] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-white flex items-center gap-2">
              <span>{t('bp.title')}</span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[10px] font-mono">
                {t('bp.freeBadge')}
              </span>
            </h2>
            <p className="text-xs text-slate-400">{t('bp.subtitle')}</p>
          </div>

          <div className="flex items-center gap-2.5">
            <LanguageSwitcher compact />
            <div className="px-2.5 py-1 rounded-lg bg-[#151c28] border border-[#243044] text-amber-200 font-mono text-xs font-bold flex items-center gap-1.5">
              <MCoinIcon size={15} />
              <span>{profile.mCoins} M</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-[#1c2434] hover:bg-[#2a364d] border border-[#2d3b52] text-xs font-semibold text-slate-200"
            >
              ✕ {t('common.close')}
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Pasek Postępu Karnetu + Dywizja PvP */}
          <div className="p-4 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="px-2.5 py-1 rounded-lg bg-sky-500/20 border border-sky-400/50 font-mono font-bold text-sky-200 text-sm">
                  {t('common.lvl')} {bp.level} / {BATTLE_PASS_MAX_LEVEL}
                </span>
                <span className={`px-2 py-1 rounded-lg border text-[11px] font-semibold ${division.badgeClass}`}>
                  {division.icon} {localizePvPDivisionLabel(division.id, division.label, lang)} ({division.points} {lang === 'en' ? 'pts' : 'pkt'})
                </span>
              </div>

              {claimableLevels.length > 0 && (
                <button
                  type="button"
                  onClick={handleClaimAll}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow animate-pulse"
                >
                  {t('bp.claimAll', { count: claimableLevels.length })}
                </button>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>
                  {t('bp.xpProgress', {
                    xp: bp.intoLevelXp,
                    next: bp.neededPerLevel,
                    lvl: Math.min(BATTLE_PASS_MAX_LEVEL, bp.level + 1),
                  })}
                </span>
                <span className="font-mono text-sky-300">{bp.progressPct}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-[#151c28] border border-[#243044] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 via-emerald-400 to-amber-400 transition-all"
                  style={{ width: `${bp.level >= BATTLE_PASS_MAX_LEVEL ? 100 : bp.progressPct}%` }}
                />
              </div>
            </div>
          </div>

          {feedback && (
            <div className="p-2.5 rounded-xl bg-emerald-950/40 border border-emerald-400/50 text-emerald-200 font-semibold">
              ✅ {feedback}
            </div>
          )}

          {/* Zakładki */}
          <div className="flex gap-2 border-b border-[#243044] pb-2">
            <button
              type="button"
              onClick={() => setTab('pass')}
              className={`px-3.5 py-1.5 rounded-lg font-semibold ${
                tab === 'pass'
                  ? 'bg-sky-500/20 border border-sky-400 text-sky-200'
                  : 'bg-[#0b0f17] text-slate-400'
              }`}
            >
              🎖️ {t('bp.tabTrack')}
            </button>
            <button
              type="button"
              onClick={() => setTab('quests')}
              className={`px-3.5 py-1.5 rounded-lg font-semibold ${
                tab === 'quests'
                  ? 'bg-amber-500/20 border border-amber-400 text-amber-200'
                  : 'bg-[#0b0f17] text-slate-400'
              }`}
            >
              🎯 {t('bp.tabQuests', { ready: quests.filter((q) => !q.completed).length })}
            </button>
          </div>

          {tab === 'pass' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {BATTLE_PASS_SEASON_1.map((tier) => {
                const tierTitle = localizeBattlePassTierTitle(tier.level, tier.title, lang);
                const unlocked = bp.level >= tier.level;
                const claimed = profile.claimedPassLevels.includes(tier.level);
                const isMilestone = tier.level % 5 === 0;
                const isSeasonFinale = tier.level === 30;

                return (
                  <div
                    key={tier.level}
                    className={`p-3 rounded-xl border flex flex-col justify-between h-full gap-2 ${
                      isSeasonFinale
                        ? `sm:col-span-2 lg:col-span-3 border-2 ${
                            claimed
                              ? 'bg-gradient-to-br from-[#0b1f1a] via-[#131926] to-[#1a1306] border-amber-400/80'
                              : unlocked
                                ? 'bg-gradient-to-br from-[#271b07] via-[#131b2c] to-[#1b1407] border-amber-400 shadow-[0_0_24px_rgba(245,158,11,0.22)]'
                                : 'bg-gradient-to-br from-[#1d1507] via-[#0f1624] to-[#141008] border-amber-500/70 shadow-[0_0_16px_rgba(245,158,11,0.12)]'
                          }`
                        : claimed
                          ? 'bg-[#0b141a] border-emerald-500/40'
                          : unlocked
                            ? 'bg-[#121e30] border-amber-400/70'
                            : isMilestone
                              ? 'bg-[#0e1524] border-sky-500/35 opacity-85'
                              : 'bg-[#0b0f17] border-[#243044] opacity-70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${
                            isSeasonFinale
                              ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                              : 'bg-[#182235] border-[#2d3b52] text-slate-200'
                          }`}
                        >
                          {t('common.lvl')} {tier.level}
                        </span>
                        <span className={isSeasonFinale ? 'text-3xl' : 'text-xl'}>{tier.preview}</span>
                        {isSeasonFinale && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/60 text-[10px] font-bold tracking-wide text-amber-200 uppercase">
                            {lang === 'en' ? '✨ Exclusive Season 1 Reward' : '✨ Ekskluzywna Nagroda Sezonu 1'}
                          </span>
                        )}
                      </div>
                      {claimed && (
                        <span className="text-[10px] font-bold text-emerald-400">{t('bp.claimed')}</span>
                      )}
                    </div>

                    <div className={`font-semibold leading-snug ${isSeasonFinale ? 'text-sm text-amber-100' : 'text-slate-100'}`}>
                      {tierTitle}
                    </div>
                    {isSeasonFinale && (
                      <div className="rounded-lg bg-[#0b101b]/85 border border-amber-500/30 px-2.5 py-2 text-[11px] text-slate-200 space-y-1">
                        <div>
                          {lang === 'en'
                            ? 'Unique Season 1 Dominion Spire skyscraper (max 1 per corporation) — never sold in CEO Shop, exclusively unlocked here at Tier 30.'
                            : 'Unikalny wieżowiec Wieża Dominacji Sezonu 1 (maks. 1 na korporację) — niedostępny w Sklepie Prezesa, do odblokowania wyłącznie tutaj na 30. poziomie.'}
                        </div>
                        <div className="text-[10px] text-amber-300/90 font-medium">
                          {lang === 'en'
                            ? '• Sleek glass & gold 2.5D beacon tower • Shields nearby smog • +5% aura for neighboring offices & services • +Platinum HQ +Title +300 M'
                            : '• Szklano-złota wieża 2.5D z iglicą • Tarcza antysmogowa • Aura +5% dla sąsiednich biur i usług • +Platynowe HQ +Tytuł +300 M'}
                        </div>
                      </div>
                    )}

                    {claimed ? (
                      <div className="mt-auto py-1.5 border border-transparent text-center rounded-lg bg-emerald-950/35 text-xs leading-4 text-emerald-300 whitespace-nowrap">
                        {lang === 'en' ? 'Unlocked on account' : 'Odblokowano na koncie'}
                      </div>
                    ) : unlocked ? (
                      <button
                        type="button"
                        onClick={() => handleClaim(tier.level)}
                        className="mt-auto w-full py-1.5 border border-transparent rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs leading-4 whitespace-nowrap"
                      >
                        {t('bp.claimReward')}
                      </button>
                    ) : (
                      <div className="mt-auto py-1.5 border border-transparent text-center rounded-lg bg-[#151c28] text-xs leading-4 text-slate-500 font-mono whitespace-nowrap">
                        🔒 {t('bp.requiresLvl', { lvl: tier.level })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="font-bold text-amber-300 uppercase tracking-wider text-[11px]">
                  {t('bp.dailyTitle')} ({profile.questState?.dayKey})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {dailyQuests.map((q) => {
                    const pct = Math.min(100, Math.round((q.progress / Math.max(1, q.target)) * 100));
                    return (
                      <div
                        key={q.id}
                        className={`p-3 rounded-xl border flex flex-col justify-between h-full gap-2 ${
                          q.completed
                            ? 'bg-emerald-950/25 border-emerald-500/45'
                            : 'bg-[#0b0f17] border-[#243044]'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-white">{q.title}</span>
                            {q.completed && (
                              <span className="text-[10px] text-emerald-300 font-bold shrink-0">
                                {lang === 'en' ? '✓ DONE' : '✓ UKOŃCZONE'}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400">{q.description}</p>
                        </div>
                        <div className="mt-auto space-y-1.5">
                          <div className="space-y-1">
                            <div className="flex justify-between font-mono text-[10px] text-slate-300">
                              <span>{t('bp.progress', { cur: q.progress, target: q.target })}</span>
                              <span>{pct}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-[#151c28] overflow-hidden">
                              <div className="h-full bg-amber-400" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                          <div className="flex items-center gap-2 pt-1 text-[11px] font-mono">
                            <span className="text-sky-300">+{q.bpXpReward} BP XP</span>
                            <span className="text-amber-300 flex items-center gap-1">
                              <MCoinIcon size={12} />+{q.mCoinReward} M
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-bold text-sky-300 uppercase tracking-wider text-[11px]">
                  {t('bp.weeklyTitle')} ({profile.questState?.weekKey})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {weeklyQuests.map((q) => {
                    const pct = Math.min(100, Math.round((q.progress / Math.max(1, q.target)) * 100));
                    return (
                      <div
                        key={q.id}
                        className={`p-3.5 rounded-xl border flex flex-col justify-between h-full gap-2 ${
                          q.completed
                            ? 'bg-emerald-950/25 border-emerald-500/45'
                            : 'bg-[#0b0f17] border-[#243044]'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-white text-sm">{q.title}</span>
                            {q.completed && (
                              <span className="text-[10px] text-emerald-300 font-bold shrink-0">
                                {lang === 'en' ? '✓ DONE' : '✓ UKOŃCZONE'}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-300">{q.description}</p>
                        </div>
                        <div className="mt-auto space-y-1.5">
                          <div className="space-y-1">
                            <div className="flex justify-between font-mono text-[10px] text-slate-300">
                              <span>{t('bp.progress', { cur: q.progress, target: q.target })}</span>
                              <span>{pct}%</span>
                            </div>
                            <div className="h-2 rounded-full bg-[#151c28] overflow-hidden">
                              <div className="h-full bg-sky-400" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                          <div className="flex items-center gap-3 pt-1 text-[11px] font-mono">
                            <span className="text-sky-300 font-semibold">+{q.bpXpReward} BP XP</span>
                            <span className="text-amber-300 font-semibold flex items-center gap-1">
                              <MCoinIcon size={13} />+{q.mCoinReward} M
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
