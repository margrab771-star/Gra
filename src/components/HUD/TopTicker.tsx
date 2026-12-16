import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CORPORATION_LEVELS,
  GAME_CONFIG,
  GOVERNMENT_CONFIGS,
  SPEED_OPTIONS,
  formatBillionaireTargetLabel,
  formatCapitalRaceShort,
  isRanked1hMode,
} from '../../config/gameConfig';
import { computePlayerUtilityAndResourceBalance } from '../../engine/BalanceSystem';
import {
  canWinByMarketDomination,
  getCapitalRaceProgress,
  getCapitalRaceTarget,
  getOverallDominanceScore,
} from '../../engine/EconomyEngine';
import { getPlayerUnifiedResourceStock } from '../../engine/TransportSystem';
import type {
  GameSpeed,
  GameState,
  MarketCyclePhase,
  Player,
  ResourcePrice,
  ResourceType,
} from '../../engine/types';
import {
  formatCompactMoney,
  formatGameDate,
  formatMoney,
  formatPercent,
  formatTimeRemaining,
} from '../../utils/formatters';
import {
  localizeCorpLevel,
  localizeGovernment,
  localizeMarketCycleName,
  localizeMarketCyclePhase,
  localizeResourceName,
  localizeResourceUnit,
  localizeSecretGoal,
} from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import type { SyncHealthStatus } from '../../network/multiplayerManager';
import { AudioControl } from './AudioControl';
import { MiniChart } from './MiniChart';

interface TopTickerProps {
  gameState: GameState;
  currentPlayer: Player;
  isMultiplayer: boolean;
  isHost: boolean;
  mpSyncHealth?: SyncHealthStatus;
  performanceMode?: boolean;
  onTogglePerformanceMode?: () => void;
  showUtilityPopover: boolean;
  showTransportRoutes: boolean;
  pinnedResources: ResourceType[];
  onTogglePinResource: (res: ResourceType) => void;
  onToggleUtilityPopover: () => void;
  onToggleTransportRoutes: () => void;
  onOpenFullBalance: () => void;
  onOpenOffersModal: () => void;
  onOpenInfluenceModal?: () => void;
  onPlaceAuctionBid?: (auctionId: string, bidAmount: number) => void;
  onFocusPlot?: (plotId: string) => void;
  onOpenTutorial?: () => void;
  onSetSpeed: (speed: GameSpeed) => void;
  onRequestSpeed: (speed: GameSpeed) => void;
  onAcceptSpeedRequest: (speed: GameSpeed) => void;
  onDismissSpeedRequest: () => void;
  onStartSpeedVote?: (speed: GameSpeed) => void;
  onCastSpeedVote?: (voteId: string, vote: 'for' | 'against') => void;
  onInspectResource: (res: ResourcePrice) => void;
  onSaveGame: () => void;
  onOpenMenu: () => void;
}

const PHASE_BADGE_CLASS: Record<MarketCyclePhase, string> = {
  hossa: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  korekta: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  banka: 'bg-orange-500/20 text-orange-300 border-orange-500/50 animate-pulse',
  krach: 'bg-rose-500/20 text-rose-300 border-rose-500/50 animate-pulse',
};

export const TopTicker: React.FC<TopTickerProps> = React.memo(
  ({
    gameState,
    currentPlayer,
    isMultiplayer,
    isHost,
    mpSyncHealth = 'stable',
    performanceMode = false,
    onTogglePerformanceMode,
    showUtilityPopover,
    showTransportRoutes,
    pinnedResources,
    onTogglePinResource,
    onToggleUtilityPopover,
    onToggleTransportRoutes,
    onOpenFullBalance,
    onOpenOffersModal,
    onOpenInfluenceModal,
    onPlaceAuctionBid,
    onFocusPlot,
    onOpenTutorial,
    onSetSpeed,
    onRequestSpeed,
    onAcceptSpeedRequest,
    onDismissSpeedRequest,
    onStartSpeedVote,
    onCastSpeedVote,
    onInspectResource,
    onSaveGame,
    onOpenMenu,
  }) => {
    const { t, lang } = useI18n();
    const [showMarketModal, setShowMarketModal] = useState(false);
    const [showGoalsPopover, setShowGoalsPopover] = useState(false);
    const [showAuctionPopover, setShowAuctionPopover] = useState(false);
    const tickerScrollRef = useRef<HTMLDivElement | null>(null);
    const scrollTickerBy = (delta: number) => {
      tickerScrollRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
    };

    useEffect(() => {
      if (!showMarketModal && !showGoalsPopover && !showAuctionPopover) return;
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          if (showMarketModal) {
            e.stopPropagation();
            setShowMarketModal(false);
          } else if (showAuctionPopover) {
            setShowAuctionPopover(false);
          } else if (showGoalsPopover) {
            setShowGoalsPopover(false);
          }
        }
      };
      window.addEventListener('keydown', handleKeyDown, true);
      return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [showMarketModal, showGoalsPopover, showAuctionPopover]);

    const secretGoals = (currentPlayer.secretGoals ?? []).map((g) => localizeSecretGoal(g, lang));
    const doneGoalsCount = secretGoals.filter((g) => g.completed).length;
    const rawGovCfg = GOVERNMENT_CONFIGS[gameState.government?.currentGov ?? 'free_market'];
    const govCfg = { ...rawGovCfg, ...localizeGovernment(rawGovCfg, lang) };
    const liveAuction = gameState.liveAuction?.status === 'active' ? gameState.liveAuction : null;

    const isRanked1h = isRanked1hMode(gameState.settings.mode);
    const rankedWeekKey = gameState.rankedWeekKey ?? gameState.settings.rankedWeekKey;
    const showCountdown =
      (gameState.settings.mode === 'challenge1h' ||
        gameState.settings.mode === 'mp_fast' ||
        isRanked1h) &&
      !gameState.challengeCompleted;

    const canControlSpeed = !isMultiplayer || isHost;
    const eligibleHumanVotersCount = useMemo(
      () =>
        gameState.players.filter(
          (p) =>
            !p.isAI &&
            !p.isEliminated &&
            p.connectionStatus !== 'ai_takeover' &&
            p.connectionStatus !== 'disconnected'
        ).length,
      [gameState.players]
    );
    const corpTier = localizeCorpLevel(CORPORATION_LEVELS[currentPlayer.corporationLevel], lang);

    const pendingOffersCount = gameState.plotOffers.filter(
      (o) =>
        o.toPlayerId === currentPlayer.id &&
        (o.status === 'pending' || o.status === 'countered')
    ).length;

    const pendingB2BCount = gameState.contracts.filter(
      (c) =>
        (c.status === 'pending' || c.status === 'proposed') &&
        (c.responderId
          ? c.responderId === currentPlayer.id
          : c.proposerId !== currentPlayer.id && (c.sellerId === currentPlayer.id || c.buyerId === currentPlayer.id))
    ).length;

    const utilityReport = useMemo(
      () =>
        showUtilityPopover
          ? computePlayerUtilityAndResourceBalance(gameState, currentPlayer)
          : null,
      [showUtilityPopover, gameState, currentPlayer]
    );

    const elecBalance = Math.round(currentPlayer.electricityBalance);
    const waterBalance = Math.round(currentPlayer.waterBalance);
    const sewageBalance = Math.round(currentPlayer.sewageBalance ?? 0);
    const wasteBalance = Math.round(currentPlayer.wasteBalance ?? 0);
    const anyUtilityDeficit =
      elecBalance < 0 || waterBalance < 0 || sewageBalance < 0 || wasteBalance < 0;

    const domThreshold =
      gameState.settings.dominationThreshold ?? gameState.monopolyThreshold ?? 75;
    const isBillionaireRace = gameState.settings.victoryMode === 'billionaire';
    const dominationActive = canWinByMarketDomination(gameState);
    const capitalTarget = getCapitalRaceTarget(gameState);
    const capitalProgress = getCapitalRaceProgress(currentPlayer.netWorth, capitalTarget);
    const capitalProgressShort = formatCapitalRaceShort(currentPlayer.netWorth, lang);
    const capitalTargetLabel = formatBillionaireTargetLabel(capitalTarget, lang);
    const dominancePct = useMemo(
      () => getOverallDominanceScore(gameState, currentPlayer.id),
      [gameState, currentPlayer.id]
    );

    const tickerItems = useMemo(() => {
      const pinned = gameState.resourcePrices.filter((rp) => pinnedResources.includes(rp.type));
      const others = gameState.resourcePrices.filter((rp) => !pinnedResources.includes(rp.type));
      return [...pinned, ...others.slice(0, Math.max(0, 7 - pinned.length))];
    }, [gameState.resourcePrices, pinnedResources]);

    const renderUtilityCapsule = (compact = false) => {
      const slotMinW = compact ? '' : 'min-w-[26px] xl:min-w-[34px]';
      return (
        <button
          type="button"
          onClick={onToggleUtilityPopover}
          className={`inline-flex items-center flex-nowrap whitespace-nowrap tabular-nums ${
            compact
              ? 'gap-0.5 px-1 py-0.5 text-[9.5px]'
              : 'gap-0.5 px-1 xl:px-1.5 py-0.5 text-[10px] xl:text-[11px]'
          } rounded border font-mono shrink-0 transition-colors ${
            anyUtilityDeficit
              ? 'bg-rose-950/40 border-rose-500/45 text-rose-200 hover:border-rose-400'
              : 'bg-[#111827] border-[#243044] text-slate-200 hover:border-sky-400/60'
          }`}
          title={
            lang === 'en'
              ? 'Click to expand power, water, sewage, and waste balance'
              : 'Kliknij, aby rozwinąć szczegółowy bilans prądu, wody, ścieków i odpadów'
          }
        >
          <span
            className={`inline-block text-center tabular-nums whitespace-nowrap ${slotMinW} ${
              elecBalance >= 0 ? 'text-amber-300' : 'text-rose-400 font-bold'
            }`}
          >
            ⚡{elecBalance >= 0 ? `+${elecBalance}` : elecBalance}
          </span>
          <span className="text-slate-600">|</span>
          <span
            className={`inline-block text-center tabular-nums whitespace-nowrap ${slotMinW} ${
              waterBalance >= 0 ? 'text-sky-300' : 'text-rose-400 font-bold'
            }`}
          >
            💧{waterBalance >= 0 ? `+${waterBalance}` : waterBalance}
          </span>
          <span className="text-slate-600">|</span>
          <span
            className={`inline-block text-center tabular-nums whitespace-nowrap ${slotMinW} ${
              sewageBalance >= 0 ? 'text-teal-300' : 'text-rose-400 font-bold'
            }`}
          >
            🚰{sewageBalance >= 0 ? `+${sewageBalance}` : sewageBalance}
          </span>
          <span className="text-slate-600">|</span>
          <span
            className={`inline-block text-center tabular-nums whitespace-nowrap ${slotMinW} ${
              wasteBalance >= 0 ? 'text-lime-300' : 'text-rose-400 font-bold'
            }`}
          >
            🗑️{wasteBalance >= 0 ? `+${wasteBalance}` : wasteBalance}
          </span>
        </button>
      );
    };

    const renderSpeedControls = (compact = false) => {
      const speedLockedTooltip =
        lang === 'en'
          ? 'Speed is locked to 1× in Ranked 1h League (Read-Only Pause allowed)'
          : 'W Lidze 1h prędkość jest zablokowana na 1× (Pauza tylko do podglądu)';
      return (
        <div
          className="inline-flex items-center flex-nowrap bg-[#111827] border border-[#243044] rounded-md p-0.5 shrink-0 whitespace-nowrap"
          title={
            isRanked1h
              ? speedLockedTooltip
              : canControlSpeed
                ? lang === 'en'
                  ? 'Simulation speed'
                  : 'Prędkość symulacji'
                : lang === 'en'
                  ? 'Clock controlled by Host — click to request a speed change'
                  : 'Zegar kontrolowany przez Hosta — kliknięcie wysyła prośbę o zmianę tempa'
          }
        >
          {SPEED_OPTIONS.map((opt) => {
            const lockedOut = isRanked1h && opt.value !== 0 && opt.value !== 1;
            if (compact && lockedOut) return null;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={lockedOut}
                title={lockedOut ? speedLockedTooltip : undefined}
                onClick={() => {
                  if (lockedOut) return;
                  if (canControlSpeed) onSetSpeed(opt.value);
                  else onRequestSpeed(opt.value);
                }}
                className={`${
                  compact ? 'px-1 py-0.5 text-[10px]' : 'px-1 xl:px-1.5 2xl:px-2 py-0.5 text-[10px] xl:text-[11px]'
                } ${!compact && lockedOut ? 'hidden xl:inline-flex' : ''} rounded font-mono tabular-nums whitespace-nowrap transition-colors ${
                  lockedOut
                    ? 'text-slate-600 opacity-35 cursor-not-allowed'
                    : gameState.speed === opt.value
                      ? opt.value === 0
                        ? 'bg-rose-500/25 text-rose-300'
                        : 'bg-emerald-500/25 text-emerald-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.value === 0 ? '⏸' : opt.label}
              </button>
            );
          })}
          {isMultiplayer && eligibleHumanVotersCount > 2 && onStartSpeedVote && !gameState.speedVote && (
            <button
              type="button"
              onClick={() => onStartSpeedVote(gameState.speed === 0 ? 1 : 0)}
              className={`${
                compact ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[11px]'
              } rounded font-semibold bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 hover:bg-indigo-500/35 whitespace-nowrap transition-colors`}
              title={
                lang === 'en'
                  ? 'Call a 15s majority vote (pause / 1× resume)'
                  : 'Rozpisz 15-sekundowe głosowanie większościowe (pauza / wznowienie 1×)'
              }
            >
              🗳️
            </button>
          )}
        </div>
      );
    };

    const renderActionIconButtons = (compact = false, mobileRow1Only = false) => (
      <div className="inline-flex items-center flex-nowrap gap-0.5 xl:gap-1 shrink-0 whitespace-nowrap">
        {!mobileRow1Only && (
          <button
            type="button"
            onClick={onToggleTransportRoutes}
            className={`${compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-1 xl:px-1.5 py-0.5 xl:py-1 text-[11px] xl:text-xs'} rounded border transition-colors ${
              showTransportRoutes
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-300'
                : 'bg-[#111827] border-[#243044] text-slate-400 hover:text-slate-200'
            }`}
            title={
              lang === 'en'
                ? 'Toggle sea, air, and road supply routes on the map'
                : 'Pokaż / ukryj trasy morskie, lotnicze i drogowe na mapie'
            }
          >
            🛣️
          </button>
        )}

        {!mobileRow1Only && onOpenTutorial && (
          <button
            type="button"
            onClick={onOpenTutorial}
            className={`${compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-1 xl:px-1.5 py-0.5 xl:py-1 text-[11px] xl:text-xs'} rounded bg-[#111827] border border-[#243044] hover:border-amber-400 text-amber-300`}
            title={lang === 'en' ? 'Strategy Guide & Handbook' : 'Kompendium Zasad i Samouczek'}
          >
            🎓
          </button>
        )}

        {!mobileRow1Only && onTogglePerformanceMode && (
          <button
            type="button"
            onClick={onTogglePerformanceMode}
            className={`${compact ? 'px-1.5 py-0.5 text-[11px]' : 'hidden lg:inline-flex px-1 xl:px-1.5 py-0.5 xl:py-1 text-[11px] xl:text-xs'} rounded border transition-colors ${
              performanceMode
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                : 'bg-[#111827] border-[#243044] text-slate-400 hover:border-amber-400/60 hover:text-amber-200'
            }`}
            title={t('perf.toggleTitle')}
          >
            ⚡
          </button>
        )}

        <AudioControl compact={compact} showPercent={false} />

        <button
          type="button"
          onClick={onSaveGame}
          className={`${compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-1 xl:px-1.5 py-0.5 xl:py-1 text-[11px] xl:text-xs'} rounded bg-[#111827] border border-[#243044] hover:border-sky-400 text-slate-300`}
          title={
            isRanked1h
              ? lang === 'en'
                ? 'Ironman Autosave Status'
                : 'Status autozapisu Ironman'
              : lang === 'en'
                ? 'Save / Load match (Save slots)'
                : 'Zapisz / Wczytaj grę (Sloty zapisu)'
          }
        >
          💾
        </button>

        <button
          type="button"
          onClick={onOpenMenu}
          className={`${compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-1 xl:px-1.5 py-0.5 xl:py-1 text-[11px] xl:text-xs'} rounded bg-[#111827] border border-[#243044] hover:border-slate-400 text-slate-300`}
          title={lang === 'en' ? 'Main menu' : 'Menu główne'}
        >
          ☰
        </button>
      </div>
    );

    const renderAlertCapsules = (compact = false) => (
      <>
        {pendingB2BCount > 0 && (
          <button
            type="button"
            onClick={onOpenOffersModal}
            className={`${
              compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
            } rounded bg-emerald-500/20 border border-emerald-400/55 text-emerald-200 font-semibold font-mono tabular-nums whitespace-nowrap animate-pulse shrink-0`}
            title={
              lang === 'en'
                ? 'You have pending B2B contract offers needing your response'
                : 'Masz oczekujące oferty kontraktów B2B wymagające Twojej decyzji'
            }
          >
            🤝 {pendingB2BCount} B2B
          </button>
        )}

        {pendingOffersCount > 0 && (
          <button
            type="button"
            onClick={onOpenOffersModal}
            className={`${
              compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
            } rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 font-semibold font-mono tabular-nums whitespace-nowrap animate-pulse shrink-0`}
            title={
              lang === 'en'
                ? 'You have incoming plot buyout offers'
                : 'Masz oczekujące oferty wykupu działek'
            }
          >
            {compact
              ? `📩 ${pendingOffersCount}`
              : lang === 'en'
                ? `📩 ${pendingOffersCount} Offer${pendingOffersCount === 1 ? '' : 's'}`
                : `📩 ${pendingOffersCount} Ofert${pendingOffersCount === 1 ? 'a' : 'y'}`}
          </button>
        )}

        {secretGoals.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setShowAuctionPopover(false);
              setShowGoalsPopover((v) => !v);
            }}
            className={`${
              compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
            } rounded border font-semibold tabular-nums whitespace-nowrap shrink-0 transition-colors ${
              doneGoalsCount === secretGoals.length
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                : 'bg-[#111827] border-[#243044] hover:border-amber-400/60 text-amber-200'
            }`}
            title={
              lang === 'en'
                ? 'Secret Corporate Goals (hidden from rivals)'
                : 'Tajne Cele Osobiste (ukryte przed konkurencją)'
            }
          >
            {compact ? (
              `🎯${doneGoalsCount}/${secretGoals.length}`
            ) : (
              <>
                <span className="hidden xl:inline">
                  {lang === 'en' ? '🎯 Goals' : '🎯 Cele'} {doneGoalsCount}/{secretGoals.length}
                </span>
                <span className="xl:hidden">
                  🎯{doneGoalsCount}/{secretGoals.length}
                </span>
              </>
            )}
          </button>
        )}

        {liveAuction && (
          <button
            type="button"
            onClick={() => {
              setShowGoalsPopover(false);
              setShowAuctionPopover((v) => !v);
            }}
            className={`${
              compact ? 'px-1.5 py-0.5 text-[10px] min-w-[42px]' : 'px-2 py-0.5 text-[11px] min-w-[48px]'
            } rounded border font-mono tabular-nums whitespace-nowrap font-semibold shrink-0 transition-colors inline-flex items-center justify-center gap-1 ${
              showAuctionPopover
                ? 'bg-amber-500/30 border-amber-300 text-amber-100 shadow-[0_0_12px_rgba(245,158,11,0.45)]'
                : 'bg-amber-500/15 border-amber-400/60 hover:bg-amber-500/25 text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.3)] animate-pulse'
            }`}
            title={
              lang === 'en'
                ? `Live Bailiff Auction: ${liveAuction.title} — click to bid or locate on map`
                : `Licytacja na żywo: ${liveAuction.title} — kliknij, aby licytować lub zobaczyć działkę na mapie`
            }
          >
            <span>🔨</span>
            <span>{liveAuction.secondsRemaining}s</span>
          </button>
        )}
      </>
    );

    return (
      <header
        id="top-ticker"
        className="fixed top-0 inset-x-0 z-30 h-[116px] md:h-[80px] w-full max-w-full bg-[#0b0f17]/95 backdrop-blur-md shrink-0 overflow-visible flex flex-col select-none"
      >
        {/* Wersja mobilna (< 768px): Sztywny dwuwierszowy HUD bez zawijania */}
        <div className="md:hidden flex flex-col shrink-0">
          <div className="h-11 px-2 border-b border-[#1b2434] flex items-center justify-between flex-nowrap gap-1.5 min-w-0 overflow-hidden">
            <div className="flex items-center flex-nowrap gap-2 overflow-x-auto no-scrollbar flex-1 min-w-0">
              <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
                <span className="w-2 h-2 rounded-sm bg-emerald-400 shadow-[0_0_6px_#10b981]" />
                <span className="font-extrabold text-[11px] text-slate-100 tracking-tight">MD</span>
              </div>

              <div className="flex flex-col leading-[1.1] shrink-0 min-w-[56px]">
                <span className="text-[9px] text-slate-400 uppercase whitespace-nowrap">
                  {lang === 'en' ? 'Cash' : 'Gotówka'}
                </span>
                <span
                  className={`font-mono tabular-nums whitespace-nowrap text-[11px] font-semibold ${
                    currentPlayer.cash < 0 ? 'text-rose-400' : 'text-slate-100'
                  }`}
                >
                  {formatCompactMoney(currentPlayer.cash)}
                </span>
              </div>

              <div className="flex flex-col leading-[1.1] shrink-0 min-w-[56px]">
                <span className="text-[9px] text-slate-400 uppercase whitespace-nowrap">
                  {lang === 'en' ? 'Worth' : 'Wycena'}
                </span>
                <span className="font-mono tabular-nums whitespace-nowrap text-[11px] font-semibold text-amber-300">
                  {formatCompactMoney(currentPlayer.netWorth)}
                </span>
              </div>

              {isBillionaireRace ? (
                gameState.challengeCompleted ? (
                  <div
                    className="flex flex-col leading-[1.1] shrink-0 min-w-[100px]"
                    title={
                      lang === 'en'
                        ? `Target Reached (${capitalTargetLabel}) — Endless Mode Active`
                        : `Cel osiągnięty (${capitalTargetLabel}) — Tryb Endless aktywny`
                    }
                  >
                    <span className="text-[9px] text-emerald-300 uppercase whitespace-nowrap">
                      {lang === 'en' ? 'Race' : 'Wyścig'}
                    </span>
                    <span className="font-mono tabular-nums text-[10px] font-bold text-emerald-300 whitespace-nowrap">
                      {lang === 'en' ? '🏆 Target Reached' : '🏆 Cel osiągnięty'}
                    </span>
                  </div>
                ) : (
                  <div
                    className="flex flex-col leading-[1.1] shrink-0 min-w-[118px]"
                    title={
                      lang === 'en'
                        ? `Billionaire Race: ${formatMoney(currentPlayer.netWorth, 'en')} / ${capitalTargetLabel} (${capitalProgress.pct}%)`
                        : `Wyścig po Miliard: ${formatMoney(currentPlayer.netWorth, 'pl')} / ${capitalTargetLabel} (${capitalProgress.pct}%)`
                    }
                  >
                    <span className="text-[9px] text-amber-300/90 uppercase whitespace-nowrap">
                      {lang === 'en' ? 'Race' : 'Wyścig'}
                    </span>
                    <span className="font-mono tabular-nums text-[10px] font-semibold text-amber-200 whitespace-nowrap">
                      💰 {capitalProgressShort} / {capitalTargetLabel} ({capitalProgress.pct}%)
                    </span>
                    <div className="mt-0.5 h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-yellow-300 transition-all duration-300"
                        style={{ width: `${capitalProgress.pct}%` }}
                      />
                    </div>
                  </div>
                )
              ) : !dominationActive ? (
                <div
                  className="flex flex-col leading-[1.1] shrink-0 min-w-[60px]"
                  title={
                    lang === 'en'
                      ? 'Solo mode (0 rivals): Domination win is off — Billionaire Race / Challenge 1h / Endless active'
                      : 'Tryb Solo (0 rywali): wygrana przez Dominację wyłączona — aktywny Wyścig po Miliard / Wyzwanie 1h / Tryb Wolny'
                  }
                >
                  <span className="text-[9px] text-slate-400 uppercase whitespace-nowrap">
                    {lang === 'en' ? 'Mode' : 'Tryb'}
                  </span>
                  <span className="font-mono text-[10px] font-semibold text-emerald-300 whitespace-nowrap">
                    🗺️ Solo
                  </span>
                </div>
              ) : (
                <div className="flex flex-col leading-[1.1] shrink-0 min-w-[66px]">
                  <span className="text-[9px] text-slate-400 uppercase whitespace-nowrap">
                    {lang === 'en' ? 'Dom.' : 'Dominacja'}
                  </span>
                  <span className="font-mono tabular-nums whitespace-nowrap text-[11px] font-semibold text-sky-300">
                    👑 {dominancePct}%/{domThreshold}%
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center flex-nowrap gap-1 shrink-0">
              {showCountdown && (
                <span className="px-1 py-0.5 rounded bg-[#111827] border border-[#243044] font-mono tabular-nums whitespace-nowrap min-w-[46px] text-center text-[10px] text-amber-300">
                  ⏱{formatTimeRemaining(gameState.challengeTimeRemaining)}
                </span>
              )}
              {renderActionIconButtons(true, true)}
            </div>
          </div>

          <div className="h-9 px-2 bg-[#0a0e16] border-b border-[#161f30] flex flex-nowrap items-center justify-between gap-1.5 min-w-0 overflow-hidden">
            <div className="flex items-center flex-nowrap gap-1 overflow-x-auto no-scrollbar flex-1 min-w-0">
              {renderUtilityCapsule(true)}
              {renderAlertCapsules(true)}
              {onOpenTutorial && (
                <button
                  type="button"
                  onClick={onOpenTutorial}
                  className="px-1.5 py-0.5 text-[10px] rounded bg-[#111827] border border-[#243044] text-amber-300 shrink-0"
                  title={lang === 'en' ? 'Guide' : 'Przewodnik'}
                >
                  🎓
                </button>
              )}
              {onTogglePerformanceMode && (
                <button
                  type="button"
                  onClick={onTogglePerformanceMode}
                  className={`px-1.5 py-0.5 text-[10px] rounded border shrink-0 ${
                    performanceMode
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                      : 'bg-[#111827] border-[#243044] text-slate-400'
                  }`}
                  title={t('perf.toggleTitle')}
                >
                  ⚡
                </button>
              )}
            </div>
            <div className="flex items-center flex-nowrap gap-1 shrink-0">
              <span className="font-mono tabular-nums whitespace-nowrap min-w-[66px] text-center text-[10px] text-slate-300 px-1 py-0.5 rounded bg-[#111827] border border-[#243044]">
                {formatGameDate(gameState.time)}
              </span>
              {renderSpeedControls(true)}
            </div>
          </div>
        </div>

        {/* Wersja desktopowa i tabletowa (>= 768px): Sztywna wysokość 44px, zero zawijania i zero drgań */}
        <div className="hidden md:flex h-11 flex-nowrap items-center justify-between gap-1 lg:gap-1.5 px-1.5 lg:px-2.5 border-b border-[#1b2434] min-w-0 overflow-x-auto no-scrollbar shrink-0">
          {/* Grupa lewa + środkowa: Logo, finanse, cel i media w przewijanym pasie w razie wąskiego okna */}
          <div className="flex items-center flex-nowrap gap-1.5 xl:gap-2 flex-1 min-w-0 overflow-x-auto no-scrollbar">
            <div className="flex items-center flex-nowrap gap-1.5 shrink-0 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 shadow-[0_0_8px_#10b981]" />
              <span className="font-bold tracking-tight text-xs 2xl:text-sm text-slate-100 hidden 2xl:inline">
                {GAME_CONFIG.title.toUpperCase()}
              </span>
              <span className="font-extrabold tracking-tight text-xs text-slate-100 2xl:hidden">
                MD
              </span>
              <span
                className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-300 hidden 2xl:inline shrink-0 whitespace-nowrap"
                title={`${corpTier.name} — ${corpTier.description}`}
              >
                {lang === 'en' ? `Lvl.${corpTier.level}` : `Poz.${corpTier.level}`}
              </span>
            </div>

            <div className="flex items-center flex-nowrap gap-1.5 xl:gap-2 text-[11px] 2xl:text-xs shrink-0">
              <div
                className="flex flex-col leading-[1.1] shrink-0 min-w-[50px] xl:min-w-[56px]"
                title={lang === 'en' ? 'Available liquid cash' : 'Dostępna gotówka'}
              >
                <span className="text-[9px] 2xl:text-[10px] text-slate-400 uppercase whitespace-nowrap">
                  {lang === 'en' ? 'Cash' : 'Gotówka'}
                </span>
                <span
                  className={`font-mono tabular-nums whitespace-nowrap font-semibold ${
                    currentPlayer.cash < 0 ? 'text-rose-400' : 'text-slate-100'
                  }`}
                >
                  {formatCompactMoney(currentPlayer.cash)}
                </span>
              </div>

              <div
                className="flex flex-col leading-[1.1] shrink-0 min-w-[54px] xl:min-w-[64px]"
                title={lang === 'en' ? 'Net cash flow per minute' : 'Przepływ pieniężny netto na minutę'}
              >
                <span className="text-[9px] 2xl:text-[10px] text-slate-400 uppercase whitespace-nowrap">
                  <span className="hidden xl:inline">Cash Flow/m</span>
                  <span className="xl:hidden">CF/m</span>
                </span>
                <span
                  className={`font-mono tabular-nums whitespace-nowrap font-semibold ${
                    currentPlayer.cashFlowPerMin >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {currentPlayer.cashFlowPerMin >= 0 ? '+' : ''}
                  {formatCompactMoney(currentPlayer.cashFlowPerMin)}
                </span>
              </div>

              <div
                className="flex flex-col leading-[1.1] shrink-0 min-w-[52px] xl:min-w-[60px]"
                title={lang === 'en' ? 'Corporate net worth valuation' : 'Wycena netto imperium'}
              >
                <span className="text-[9px] 2xl:text-[10px] text-slate-400 uppercase whitespace-nowrap">
                  <span className="hidden xl:inline">{lang === 'en' ? 'Net Worth' : 'Wycena Netto'}</span>
                  <span className="xl:hidden">{lang === 'en' ? 'Worth' : 'Wycena'}</span>
                </span>
                <span className="font-mono tabular-nums whitespace-nowrap font-semibold text-amber-300">
                  {formatCompactMoney(currentPlayer.netWorth)}
                </span>
              </div>

              {isBillionaireRace ? (
                gameState.challengeCompleted ? (
                  <div
                    className="flex flex-col leading-[1.1] shrink-0 min-w-[112px]"
                    title={
                      lang === 'en'
                        ? `Capital Target Reached (${capitalTargetLabel}) — Endless Mode Active`
                        : `Cel osiągnięty (${capitalTargetLabel}) — Tryb Endless aktywny`
                    }
                  >
                    <span className="text-[9px] 2xl:text-[10px] text-emerald-300 uppercase font-semibold whitespace-nowrap">
                      {lang === 'en' ? 'Billionaire Race' : 'Wyścig po Miliard'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-500/45 font-mono tabular-nums font-bold text-emerald-300 whitespace-nowrap text-[10px] xl:text-[11px]">
                      {lang === 'en' ? '🏆 Target Reached' : '🏆 Cel osiągnięty'}
                    </span>
                  </div>
                ) : (
                  <div
                    className="flex flex-col leading-[1.1] shrink-0 min-w-[138px]"
                    title={
                      lang === 'en'
                        ? `Billionaire Race: ${formatMoney(currentPlayer.netWorth, 'en')} / ${capitalTargetLabel} (${capitalProgress.pct}%)`
                        : `Wyścig po Miliard: ${formatMoney(currentPlayer.netWorth, 'pl')} / ${capitalTargetLabel} (${capitalProgress.pct}%)`
                    }
                  >
                    <span className="text-[9px] 2xl:text-[10px] text-amber-300/90 uppercase font-semibold whitespace-nowrap">
                      {lang === 'en' ? 'Billionaire Race' : 'Wyścig po Miliard'}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-amber-200 whitespace-nowrap text-[10px] xl:text-[11px] 2xl:text-xs">
                      💰 {capitalProgressShort} / {capitalTargetLabel} ({capitalProgress.pct}%)
                    </span>
                    <div className="mt-0.5 h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-yellow-300 transition-all duration-300"
                        style={{ width: `${capitalProgress.pct}%` }}
                      />
                    </div>
                  </div>
                )
              ) : isRanked1h ? (
                <div
                  className="flex flex-col leading-[1.1] shrink-0"
                  title={
                    lang === 'en'
                      ? `1h Hardcore League (${rankedWeekKey ?? ''}) — Hard, 1× locked, self-sufficient (no market imports), Ironman`
                      : `Liga 1h Hardcore (${rankedWeekKey ?? ''}) — Trudny, blokada 1×, własna produkcja (bez zakupów z rynku), Ironman`
                  }
                >
                  <span className="text-[9px] 2xl:text-[10px] text-amber-300/90 uppercase font-semibold whitespace-nowrap">
                    {lang === 'en' ? 'Ranked 1h' : 'Liga 1h'}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/55 text-amber-200 font-mono text-[10px] font-bold whitespace-nowrap">
                    <span className="hidden xl:inline">🏆 {rankedWeekKey ?? 'LIGA 1H'}</span>
                    <span className="xl:hidden">
                      🏆 {rankedWeekKey?.split('-').pop() ?? '1H'}
                    </span>
                  </span>
                </div>
              ) : !dominationActive ? (
                <div
                  className="flex flex-col leading-[1.1] shrink-0 min-w-[56px]"
                  title={
                    lang === 'en'
                      ? 'Solo mode (0 rivals): Domination win disabled — Billionaire Race / Challenge 1h / Endless active'
                      : 'Tryb Solo (0 rywali): wygrana przez Dominację wyłączona — aktywny Wyścig po Miliard / Wyzwanie 1h / Tryb Wolny'
                  }
                >
                  <span className="text-[9px] 2xl:text-[10px] text-slate-400 uppercase whitespace-nowrap">
                    {lang === 'en' ? 'Mode' : 'Tryb'}
                  </span>
                  <span className="font-mono font-semibold text-emerald-300 whitespace-nowrap">
                    🗺️ {gameState.settings.mode === 'challenge1h' ? 'Solo 1h' : lang === 'en' ? 'Solo' : 'Gra Solo'}
                  </span>
                </div>
              ) : (
                <div
                  className="flex flex-col leading-[1.1] shrink-0 min-w-[74px]"
                  title={
                    lang === 'en'
                      ? `Current market domination vs configured target (${domThreshold}%)`
                      : `Aktualny wskaźnik Dominacji Rynkowej względem ustawionego celu (${domThreshold}%)`
                  }
                >
                  <span className="text-[9px] 2xl:text-[10px] text-slate-400 uppercase whitespace-nowrap">
                    {lang === 'en' ? 'Domination' : 'Dominacja'}
                  </span>
                  <span className="font-mono tabular-nums whitespace-nowrap font-semibold text-sky-300">
                    👑 {dominancePct}%/{domThreshold}%
                  </span>
                </div>
              )}

              <div
                className="hidden 2xl:flex flex-col leading-[1.1] shrink-0 min-w-[82px]"
                title={
                  lang === 'en'
                    ? 'Voter approval & skilled labor availability'
                    : 'Nastroje wyborców oraz podaż wykwalifikowanych kadr'
                }
              >
                <span className="text-[10px] text-slate-400 uppercase whitespace-nowrap">
                  {lang === 'en' ? 'Approval / Labor' : 'Poparcie / Kadry'}
                </span>
                <span className="font-mono tabular-nums whitespace-nowrap text-slate-200">
                  {Math.round(currentPlayer.influence.voterApproval)}% · {100 - gameState.laborShortageIndex}%
                </span>
              </div>
            </div>

            <div className="hidden lg:block w-px h-5 bg-[#1e293b] shrink-0" />

            <div className="flex items-center flex-nowrap gap-1 shrink-0">
              {renderUtilityCapsule(false)}
              {renderAlertCapsules(false)}

              <button
                type="button"
                onClick={onOpenInfluenceModal}
                className="hidden 2xl:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#111827] border border-[#243044] hover:border-amber-400/50 text-[11px] text-slate-200 shrink-0 whitespace-nowrap"
                title={`${govCfg.name}: ${govCfg.summary}`}
              >
                <span>{govCfg.badge}</span>
                <span className="max-w-[82px] truncate">
                  {govCfg.name.replace('Rząd ', '').replace(' Cabinet', '')}
                </span>
              </button>

              {gameState.settings.weeklyChallengeId && (
                <span
                  className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 font-mono text-[10px] shrink-0 whitespace-nowrap"
                  title={
                    lang === 'en'
                      ? `Weekly Challenge ${gameState.settings.weeklyChallengeId} — target: ${formatCompactMoney(gameState.settings.weeklyTargetNetWorth ?? 0)} by year ${gameState.settings.weeklyMaxYear ?? 2035}`
                      : `Wyzwanie Tygodnia ${gameState.settings.weeklyChallengeId} — cel: ${formatCompactMoney(gameState.settings.weeklyTargetNetWorth ?? 0)} do roku ${gameState.settings.weeklyMaxYear ?? 2035}`
                  }
                >
                  🏆 {gameState.settings.weeklyChallengeId}
                </span>
              )}
            </div>
          </div>

          {/* Grupa prawa przypięta: Status MP + Zegar + Prędkość + Narzędzia */}
          <div className="flex items-center flex-nowrap gap-1 lg:gap-1.5 shrink-0">
            {isMultiplayer && (
              <>
                <div
                  className={`flex items-center flex-nowrap gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono tabular-nums whitespace-nowrap shrink-0 ${
                    mpSyncHealth === 'slow_host'
                      ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                      : 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                  }`}
                  title={
                    mpSyncHealth === 'slow_host'
                      ? t('mp.syncSlowHost', { tick: gameState.time.tick })
                      : t('mp.syncStable', { tick: gameState.time.tick })
                  }
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      mpSyncHealth === 'slow_host'
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-emerald-400 animate-ping'
                    }`}
                  />
                  <span>{mpSyncHealth === 'slow_host' ? 'SYNC~' : 'SYNC'}</span>
                  <span className="hidden lg:inline text-slate-400 min-w-[34px]">#{gameState.time.tick}</span>
                </div>

                <div className="hidden 2xl:flex items-center flex-nowrap gap-1.5 px-2 py-0.5 rounded bg-[#111827] border border-[#243044] shrink-0">
                  {gameState.players.slice(0, 8).map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center gap-1 text-[11px] whitespace-nowrap"
                      title={`${p.companyName} (${p.connectionStatus})`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          p.isEliminated
                            ? 'bg-slate-600'
                            : p.connectionStatus === 'disconnected'
                              ? 'bg-rose-500 animate-pulse'
                              : p.connectionStatus === 'ai_takeover'
                                ? 'bg-amber-400'
                                : 'bg-emerald-400'
                        }`}
                      />
                      <span className="text-slate-300 max-w-[60px] truncate">{p.name}</span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {showCountdown && (
              <div
                className={`px-1 xl:px-1.5 py-0.5 rounded font-mono tabular-nums whitespace-nowrap min-w-[54px] xl:min-w-[64px] text-center text-[10px] xl:text-[11px] border shrink-0 ${
                  gameState.challengeTimeRemaining < 300
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300 animate-pulse'
                    : 'bg-[#111827] border-[#243044] text-amber-300'
                }`}
                title={lang === 'en' ? 'Remaining challenge time' : 'Pozostały czas wyzwania'}
              >
                ⏱ {formatTimeRemaining(gameState.challengeTimeRemaining)}
              </div>
            )}

            <div className="font-mono tabular-nums whitespace-nowrap min-w-[58px] lg:min-w-[68px] xl:min-w-[78px] 2xl:min-w-[84px] text-center text-[10px] xl:text-[11px] 2xl:text-xs text-slate-300 px-1 xl:px-1.5 2xl:px-2 py-0.5 rounded bg-[#111827] border border-[#243044] shrink-0">
              {formatGameDate(gameState.time)}
            </div>

            {renderSpeedControls(false)}
            {renderActionIconButtons(false)}
          </div>
        </div>

        {/* Drugi rząd: Pasek giełdowy ze sztywną wysokością h-9 (36px) */}
        <div className="h-9 px-2 lg:px-3 border-b border-[#243044] flex flex-nowrap items-center gap-1.5 bg-[#0e1420] min-w-0 shrink-0 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowMarketModal((v) => !v)}
            className={`h-7 flex items-center px-2 sm:px-2.5 rounded border text-[10px] sm:text-[11px] font-semibold shrink-0 whitespace-nowrap transition-colors ${
              showMarketModal
                ? 'bg-sky-600/35 border-sky-400 text-white'
                : 'bg-sky-950/60 hover:bg-sky-900/70 border-sky-500/45 text-sky-200'
            }`}
            title={
              lang === 'en'
                ? 'Open/close full commodities table, market cycles, and pinned ticker quotes'
                : 'Otwórz lub zamknij pełną tabelę wszystkich surowców, cykle koniunkturalne i przypnij ulubione'
            }
          >
            <span className="hidden lg:inline">
              {lang === 'en' ? '📈 Full Market & Indexes' : '📈 Pełny Rynek & Indeksy'}
            </span>
            <span className="lg:hidden">{lang === 'en' ? '📈 Market' : '📈 Rynek'}</span>
          </button>

          <button
            type="button"
            onClick={() => scrollTickerBy(-220)}
            aria-label={lang === 'en' ? 'Scroll ticker left' : 'Przewiń giełdę w lewo'}
            className="hidden sm:flex h-6 w-5 items-center justify-center rounded bg-[#131b2b] hover:bg-[#1e293b] border border-[#243044] text-slate-300 text-[10px] shrink-0"
          >
            ‹
          </button>

          <div
            ref={tickerScrollRef}
            className="flex items-center flex-nowrap gap-1.5 overflow-x-auto no-scrollbar flex-1 min-w-0"
          >
            {tickerItems.map((rp) => {
              const isUp = rp.changePercent >= 0;
              const rName = localizeResourceName(rp.type, rp.name, lang);
              return (
                <button
                  key={rp.type}
                  type="button"
                  onClick={() => onInspectResource(rp)}
                  className="h-7 flex items-center flex-nowrap gap-1 xl:gap-1.5 px-1.5 xl:px-2 rounded bg-[#131b2b] hover:bg-[#1a2438] border border-[#212d42] transition-colors shrink-0 whitespace-nowrap text-left"
                  title={
                    lang === 'en'
                      ? `Click to open candlestick chart: ${rName}`
                      : `Kliknij, aby otworzyć wykres świecowy: ${rName}`
                  }
                >
                  <span className="text-xs shrink-0">{rp.emoji}</span>
                  <span className="text-[11px] font-medium text-slate-300 whitespace-nowrap">{rName}</span>
                  <span className="font-mono tabular-nums whitespace-nowrap min-w-[48px] xl:min-w-[54px] text-right text-[11px] font-semibold text-slate-100">
                    {formatMoney(rp.price)}
                  </span>
                  <span
                    className={`font-mono tabular-nums whitespace-nowrap min-w-[42px] xl:min-w-[46px] text-right text-[10px] ${
                      isUp ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPercent(rp.changePercent)}
                  </span>
                  <div className="hidden 2xl:block shrink-0">
                    <MiniChart data={rp.history.slice(-12)} width={36} height={14} positive={isUp} />
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => scrollTickerBy(220)}
            aria-label={lang === 'en' ? 'Scroll ticker right' : 'Przewiń giełdę w prawo'}
            className="hidden sm:flex h-6 w-5 items-center justify-center rounded bg-[#131b2b] hover:bg-[#1e293b] border border-[#243044] text-slate-300 text-[10px] shrink-0"
          >
            ›
          </button>
        </div>

        {/* Pływająca warstwa banerów i kart pod nagłówkiem — NIGDY nie rozpycha układu ani Canvasa */}
        <div className="absolute top-full left-0 right-0 z-40 pointer-events-none flex flex-col items-center gap-1.5 pt-1.5 px-2 sm:px-3">

        {/* Pasek Pauzy Tylko-Do-Odczytu w Lidze 1h */}
        {isRanked1h && gameState.speed === 0 && !gameState.challengeCompleted && (
          <div className="pointer-events-auto max-w-[660px] rounded-xl px-3.5 py-1.5 bg-amber-950/95 border border-amber-400/65 text-amber-100 text-xs shadow-2xl backdrop-blur-md flex flex-wrap items-center justify-center gap-2">
            <span>
              {lang === 'en' ? (
                <>
                  ⏸ <strong>READ-ONLY PAUSE (Ranked 1h):</strong> Clock stopped for map inspection — resume <strong>1×</strong> to build, buy, or trade.
                </>
              ) : (
                <>
                  ⏸ <strong>PAUZA — TYLKO DO ODCZYTU (Liga 1h):</strong> Zegar wstrzymany do podglądu mapy — wznów <strong>1×</strong>, aby budować lub handlować.
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => onSetSpeed(1)}
              className="px-2.5 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px]"
            >
              ▶ {lang === 'en' ? 'Resume 1×' : 'Wznów 1×'}
            </button>
          </div>
        )}

        {/* Ostrzeżenie komornicze */}
        {(currentPlayer.insolvencyGraceTicks ?? 0) > 0 && (
          <div className="pointer-events-auto w-full max-w-[960px] rounded-xl px-3.5 py-1.5 bg-rose-950/92 border border-rose-500/60 text-rose-200 text-xs shadow-2xl backdrop-blur-md flex items-center justify-between gap-2 animate-pulse">
            <span>
              {lang === 'en' ? (
                <>
                  🔨 <strong>FINAL BAILIFF NOTICE!</strong> In{' '}
                  <strong className="font-mono tabular-nums">{currentPlayer.insolvencyGraceTicks} ticks</strong> bailiffs will auction your top assets! Cover negative balance or sell holdings.
                </>
              ) : (
                <>
                  🔨 <strong>OSTATECZNE WEZWANIE KOMORNICZE!</strong> Za{' '}
                  <strong className="font-mono tabular-nums">{currentPlayer.insolvencyGraceTicks} cykli</strong> komornik
                  zlicytuje Twój najcenniejszy majątek! Spłać ujemne saldo lub sprzedaj aktywa.
                </>
              )}
            </span>
          </div>
        )}

        {/* Pływająca karta 30-sekundowej Licytacji Komorniczej Na Żywo */}
        {showAuctionPopover && liveAuction && (
          <div className="pointer-events-auto self-start md:ml-72 w-[345px] max-w-[calc(100vw-24px)] rounded-xl bg-[#0e1522]/98 border border-amber-400/65 shadow-2xl backdrop-blur-md p-3.5 space-y-2.5 animate-fadeIn">
            <div className="flex items-start justify-between gap-2 border-b border-[#243044] pb-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-mono text-[10px] font-extrabold uppercase">
                    🔨 {lang === 'en' ? 'AUCTION' : 'LICYTACJA'} · {liveAuction.secondsRemaining}s
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    ({liveAuction.gridX}, {liveAuction.gridY})
                  </span>
                </div>
                <div className="font-bold text-sm text-white mt-1 truncate">{liveAuction.title}</div>
              </div>
              <button
                type="button"
                onClick={() => setShowAuctionPopover(false)}
                className="text-slate-400 hover:text-white text-xs shrink-0"
              >
                ✕
              </button>
            </div>

            {liveAuction.description && (
              <div className="text-[11px] text-slate-300 leading-snug">{liveAuction.description}</div>
            )}

            <div className="p-2.5 rounded-lg bg-[#131b2b] border border-[#243044] flex items-center justify-between gap-2 text-xs">
              <div>
                <div className="text-[10px] text-slate-400 uppercase">
                  {lang === 'en' ? 'Current bid' : 'Aktualna oferta'}
                </div>
                <div className="font-mono font-bold text-emerald-300 text-sm">
                  {formatMoney(liveAuction.currentBid)}
                </div>
              </div>
              <div className="text-right min-w-0">
                <div className="text-[10px] text-slate-400 uppercase">
                  {lang === 'en' ? 'Leading' : 'Prowadzi'}
                </div>
                <div className="font-semibold text-amber-200 truncate max-w-[140px]">
                  {liveAuction.highestBidderName ?? (lang === 'en' ? 'Starting bid' : 'Cena wywoławcza')}
                </div>
              </div>
            </div>

            {onPlaceAuctionBid && (() => {
              const step1 = Math.max(25_000, liveAuction.minIncrement || 25_000);
              const options =
                liveAuction.bidsCount === 0
                  ? [
                      { bidAmt: liveAuction.startingBid, label: formatCompactMoney(liveAuction.startingBid) },
                      { bidAmt: liveAuction.startingBid + step1, label: `+${formatCompactMoney(step1)}` },
                      { bidAmt: liveAuction.startingBid + step1 * 2, label: `+${formatCompactMoney(step1 * 2)}` },
                    ]
                  : [
                      { bidAmt: liveAuction.currentBid + step1, label: `+${formatCompactMoney(step1)}` },
                      { bidAmt: liveAuction.currentBid + step1 * 2, label: `+${formatCompactMoney(step1 * 2)}` },
                      { bidAmt: liveAuction.currentBid + step1 * 4, label: `+${formatCompactMoney(step1 * 4)}` },
                    ];
              return (
                <div className="grid grid-cols-3 gap-1.5">
                  {options.map((opt) => (
                    <button
                      key={opt.bidAmt}
                      type="button"
                      disabled={currentPlayer.cash < opt.bidAmt}
                      onClick={() => onPlaceAuctionBid(liveAuction.id, opt.bidAmt)}
                      className="py-1.5 px-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-mono font-bold text-xs transition-colors"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              );
            })()}

            {onFocusPlot && (
              <button
                type="button"
                onClick={() => {
                  onFocusPlot(liveAuction.plotId);
                  setShowAuctionPopover(false);
                }}
                className="w-full py-1.5 px-3 rounded-lg bg-[#182235] hover:bg-[#22314a] border border-sky-500/45 text-sky-200 text-xs font-semibold transition-colors"
              >
                {lang === 'en' ? '📍 Show on map' : '📍 Pokaż na mapie'}
              </button>
            )}
          </div>
        )}

        {/* Popover Tajnych Celów Osobistych */}
        {showGoalsPopover && secretGoals.length > 0 && (
          <div className="pointer-events-auto self-start md:ml-72 w-[340px] max-w-[calc(100vw-24px)] rounded-xl bg-[#0e1522]/98 border border-amber-500/50 shadow-2xl backdrop-blur-md p-3.5 space-y-2.5 animate-fadeIn">
            <div className="flex items-center justify-between border-b border-[#243044] pb-2">
              <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                {lang === 'en' ? '🎯 Your Secret Personal Goals' : '🎯 Twoje Tajne Cele Osobiste'}
              </span>
              <button
                type="button"
                onClick={() => setShowGoalsPopover(false)}
                className="text-slate-400 hover:text-white text-xs"
              >
                ✕
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {secretGoals.map((goal) => {
                const pct = goal.completed
                  ? 100
                  : Math.min(100, Math.round((goal.currentValue / Math.max(1, goal.targetValue)) * 100));
                return (
                  <div
                    key={goal.id}
                    className={`p-2.5 rounded-lg border ${
                      goal.completed
                        ? 'bg-emerald-950/35 border-emerald-500/50'
                        : 'bg-[#131b2b] border-[#243044]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-100">
                        {goal.completed ? '✅' : '🕵️'} {goal.title}
                      </span>
                      <span className="font-mono text-[10px] text-amber-300 shrink-0">
                        +{formatCompactMoney(goal.rewardCash)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{goal.description}</div>
                    <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-slate-300">
                      <span>
                        {goal.currentValue}/{goal.targetValue} {goal.unitLabel} ({pct}%)
                      </span>
                      {goal.completed && (
                        <span className="text-emerald-300">{lang === 'en' ? 'COMPLETED!' : 'UKOŃCZONO!'}</span>
                      )}
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#090d14] overflow-hidden mt-1">
                      <div
                        className={`h-full ${goal.completed ? 'bg-emerald-400' : 'bg-amber-400'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="text-[10px] text-slate-400">
              {lang === 'en'
                ? 'Rivals cannot see your secret goals until you complete them in the Capital Herald!'
                : 'Rywale nie znają Twoich celów aż do momentu ich zrealizowania w Gazecie!'}
            </div>
          </div>
        )}

        {/* Rozwijany popover bilansu prądu, wody, ścieków i odpadów */}
        {showUtilityPopover && utilityReport && (
          <div className="pointer-events-auto w-full max-w-[1120px] max-h-[70dvh] overflow-y-auto p-3 rounded-xl bg-[#0e1522]/98 border border-sky-500/45 shadow-2xl backdrop-blur-md text-xs space-y-2">
            <div className="flex items-center justify-between gap-2 border-b border-[#1e293b] pb-1.5">
              <div className="font-semibold text-slate-100">
                {lang === 'en'
                  ? 'Real-Time Network & Municipal Utilities Balance'
                  : 'Bilans Mediów Sieciowych i Komunalnych (Czas Rzeczywisty)'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onToggleUtilityPopover();
                    onOpenFullBalance();
                  }}
                  className="px-2 py-0.5 rounded bg-sky-600/25 hover:bg-sky-600/40 border border-sky-400/40 text-sky-200 font-medium"
                >
                  {lang === 'en' ? 'Full Resource Balance →' : 'Pełny Bilans Zasobów →'}
                </button>
                <button
                  type="button"
                  onClick={onToggleUtilityPopover}
                  className="text-slate-400 hover:text-white px-1"
                >
                  ✕
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
              <div className="p-2 rounded-lg bg-[#0b0f17] border border-[#243044] space-y-1">
                <div className="flex justify-between font-semibold">
                  <span className="text-amber-300">
                    ⚡ {lang === 'en' ? 'Power' : 'Prąd'} ({lang === 'en' ? 'Coverage' : 'Pokrycie'}{' '}
                    {Math.round(utilityReport.electricityCoverageRatio * 100)}%)
                  </span>
                  <span className={`font-mono ${utilityReport.electricityNet >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {utilityReport.electricityNet >= 0 ? '+' : ''}
                    {utilityReport.electricityNet} MW
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>{lang === 'en' ? 'Supply / Draw:' : 'Podaż / Pobór:'}</span>
                  <span className="font-mono text-slate-200">
                    +{utilityReport.electricityProduced} / -{utilityReport.electricityConsumed} MW
                  </span>
                </div>
                {utilityReport.electricityCoverageRatio < 0.99 && (
                  <div className="text-[10px] text-rose-300">
                    {utilityReport.electricityCoverageRatio < 0.2
                      ? lang === 'en'
                        ? '⛔ BLACKOUT <20%: plants halted at 0%!'
                        : '⛔ PARALIŻ <20%: zakłady stoją na 0%!'
                      : lang === 'en'
                        ? '⚠️ Power deficit sharply cuts factory output.'
                        : '⚠️ Deficyt ostro tnie wydajność zakładów.'}
                  </div>
                )}
              </div>

              <div className="p-2 rounded-lg bg-[#0b0f17] border border-[#243044] space-y-1">
                <div className="flex justify-between font-semibold">
                  <span className="text-sky-300">
                    💧 {lang === 'en' ? 'Water' : 'Woda'} ({lang === 'en' ? 'Coverage' : 'Pokrycie'}{' '}
                    {Math.round(utilityReport.waterCoverageRatio * 100)}%)
                  </span>
                  <span className={`font-mono ${utilityReport.waterNet >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {utilityReport.waterNet >= 0 ? '+' : ''}
                    {utilityReport.waterNet} m³
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>{lang === 'en' ? 'Intakes / Draw:' : 'Ujęcia / Zużycie:'}</span>
                  <span className="font-mono text-slate-200">
                    +{utilityReport.waterProduced} / -{utilityReport.waterConsumed} m³
                  </span>
                </div>
                {utilityReport.waterCoverageRatio < 0.99 && (
                  <div className="text-[10px] text-rose-300">
                    {utilityReport.waterCoverageRatio < 0.2
                      ? lang === 'en'
                        ? '⛔ WATER OUTAGE <20%: production halted!'
                        : '⛔ PARALIŻ WODNY <20%: produkcja stoi!'
                      : lang === 'en'
                        ? '⚠️ Water shortages lower efficiency.'
                        : '⚠️ Braki wody obniżają wydajność.'}
                  </div>
                )}
              </div>

              <div className="p-2 rounded-lg bg-[#0b0f17] border border-[#243044] space-y-1">
                <div className="flex justify-between font-semibold">
                  <span className="text-teal-300">🚰 {lang === 'en' ? 'Sewage' : 'Ścieki'}</span>
                  <span className={`font-mono ${utilityReport.sewageNet >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {utilityReport.sewageNet >= 0 ? '+' : ''}
                    {utilityReport.sewageNet} m³
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>{lang === 'en' ? 'Treatment / Output:' : 'Oczyszczalnie / Emisja:'}</span>
                  <span className="font-mono text-slate-200">
                    +{utilityReport.sewageTreated} / -{utilityReport.sewageProduced} m³
                  </span>
                </div>
                {utilityReport.sewageNet < 0 && (
                  <div className="text-[10px] text-rose-300">
                    {lang === 'en'
                      ? '⚠️ Sewage overload: sanitation fines & approval drop!'
                      : '⚠️ Przeciążenie kanalizacji: kary sanitarne i spadek poparcia!'}
                  </div>
                )}
              </div>

              <div className="p-2 rounded-lg bg-[#0b0f17] border border-[#243044] space-y-1">
                <div className="flex justify-between font-semibold">
                  <span className="text-lime-300">🗑️ {lang === 'en' ? 'Waste & Trash' : 'Odpady i Śmieci'}</span>
                  <span className={`font-mono ${utilityReport.wasteNet >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {utilityReport.wasteNet >= 0 ? '+' : ''}
                    {utilityReport.wasteNet} t
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>{lang === 'en' ? 'Processed / Generated:' : 'Przerób / Produkcja:'}</span>
                  <span className="font-mono text-slate-200">
                    +{utilityReport.wasteProcessed} / -{utilityReport.wasteProduced} t
                  </span>
                </div>
                {utilityReport.wasteNet < 0 && (
                  <div className="text-[10px] text-rose-300">
                    {lang === 'en'
                      ? '⚠️ Accumulating trash: build an Incinerator or Recycling Plant.'
                      : '⚠️ Zalegające odpady: postaw Spalarnię lub Zakład Recyklingu.'}
                  </div>
                )}
              </div>
            </div>

            {(utilityReport.clusters?.length ?? 0) > 1 && (
              <div className="mt-2 pt-2 border-t border-[#243044] space-y-1.5">
                <div className="text-[11px] font-semibold text-amber-300 flex items-center justify-between gap-2">
                  <span>
                    {lang === 'en'
                      ? `🕸️ Grid Clusters (${utilityReport.clusters?.length} separate islands/shores)`
                      : `🕸️ Klastry Sieciowe (${utilityReport.clusters?.length} oddzielnych wysp/brzegów)`}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {lang === 'en'
                      ? 'Power & water cannot cross open water — build a Road Bridge!'
                      : 'Prąd i woda nie przechodzą przez wodę — wybuduj Most Drogowy!'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                  {utilityReport.clusters?.map((cl) => (
                    <div
                      key={cl.clusterId}
                      className="px-2 py-1.5 rounded bg-[#0b0f17] border border-[#243044] text-[10px] flex items-center justify-between gap-2"
                    >
                      <span className="font-semibold text-slate-200">
                        {lang === 'en'
                          ? cl.label === 'Odizolowane działki'
                            ? 'Isolated Plots'
                            : cl.label.replace('Sieć #', 'Grid #')
                          : cl.label}{' '}
                        ({cl.buildingCount} {lang === 'en' ? 'bldg.' : 'ob.'})
                      </span>
                      <span className="font-mono">
                        <span className={cl.electricityNet >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          ⚡{cl.electricityNet >= 0 ? '+' : ''}
                          {cl.electricityNet} MW
                        </span>{' '}
                        ·{' '}
                        <span className={cl.waterNet >= 0 ? 'text-sky-300' : 'text-rose-400'}>
                          💧{cl.waterNet >= 0 ? '+' : ''}
                          {cl.waterNet} m³
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Pasek prośby klienta o zmianę tempa / pauzę widoczny u Hosta */}
        {isMultiplayer && isHost && gameState.speedRequest && (
          <div className="pointer-events-auto max-w-[640px] rounded-xl px-3.5 py-1.5 bg-amber-950/92 border border-amber-500/50 shadow-2xl backdrop-blur-md flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-amber-200">
              {lang === 'en' ? (
                <>
                  ⏱ Player <strong>{gameState.speedRequest.playerName}</strong> requests speed{' '}
                  <strong>
                    {gameState.speedRequest.requestedSpeed === 0
                      ? 'Pause'
                      : `${gameState.speedRequest.requestedSpeed}×`}
                  </strong>
                </>
              ) : (
                <>
                  ⏱ Gracz <strong>{gameState.speedRequest.playerName}</strong> prosi o zmianę tempa na{' '}
                  <strong>
                    {gameState.speedRequest.requestedSpeed === 0
                      ? 'Pauza'
                      : `${gameState.speedRequest.requestedSpeed}×`}
                  </strong>
                </>
              )}
            </span>
            <div className="flex gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onAcceptSpeedRequest(gameState.speedRequest!.requestedSpeed)}
                className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
              >
                {lang === 'en' ? 'Accept' : 'Akceptuj'}
              </button>
              <button
                type="button"
                onClick={onDismissSpeedRequest}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                {eligibleHumanVotersCount > 2
                  ? lang === 'en'
                    ? 'Reject → Vote'
                    : 'Odrzuć → Głosuj'
                  : lang === 'en'
                    ? 'Dismiss'
                    : 'Odrzuć'}
              </button>
            </div>
          </div>
        )}

        {/* Głosowanie większościowe o zmianę tempa (aktywne przy > 2 żywych graczach) */}
        {isMultiplayer && gameState.speedVote && (() => {
          const vote = gameState.speedVote;
          const totalEligible = vote.eligibleVoterIds.length;
          const needed = Math.floor(totalEligible / 2) + 1;
          const forCount = vote.eligibleVoterIds.filter((id) => vote.votes[id] === 'for').length;
          const againstCount = vote.eligibleVoterIds.filter((id) => vote.votes[id] === 'against').length;
          const myVote = vote.votes[currentPlayer.id];
          const canVote = vote.eligibleVoterIds.includes(currentPlayer.id);
          const speedLabel =
            vote.requestedSpeed === 0 ? (lang === 'en' ? 'Pause' : 'Pauza') : `${vote.requestedSpeed}×`;
          return (
            <div className="pointer-events-auto w-full max-w-[920px] rounded-xl px-3.5 py-1.5 bg-indigo-950/92 border border-indigo-500/50 shadow-2xl backdrop-blur-md flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-indigo-100 tabular-nums">
                <span>
                  {lang === 'en' ? (
                    <>
                      🗳️ Majority Vote ({vote.secondsRemaining}s): <strong>{vote.proposerName}</strong>{' '}
                      proposes speed <strong>{speedLabel}</strong>
                    </>
                  ) : (
                    <>
                      🗳️ Głosowanie większościowe ({vote.secondsRemaining} s):{' '}
                      <strong>{vote.proposerName}</strong> proponuje tempo <strong>{speedLabel}</strong>
                    </>
                  )}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-900/80 border border-indigo-400/30 font-mono tabular-nums text-[11px] text-indigo-200">
                  {lang === 'en'
                    ? `For ${forCount}/${needed} · Against ${againstCount}`
                    : `Za ${forCount}/${needed} · Przeciw ${againstCount}`}
                </span>
              </div>
              {canVote && onCastSpeedVote && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onCastSpeedVote(vote.id, 'for')}
                    className={`px-2 py-0.5 rounded font-semibold transition-colors ${
                      myVote === 'for'
                        ? 'bg-emerald-600 text-white ring-1 ring-emerald-300'
                        : 'bg-emerald-900/70 hover:bg-emerald-700 text-emerald-100'
                    }`}
                  >
                    👍 {lang === 'en' ? 'For' : 'Za'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onCastSpeedVote(vote.id, 'against')}
                    className={`px-2 py-0.5 rounded font-semibold transition-colors ${
                      myVote === 'against'
                        ? 'bg-rose-600 text-white ring-1 ring-rose-300'
                        : 'bg-rose-900/70 hover:bg-rose-700 text-rose-100'
                    }`}
                  >
                    👎 {lang === 'en' ? 'Against' : 'Przeciw'}
                  </button>
                </div>
              )}
            </div>
          );
        })()}
        </div>

        {/* Pełny Modal Rynku i Cykli Sektorowych (renderowany przez Portal poza backdrop-filter nagłówka) */}
        {showMarketModal &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setShowMarketModal(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-5xl max-h-[90dvh] rounded-2xl bg-[#0e1420] border border-[#2d3b52] shadow-2xl flex flex-col overflow-hidden"
              >
                <div className="sticky top-0 z-10 shrink-0 px-4 py-3 bg-[#0b0f17] border-b border-[#243044] flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base md:text-lg font-extrabold text-white">
                      {lang === 'en' ? '📈 Full Market & Indexes' : '📈 Pełny Rynek & Indeksy'}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {lang === 'en'
                        ? 'Track Boom / Correction / Bubble / Crash phases and pin favorite quotes (★) to the top bar'
                        : 'Śledź fazy Hossa / Korekta / Bańka / Krach i przypinaj wybrane towary (★) na górny pasek'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMarketModal(false)}
                    className="px-3 py-1.5 rounded-lg bg-[#1a2438] hover:bg-[#25334f] border border-[#2d3b52] text-xs font-semibold text-slate-200 hover:text-white shrink-0"
                  >
                    ✕ {lang === 'en' ? 'Close' : 'Zamknij'}
                  </button>
                </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-5">
                {/* Indeksy sektorowe */}
                {gameState.marketCycles && gameState.marketCycles.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-bold uppercase text-slate-400">
                      {lang === 'en'
                        ? 'Sector Benchmarks & Business Cycle Phases'
                        : 'Indeksy Sektorowe i Fazy Koniunktury'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                      {gameState.marketCycles.map((cyc) => {
                        const cls = PHASE_BADGE_CLASS[cyc.phase];
                        const phaseLabel = localizeMarketCyclePhase(cyc.phase, lang);
                        const cycName = localizeMarketCycleName(cyc, lang);
                        const pos = cyc.changePercent >= 0;
                        return (
                          <div
                            key={cyc.sector}
                            className="p-2.5 rounded-xl bg-[#111827] border border-[#243044] space-y-1.5 text-xs"
                          >
                            <div className="font-semibold text-slate-200 line-clamp-1" title={cycName}>
                              {cycName}
                            </div>
                            <div className="flex items-center justify-between gap-1">
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${cls}`}>
                                {phaseLabel}
                              </span>
                              <span className="font-mono text-[11px] text-slate-300">
                                {cyc.indexValue} {lang === 'en' ? 'pts' : 'pkt'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <MiniChart
                                data={cyc.history.slice(-16)}
                                width={78}
                                height={20}
                                positive={cyc.phase !== 'krach' && pos}
                              />
                              <span
                                className={`font-mono text-[11px] font-semibold ${
                                  pos ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {formatPercent(cyc.changePercent)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Pełna lista wszystkich surowców */}
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase text-slate-400">
                    {lang === 'en' ? 'All Goods & Commodities' : 'Wszystkie Towary i Surowce'} ({gameState.resourcePrices.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {gameState.resourcePrices.map((rp) => {
                      const isPinned = pinnedResources.includes(rp.type);
                      const isUp = rp.changePercent >= 0;
                      const stockOwned = getPlayerUnifiedResourceStock(currentPlayer, rp.type);
                      const rName = localizeResourceName(rp.type, rp.name, lang);
                      const rUnit = localizeResourceUnit(rp.unit, lang);
                      return (
                        <div
                          key={rp.type}
                          className="p-2.5 rounded-xl bg-[#111827] border border-[#243044] flex items-center justify-between gap-2 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setShowMarketModal(false);
                              onInspectResource(rp);
                            }}
                            className="flex items-center gap-2 min-w-0 flex-1 text-left hover:opacity-90"
                          >
                            <span className="text-lg shrink-0">{rp.emoji}</span>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-100 truncate">{rName}</div>
                              <div className="text-[10px] text-slate-400 font-mono">
                                {lang === 'en' ? 'Stock:' : 'Magazyn:'} {stockOwned.toFixed(1)} {rUnit}
                              </div>
                            </div>
                          </button>

                          <div className="text-right shrink-0">
                            <div className="font-mono font-bold text-slate-100">{formatMoney(rp.price)}</div>
                            <div
                              className={`font-mono text-[10px] ${
                                isUp ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {formatPercent(rp.changePercent)}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onTogglePinResource(rp.type)}
                            className={`px-2 py-1 rounded border text-xs shrink-0 ${
                              isPinned
                                ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                                : 'bg-[#0b0f17] border-[#243044] text-slate-500 hover:text-slate-200'
                            }`}
                            title={
                              isPinned
                                ? lang === 'en'
                                  ? 'Unpin from ticker'
                                  : 'Odepnij z paska'
                                : lang === 'en'
                                  ? 'Pin to Live Ticker'
                                  : 'Przypnij do paska Live Ticker'
                            }
                          >
                            {isPinned ? '★' : '☆'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
      </header>
    );
  }
);
