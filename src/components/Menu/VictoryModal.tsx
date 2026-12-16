import React, { useEffect, useMemo, useState } from 'react';
import { formatBillionaireTargetLabel, isRanked1hMode } from '../../config/gameConfig';
import type { AchievementDefinition } from '../../data/achievements';
import { getArchetypeDefinition } from '../../data/archetypes';
import { getCapitalRaceTarget } from '../../engine/EconomyEngine';
import { computeMatchFunAwards } from '../../engine/MatchStatsTracker';
import type { GameState, Player, PlayerQuestProgress } from '../../engine/types';
import {
  localizeAchievement,
  localizeAiStrategy,
  localizeArchetype,
  localizeMatchFunAward,
  localizeQuest,
} from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import { formatCompactMoney, formatMoney } from '../../utils/formatters';
import { MCoinIcon } from '../HUD/MCoinIcon';

interface VictoryModalProps {
  gameState: GameState;
  currentPlayer: Player;
  isGuestProfile?: boolean;
  isMultiplayer?: boolean;
  isHost?: boolean;
  rewardSummary?: {
    xpEarned: number;
    mCoinsEarned?: number;
    bpXpEarned?: number;
    rewardMultiplier?: number;
    tooShortForCoins?: boolean;
    completedQuests?: PlayerQuestProgress[];
    newlyUnlocked: AchievementDefinition[];
  } | null;
  onContinueEndless: () => void;
  onRematchMultiplayer?: () => void;
  onOpenLeaderboard: () => void;
  onOpenProfile?: () => void;
  onExitToMenu: () => void;
}

type ChartMetric = 'netWorth' | 'cash' | 'incomePerTick' | 'influence' | 'approval';

export const VictoryModal: React.FC<VictoryModalProps> = ({
  gameState,
  currentPlayer,
  isGuestProfile = false,
  isMultiplayer = false,
  isHost = true,
  rewardSummary,
  onContinueEndless,
  onRematchMultiplayer,
  onOpenLeaderboard,
  onOpenProfile,
  onExitToMenu,
}) => {
  const { lang, t } = useI18n();
  const [metric, setMetric] = useState<ChartMetric>('netWorth');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [shareCopied, setShareCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onExitToMenu();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExitToMenu]);

  const metricOptions: { key: ChartMetric; label: string; unit: 'money' | 'pts' | 'pct' }[] = [
    { key: 'netWorth', label: `📈 ${t('vic.metricNetWorth')}`, unit: 'money' },
    { key: 'cash', label: `💵 ${t('vic.metricCash')}`, unit: 'money' },
    { key: 'incomePerTick', label: `⚡ ${t('vic.metricIncome')}`, unit: 'money' },
    { key: 'influence', label: `🏛️ ${t('vic.metricInfluence')}`, unit: 'pts' },
    { key: 'approval', label: `❤️ ${t('vic.metricApproval')}`, unit: 'pct' },
  ];

  const formatMetricVal = (val: number, unit: 'money' | 'pts' | 'pct'): string => {
    if (unit === 'money') return formatCompactMoney(val);
    if (unit === 'pct') return `${Math.round(val)}%`;
    return `${Math.round(val)} ${lang === 'en' ? 'pts' : 'pkt'}`;
  };

  const winner = gameState.winnerId
    ? gameState.players.find((p) => p.id === gameState.winnerId)
    : null;
  const winningCoalition = gameState.winningCoalitionId
    ? (gameState.coalitions ?? []).find((c) => c.id === gameState.winningCoalitionId)
    : null;
  const isLocalCoalitionWin = Boolean(
    winningCoalition && winningCoalition.memberIds.includes(currentPlayer.id)
  );
  const isChallengeDone = gameState.challengeCompleted && !winner;
  const isRanked1hLeague = isRanked1hMode(gameState.settings.mode);
  const rankedWeekKey = gameState.rankedWeekKey ?? gameState.settings.rankedWeekKey ?? '';
  const isBillionaireRace = gameState.settings.victoryMode === 'billionaire';

  const handleCopyShareResult = async () => {
    const url = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';
    const modeTitle = isRanked1hLeague
      ? lang === 'en'
        ? `1h Hardcore League (${rankedWeekKey})`
        : `Liga 1h Hardcore (${rankedWeekKey})`
      : isBillionaireRace
        ? lang === 'en'
          ? 'Billionaire Race'
          : 'Wyścig po Miliard'
        : lang === 'en'
          ? 'Market Dominion'
          : 'Market Dominion';
    const text =
      lang === 'en'
        ? `🏆 Market Dominion — ${modeTitle}\n🏢 ${currentPlayer.companyName} | Net Worth: ${formatMoney(currentPlayer.netWorth)} | Cashflow: ${formatCompactMoney(currentPlayer.cashFlowPerMin)}/min\n▶ Play free in browser: ${url}`
        : `🏆 Market Dominion — ${modeTitle}\n🏢 ${currentPlayer.companyName} | Wycena Netto: ${formatMoney(currentPlayer.netWorth)} | Cashflow: ${formatCompactMoney(currentPlayer.cashFlowPerMin)}/min\n▶ Zagraj za darmo w przeglądarce: ${url}`;
    try {
      await navigator.clipboard.writeText(text);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2400);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleDownloadSharePng = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 630;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const grad = ctx.createLinearGradient(0, 0, 1200, 630);
      grad.addColorStop(0, '#080c14');
      grad.addColorStop(1, '#111c2d');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1200, 630);

      ctx.strokeStyle = isRanked1hLeague ? '#fb7185' : '#f59e0b';
      ctx.lineWidth = 4;
      ctx.strokeRect(28, 28, 1144, 574);

      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
      ctx.fillText('MARKET DOMINION · v1.5 OPEN BETA', 64, 96);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 54px system-ui, -apple-system, sans-serif';
      ctx.fillText(currentPlayer.companyName.slice(0, 32), 64, 178);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 26px system-ui, -apple-system, sans-serif';
      const subtitle = isRanked1hLeague
        ? lang === 'en'
          ? `1h Hardcore League · ${rankedWeekKey} · Self-sufficient · 1×`
          : `Liga 1h Hardcore · ${rankedWeekKey} · Własna produkcja · 1×`
        : lang === 'en'
          ? 'Final Match Summary'
          : 'Podsumowanie Partii';
      ctx.fillText(subtitle, 64, 224);

      ctx.fillStyle = '#34d399';
      ctx.font = '900 84px ui-monospace, monospace';
      ctx.fillText(formatMoney(currentPlayer.netWorth), 64, 360);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 26px ui-monospace, monospace';
      ctx.fillText(
        `${lang === 'en' ? 'Net Worth' : 'Wycena Netto'}   |   ${lang === 'en' ? 'Cashflow' : 'Przepływ'}: ${formatCompactMoney(currentPlayer.cashFlowPerMin)}/min`,
        64,
        420
      );

      ctx.fillStyle = '#38bdf8';
      ctx.font = '600 22px system-ui, sans-serif';
      const siteUrl = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : 'Market Dominion';
      ctx.fillText(siteUrl, 64, 558);

      const link = document.createElement('a');
      link.download = `market-dominion-${currentPlayer.companyName.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch {
      // ignore canvas export errors
    }
  };
  const capitalTarget = getCapitalRaceTarget(gameState);
  const capitalTargetLabel = formatBillionaireTargetLabel(capitalTarget, lang);
  const domThreshold =
    gameState.settings.dominationThreshold ?? gameState.monopolyThreshold ?? 75;

  const funAwards = useMemo(
    () => computeMatchFunAwards(gameState).map((aw) => localizeMatchFunAward(aw, lang)),
    [gameState, lang]
  );
  const samples = useMemo(() => gameState.matchStatsHistory ?? [], [gameState.matchStatsHistory]);
  const activeMetricDef = metricOptions.find((m) => m.key === metric) ?? metricOptions[0];

  const chartGeometry = useMemo(() => {
    const width = 620;
    const height = 190;
    const padL = 54;
    const padR = 16;
    const padT = 14;
    const padB = 24;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    if (samples.length === 0) {
      return { width, height, padL, padR, padT, padB, plotW, plotH, minVal: 0, maxVal: 100, lines: [] };
    }

    let minVal = 0;
    let maxVal = metric === 'approval' ? 100 : 10;
    for (const s of samples) {
      for (const p of gameState.players) {
        const val = s.players[p.id]?.[metric] ?? 0;
        if (val < minVal) minVal = val;
        if (val > maxVal) maxVal = val;
      }
    }
    const span = Math.max(1, maxVal - minVal);
    const lines = gameState.players.map((p) => {
      const pts = samples.map((s, idx) => {
        const x = padL + (samples.length <= 1 ? plotW / 2 : (idx / (samples.length - 1)) * plotW);
        const raw = s.players[p.id]?.[metric] ?? 0;
        const y = padT + plotH - ((raw - minVal) / span) * plotH;
        return { x, y, raw };
      });
      const d = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
      return { player: p, pts, d, lastVal: pts[pts.length - 1]?.raw ?? 0 };
    });

    return { width, height, padL, padR, padT, padB, plotW, plotH, minVal, maxVal, lines };
  }, [samples, gameState.players, metric]);

  const inspectSampleIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < samples.length
      ? hoverIdx
      : samples.length > 0
        ? samples.length - 1
        : null;
  const inspectedSample = inspectSampleIdx !== null ? samples[inspectSampleIdx] : null;
  const myArch = localizeArchetype(getArchetypeDefinition(currentPlayer.archetype), lang);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 md:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-3xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#111827] border border-amber-400/60 p-5 md:p-6 shadow-2xl space-y-4">
        <div className="text-center space-y-1.5">
          <div className="text-3xl">
            {isRanked1hLeague ? '🏆' : winningCoalition ? '🤝👑' : isBillionaireRace && winner ? '💰👑' : winner ? '👑' : '⏱️'}
          </div>
          <h2 className="text-xl md:text-2xl font-extrabold text-white">
            {isRanked1hLeague
              ? lang === 'en'
                ? '1H HARDCORE LEAGUE COMPLETE!'
                : 'KONIEC LIGI 1H HARDCORE!'
              : winningCoalition
              ? isLocalCoalitionWin
                ? lang === 'en'
                  ? `COALITION VICTORY [${winningCoalition.tag}]!`
                  : `ZWYCIĘSTWO KOALICJI [${winningCoalition.tag}]!`
                : lang === 'en'
                  ? `Match Over — Winning Coalition: [${winningCoalition.tag}] ${winningCoalition.name}`
                  : `Koniec Partii — Zwycięska Koalicja: [${winningCoalition.tag}] ${winningCoalition.name}`
              : winner
                ? isBillionaireRace
                  ? winner.id === currentPlayer.id
                    ? t('vic.billionaireWinMe')
                    : t('vic.billionaireWinOther', { company: winner.companyName })
                  : winner.id === currentPlayer.id
                    ? lang === 'en'
                      ? 'MARKET DOMINATION ACHIEVED!'
                      : 'DOMINACJA RYNKOWA OSIĄGNIĘTA!'
                    : lang === 'en'
                      ? `Match Over — Winner: ${winner.companyName}`
                      : `Koniec Partii — Zwycięzca: ${winner.companyName}`
                : lang === 'en'
                  ? 'Challenge Completed!'
                  : 'Wyzwanie Zakończone!'}
          </h2>
          <p className="text-xs md:text-sm text-slate-300 leading-relaxed max-w-2xl mx-auto">
            {gameState.victoryReason ??
              (lang === 'en'
                ? 'Your net worth score and dominant strategy have been recorded in your Profile and Leaderboards!'
                : 'Twój wynik wyceny netto oraz wypracowana strategia zostały zapisane w Twoim Profilu i Tabeli Wyników!')}
          </p>
          {isRanked1hLeague && isGuestProfile && (
            <div className="p-2.5 rounded-xl bg-amber-950/45 border border-amber-500/45 text-xs text-amber-200 max-w-xl mx-auto">
              ⚠️{' '}
              {lang === 'en'
                ? 'Training run (Guest Mode): sign in to a free Cloud Account to post verified scores to the official Global 1h League Leaderboard.'
                : 'Bieg treningowy (Tryb Gościa): zaloguj się na darmowe konto Chmury, aby zapisywać zweryfikowane wyniki w oficjalnym rankingu Ligi 1h.'}
            </div>
          )}
          <div className="inline-flex flex-wrap items-center justify-center gap-2 px-3 py-1 rounded-full bg-[#0b0f17] border border-amber-500/35 text-[11px] font-mono text-amber-300">
            {isRanked1hLeague ? (
              <>
                <span>🏆 {rankedWeekKey || 'LIGA-1H'}</span>
                <span>·</span>
                <span>
                  {lang === 'en'
                    ? 'Hard · Self-sufficient · 1×'
                    : 'Hard · Własna produkcja · 1×'}
                </span>
              </>
            ) : isBillionaireRace ? (
              <>
                <span>{t('vic.billionaireBadge', { target: capitalTargetLabel })}</span>
                <span>·</span>
                <span>{t('vic.victoryBillionaireTag')}</span>
              </>
            ) : gameState.players.length <= 1 ? (
              <span>
                {lang === 'en'
                  ? '🗺️ Solo Session (0 AI opponents)'
                  : '🗺️ Sesja Solo (0 rywali AI)'}
              </span>
            ) : (
              <>
                <span>
                  🎯 {lang === 'en' ? 'Domination threshold this match:' : 'Próg dominacji w tym meczu:'}{' '}
                  {domThreshold}%
                </span>
                <span>·</span>
                <span>
                  {gameState.settings.victoryMode === 'coalition'
                    ? lang === 'en'
                      ? '🤝 Coalition Domination'
                      : '🤝 Dominacja Koalicji'
                    : lang === 'en'
                      ? '👑 Solo Domination'
                      : '👑 Dominacja Solowa'}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Nagroda XP, Monet M, Karnetu Sezon 1 i Odblokowane Osiągnięcia */}
        {rewardSummary &&
          (rewardSummary.xpEarned > 0 ||
            (rewardSummary.mCoinsEarned ?? 0) > 0 ||
            rewardSummary.newlyUnlocked.length > 0 ||
            (rewardSummary.completedQuests?.length ?? 0) > 0) && (
            <div className="p-3.5 rounded-xl bg-gradient-to-r from-amber-950/40 via-[#131d2f] to-emerald-950/35 border border-amber-500/40 space-y-2.5 text-left">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5 text-xs font-bold">
                  <span className="text-amber-300">✨ +{rewardSummary.xpEarned} XP</span>
                  {(rewardSummary.mCoinsEarned ?? 0) > 0 && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/50 text-amber-200 font-mono flex items-center gap-1">
                      <MCoinIcon size={14} />+{rewardSummary.mCoinsEarned} M
                    </span>
                  )}
                  {rewardSummary.tooShortForCoins && (
                    <span className="px-2 py-0.5 rounded bg-slate-800 border border-[#2d3b52] text-slate-300 text-[10px]">
                      {lang === 'en'
                        ? '⏱️ Match too short (< 12 ticks) — no M-Coin bonus'
                        : '⏱️ Zbyt krótki mecz (< 12 tur) — brak premii M'}
                    </span>
                  )}
                  {(rewardSummary.bpXpEarned ?? 0) > 0 && (
                    <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/45 text-sky-200 font-mono">
                      🎖️ +{rewardSummary.bpXpEarned} {lang === 'en' ? 'Pass XP' : 'Karnet XP'}
                    </span>
                  )}
                  {(rewardSummary.rewardMultiplier ?? 1) !== 1 && (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/45 text-emerald-300 font-mono">
                      ×{rewardSummary.rewardMultiplier?.toFixed(2)} {lang === 'en' ? 'Multiplier' : 'Mnożnik'}
                    </span>
                  )}
                </div>
                {onOpenProfile && (
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 text-[11px] font-semibold"
                  >
                    🎖️ {lang === 'en' ? 'Profile & Badges' : 'Profil i Odznaki'}
                  </button>
                )}
              </div>
              {rewardSummary.completedQuests && rewardSummary.completedQuests.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {rewardSummary.completedQuests.map((rawQ) => {
                    const q = localizeQuest(rawQ, lang);
                    return (
                      <span
                        key={q.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0b0f17] border border-sky-500/45 text-[11px] text-sky-200"
                      >
                        <span>🎯 {q.title}</span>
                        <span className="text-amber-300 font-mono">+{q.mCoinReward} M</span>
                      </span>
                    );
                  })}
                </div>
              )}
              {rewardSummary.newlyUnlocked.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {rewardSummary.newlyUnlocked.map((rawAch) => {
                    const ach = localizeAchievement(rawAch, lang);
                    return (
                      <span
                        key={ach.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0b0f17] border border-emerald-500/45 text-[11px] text-emerald-200"
                      >
                        <span>{ach.badgeEmoji}</span>
                        <span className="font-semibold">{ach.name}</span>
                        <span className="text-amber-300 font-mono">+{ach.xpReward} XP</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}

        {winningCoalition && (
          <div className="p-3 rounded-xl bg-[#0b0f17] border border-sky-500/30 text-left space-y-1.5 text-xs">
            <div className="text-[11px] font-bold text-sky-300 uppercase">
              {lang === 'en' ? 'Winning coalition members:' : 'Członkowie zwycięskiej koalicji:'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {winningCoalition.memberIds.map((mId) => {
                const mem = gameState.players.find((p) => p.id === mId);
                if (!mem) return null;
                return (
                  <span
                    key={mId}
                    className="px-2 py-1 rounded bg-[#161f30] border border-[#243044] text-slate-100 flex items-center gap-1.5"
                  >
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: mem.color }} />
                    {mem.companyName}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Podsumowanie gracza */}
        <div className="p-3.5 rounded-xl bg-[#0b0f17] border border-[#243044] grid grid-cols-2 sm:grid-cols-4 gap-3 text-left text-xs">
          <div>
            <div className="text-slate-400">{t('vic.metricNetWorth')}</div>
            <div className="font-mono text-sm md:text-base font-bold text-emerald-400">
              {formatMoney(currentPlayer.netWorth)}
            </div>
          </div>
          <div>
            <div className="text-slate-400">{t('vic.strategyLabel').replace(':', '')}</div>
            <div className="font-semibold text-amber-300 truncate">
              {localizeAiStrategy(currentPlayer.dominantStrategy, currentPlayer.dominantStrategy, lang)}
            </div>
          </div>
          <div>
            <div className="text-slate-400">{t('vic.archetypeLabel').replace(':', '')}</div>
            <div className="font-semibold text-sky-300 truncate">
              {myArch.icon} {myArch.shortName}
            </div>
          </div>
          <div>
            <div className="text-slate-400">{t('vic.goalsLabel')}</div>
            <div className="font-mono font-bold text-slate-100">
              {t('vic.goalsDone', {
                done: (currentPlayer.secretGoals ?? []).filter((g) => g.completed).length,
                total: (currentPlayer.secretGoals ?? []).length || 0,
              })}
            </div>
          </div>
        </div>

        {/* Interaktywne Wykresy Przebiegu Meczu (SVG) */}
        <div className="p-3.5 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-2.5 text-left">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-200 uppercase tracking-wider">
              {t('vic.chartHeader', { count: samples.length })}
            </div>
            <div className="flex flex-wrap gap-1">
              {metricOptions.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setMetric(m.key)}
                  className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                    metric === m.key
                      ? 'bg-sky-600 text-white'
                      : 'bg-[#151c28] text-slate-300 hover:bg-[#1f293d]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {samples.length < 2 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              {t('vic.chartNotEnough')}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                  className="w-full h-44 select-none"
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  {/* Siatka Y */}
                  {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                    const y = chartGeometry.padT + (1 - t) * chartGeometry.plotH;
                    const val =
                      chartGeometry.minVal + t * (chartGeometry.maxVal - chartGeometry.minVal);
                    return (
                      <g key={t}>
                        <line
                          x1={chartGeometry.padL}
                          x2={chartGeometry.width - chartGeometry.padR}
                          y1={y}
                          y2={y}
                          stroke="#1e293b"
                          strokeDasharray="3 3"
                        />
                        <text
                          x={chartGeometry.padL - 6}
                          y={y + 3}
                          textAnchor="end"
                          fill="#64748b"
                          fontSize="9"
                          fontFamily="monospace"
                        >
                          {formatMetricVal(val, activeMetricDef.unit)}
                        </text>
                      </g>
                    );
                  })}

                  {/* Linie firm */}
                  {chartGeometry.lines.map((line) => (
                    <g key={line.player.id}>
                      <path
                        d={line.d}
                        fill="none"
                        stroke={line.player.color}
                        strokeWidth={line.player.id === currentPlayer.id ? 2.6 : 1.7}
                        strokeOpacity={line.player.id === currentPlayer.id ? 1 : 0.8}
                      />
                      {inspectSampleIdx !== null && line.pts[inspectSampleIdx] && (
                        <circle
                          cx={line.pts[inspectSampleIdx].x}
                          cy={line.pts[inspectSampleIdx].y}
                          r={3.8}
                          fill={line.player.color}
                          stroke="#0b0f17"
                          strokeWidth={1.2}
                        />
                      )}
                    </g>
                  ))}

                  {/* Interaktywne słupki hover */}
                  {samples.map((s, idx) => {
                    const colW = chartGeometry.plotW / Math.max(1, samples.length);
                    const x =
                      chartGeometry.padL +
                      (samples.length <= 1
                        ? chartGeometry.plotW / 2
                        : (idx / (samples.length - 1)) * chartGeometry.plotW);
                    return (
                      <rect
                        key={s.tick}
                        x={x - colW / 2}
                        y={chartGeometry.padT}
                        width={colW}
                        height={chartGeometry.plotH}
                        fill="transparent"
                        onMouseEnter={() => setHoverIdx(idx)}
                      />
                    );
                  })}

                  {inspectSampleIdx !== null && (
                    <line
                      x1={
                        chartGeometry.padL +
                        (samples.length <= 1
                          ? chartGeometry.plotW / 2
                          : (inspectSampleIdx / (samples.length - 1)) * chartGeometry.plotW)
                      }
                      x2={
                        chartGeometry.padL +
                        (samples.length <= 1
                          ? chartGeometry.plotW / 2
                          : (inspectSampleIdx / (samples.length - 1)) * chartGeometry.plotW)
                      }
                      y1={chartGeometry.padT}
                      y2={chartGeometry.padT + chartGeometry.plotH}
                      stroke="#94a3b8"
                      strokeOpacity={0.35}
                      strokeDasharray="2 2"
                    />
                  )}

                  <text
                    x={chartGeometry.padL}
                    y={chartGeometry.height - 5}
                    fill="#64748b"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {samples[0]?.label}
                  </text>
                  <text
                    x={chartGeometry.width - chartGeometry.padR}
                    y={chartGeometry.height - 5}
                    textAnchor="end"
                    fill="#94a3b8"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {inspectedSample ? t('vic.chartSamplePoint', { label: inspectedSample.label }) : samples[samples.length - 1]?.label}
                  </text>
                </svg>
              </div>

              {/* Legenda dla wskazanego punktu */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
                {gameState.players
                  .slice()
                  .sort(
                    (a, b) =>
                      (inspectedSample?.players[b.id]?.[metric] ?? 0) -
                      (inspectedSample?.players[a.id]?.[metric] ?? 0)
                  )
                  .map((p) => {
                    const val = inspectedSample?.players[p.id]?.[metric] ?? 0;
                    return (
                      <div
                        key={p.id}
                        className="px-2 py-1 rounded bg-[#131b2b] border border-[#243044] flex items-center justify-between gap-1"
                      >
                        <span className="flex items-center gap-1.5 min-w-0 truncate text-slate-200">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: p.color }}
                          />
                          <span className="truncate">{p.companyName}</span>
                        </span>
                        <span className="font-mono text-slate-100 shrink-0">
                          {formatMetricVal(val, activeMetricDef.unit)}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>

        {/* Zabawne Wyróżnienia Sesji */}
        {funAwards.length > 0 && (
          <div className="space-y-2 text-left">
            <div className="text-xs font-bold text-slate-300 uppercase tracking-wider">
              {t('vic.awardsHeader')}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {funAwards.map((aw) => (
                <div
                  key={aw.id}
                  className="p-2.5 rounded-xl bg-[#0b0f17] border border-[#243044] flex items-start gap-2 text-xs"
                >
                  <span className="text-lg shrink-0">{aw.emoji}</span>
                  <div className="min-w-0">
                    <div className="font-bold text-slate-100">{aw.title}</div>
                    <div className="text-[11px] flex items-center gap-1 text-slate-300 truncate">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: aw.color }}
                      />
                      <span className="truncate">{aw.companyName}</span>
                      <span className="font-mono text-amber-300 shrink-0">({aw.valueLabel})</span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">{aw.subtitle}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2 pt-1">
          {!isRanked1hLeague && (!isMultiplayer || isHost) ? (
            <div className={`grid gap-2 ${isMultiplayer && isHost && onRematchMultiplayer ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                onClick={onContinueEndless}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm cursor-pointer"
              >
                {isChallengeDone
                  ? t('vic.continueEndless')
                  : lang === 'en'
                    ? '♾️ Keep Playing in Free Mode'
                    : '♾️ Graj Dalej w Trybie Wolnym'}
              </button>
              {isMultiplayer && isHost && onRematchMultiplayer && (
                <button
                  type="button"
                  onClick={onRematchMultiplayer}
                  className="w-full py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm cursor-pointer"
                >
                  🔁 {lang === 'en' ? '1-Click Rematch' : 'Rewanż (1 kliknięcie)'}
                </button>
              )}
            </div>
          ) : isMultiplayer && !isHost ? (
            <div className="w-full py-2.5 px-3 rounded-xl bg-slate-900/90 border border-sky-500/35 text-sky-200 text-xs font-semibold flex items-center justify-center gap-2">
              <span className="animate-pulse">⏳</span>
              <span>
                {lang === 'en'
                  ? 'Waiting for Host decision (you may review charts or exit to menu)...'
                  : 'Oczekiwanie na decyzję Hosta (możesz obejrzeć statystyki lub wyjść do menu)...'}
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={handleCopyShareResult}
              className="py-2.5 rounded-xl bg-indigo-950/50 hover:bg-indigo-900/60 border border-indigo-400/50 text-indigo-200 text-xs font-semibold cursor-pointer"
            >
              {shareCopied
                ? lang === 'en'
                  ? '✅ Copied!'
                  : '✅ Skopiowano!'
                : lang === 'en'
                  ? '📋 Share Result'
                  : '📋 Kopiuj Wynik'}
            </button>
            <button
              type="button"
              onClick={handleDownloadSharePng}
              className="py-2.5 rounded-xl bg-purple-950/45 hover:bg-purple-900/60 border border-purple-400/45 text-purple-200 text-xs font-semibold cursor-pointer"
            >
              🖼️ {lang === 'en' ? 'Result Card PNG' : 'Karta PNG'}
            </button>
            <button
              type="button"
              onClick={onOpenLeaderboard}
              className="py-2.5 rounded-xl bg-[#1a2438] hover:bg-[#24324d] border border-amber-500/40 text-amber-300 text-xs font-semibold cursor-pointer"
            >
              {t('vic.leaderboard')}
            </button>
            <button
              type="button"
              onClick={onExitToMenu}
              className="py-2.5 rounded-xl bg-[#1a2438] hover:bg-[#24324d] border border-[#243044] text-slate-300 text-xs font-semibold cursor-pointer"
            >
              {t('vic.exitMenu')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

