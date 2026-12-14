import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { GameCanvas } from './components/GameCanvas';
import { MultiplayerChatWidget } from './components/HUD/MultiplayerChatWidget';
import { NotificationToasts } from './components/HUD/NotificationToasts';
import { PriceChartModal } from './components/HUD/PriceChartModal';
import { TopTicker } from './components/HUD/TopTicker';
import { DisconnectModal } from './components/Menu/DisconnectModal';
import { GameSetup } from './components/Menu/GameSetup';
import { MainMenu } from './components/Menu/MainMenu';
import { PauseSaveModal } from './components/Menu/PauseSaveModal';
import { QuickJoinModal } from './components/Menu/QuickJoinModal';
import { QuickStart } from './components/Menu/QuickStart';
import { SplashIntro } from './components/Menu/SplashIntro';
import { BottomSheet } from './components/Mobile/BottomSheet';
import { BuildSelector } from './components/Panels/BuildSelector';
import { BuildingPanel } from './components/Panels/BuildingPanel';
import { PlotPanel } from './components/Panels/PlotPanel';
import { GAME_CONFIG, isRanked1hMode } from './config/gameConfig';
import { useGameLoop } from './hooks/useGameLoop';
import { useResponsive } from './hooks/useResponsive';
import { BUILDINGS_EN } from './i18n/buildingsEn';
import { useI18n } from './i18n/useI18n';
import { initAuthSessionListener } from './network/authManager';
import { getLocalPlayer, useGameStore } from './store/gameStore';
import { audioManager, type AudioTrackKey } from './utils/audioManager';
import {
  extractQuickJoinInviteCode,
  normalizeInitialHashIfEmpty,
  parseHashRoute,
} from './utils/hashRouter';
import { shouldShowSplashIntro } from './utils/splashStorage';
import { initTelemetryIfConfigured, trackEvent } from './utils/telemetry';

// Lazy-loaded heavy modals & Lobby for dramatic initial bundle reduction
const AuthModal = lazy(() =>
  import('./components/Menu/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const BattlePassModal = lazy(() =>
  import('./components/Menu/BattlePassModal').then((m) => ({ default: m.BattlePassModal }))
);
const MultiplayerLobby = lazy(() =>
  import('./components/Menu/MultiplayerLobby').then((m) => ({ default: m.MultiplayerLobby }))
);
const ProfileModal = lazy(() =>
  import('./components/Menu/ProfileModal').then((m) => ({ default: m.ProfileModal }))
);
const ShopModal = lazy(() =>
  import('./components/Menu/ShopModal').then((m) => ({ default: m.ShopModal }))
);
const TutorialModal = lazy(() =>
  import('./components/Menu/TutorialModal').then((m) => ({ default: m.TutorialModal }))
);
const VictoryModal = lazy(() =>
  import('./components/Menu/VictoryModal').then((m) => ({ default: m.VictoryModal }))
);
const WeeklyChallengeModal = lazy(() =>
  import('./components/Menu/WeeklyChallengeModal').then((m) => ({ default: m.WeeklyChallengeModal }))
);
const ContractsMarketPanel = lazy(() =>
  import('./components/Panels/ContractsMarketPanel').then((m) => ({ default: m.ContractsMarketPanel }))
);
const EntrepreneurPanel = lazy(() =>
  import('./components/Panels/EntrepreneurPanel').then((m) => ({ default: m.EntrepreneurPanel }))
);
const FinancePanel = lazy(() =>
  import('./components/Panels/FinancePanel').then((m) => ({ default: m.FinancePanel }))
);
const InfluencePanel = lazy(() =>
  import('./components/Panels/InfluencePanel').then((m) => ({ default: m.InfluencePanel }))
);
const LeaderboardPanel = lazy(() =>
  import('./components/Panels/LeaderboardPanel').then((m) => ({ default: m.LeaderboardPanel }))
);
const NewspaperPanel = lazy(() =>
  import('./components/Panels/NewspaperPanel').then((m) => ({ default: m.NewspaperPanel }))
);
const TechTreePanel = lazy(() =>
  import('./components/Panels/TechTreePanel').then((m) => ({ default: m.TechTreePanel }))
);

const ModalFallback: React.FC = () => (
  <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center">
    <div className="w-8 h-8 rounded-full border-2 border-amber-400 border-t-transparent animate-spin" />
  </div>
);

const MainMenuScreen: React.FC<{
  showSplash: boolean;
  onFinishSplash: () => void;
  inviteRoomCode: string | null;
  onDismissInvite: () => void;
  onSetQuickJoinRoomCode: (code: string | null) => void;
}> = ({ showSplash, onFinishSplash, inviteRoomCode, onDismissInvite, onSetQuickJoinRoomCode }) => {
  const activeProfile = useGameStore((s) => s.activeProfile);
  const savedAvailable = useGameStore((s) => s.savedAvailable);
  const saveSlotsMeta = useGameStore((s) => s.saveSlotsMeta);
  const latestSaveMeta = useGameStore((s) => s.latestSaveMeta);
  const rankedIronmanMeta = useGameStore((s) => s.rankedIronmanMeta);
  const mpHostAutosaveMeta = useGameStore((s) => s.mpHostAutosaveMeta);
  const kickedNotice = useGameStore((s) => s.kickedNotice);
  const lastMpSession = useGameStore((s) => s.lastMpSession);
  const activeModal = useGameStore((s) => s.activeModal);
  const showTutorialModal = useGameStore((s) => s.showTutorialModal);
  const showAuthModal = useGameStore((s) => s.showAuthModal);
  const authModalMode = useGameStore((s) => s.authModalMode);
  const showProfileModal = useGameStore((s) => s.showProfileModal);
  const showShopModal = useGameStore((s) => s.showShopModal);
  const showBattlePassModal = useGameStore((s) => s.showBattlePassModal);
  const showWeeklyModal = useGameStore((s) => s.showWeeklyModal);

  const actions = useGameStore.getState();

  return (
    <>
      {showSplash && <SplashIntro onFinish={onFinishSplash} />}
      <MainMenu
        activeProfile={activeProfile}
        hasSavedGame={savedAvailable}
        latestSaveMeta={latestSaveMeta}
        rankedIronmanMeta={rankedIronmanMeta}
        mpHostAutosaveMeta={mpHostAutosaveMeta}
        kickedNotice={kickedNotice}
        saveSlots={saveSlotsMeta}
        lastMpSession={lastMpSession}
        onNewSinglePlayer={actions.goToSetup}
        onStartRanked1hLeague={() => {
          trackEvent('ranked_1h_start');
          actions.startRanked1hLeagueGame();
        }}
        onResumeRanked1hLeague={actions.resumeRanked1hGame}
        onAbandonRanked1hLeague={actions.abandonRanked1hGame}
        onResumeMpHostAutosave={actions.resumeMpHostAutosave}
        onDismissKickedNotice={actions.dismissKickedNotice}
        onOpenMultiplayer={() => {
          trackEvent('mp_lobby_open');
          onSetQuickJoinRoomCode(null);
          actions.goToMultiplayer('choose');
        }}
        onOpenWeeklyChallenge={() => actions.openPreGameModal('weekly')}
        onOpenProfile={() => actions.openPreGameModal('profile')}
        onOpenShop={() => actions.openPreGameModal('shop')}
        onOpenBattlePass={() => actions.openPreGameModal('battlepass')}
        onOpenAuth={() => actions.openAuthModal()}
        onOpenRegister={() => actions.openAuthModal('register')}
        onContinueGame={actions.continueSavedGame}
        onLoadSlot={actions.loadFromSlot}
        onQuickRejoinMp={(code) => {
          onSetQuickJoinRoomCode(code);
          actions.goToMultiplayer('join', code);
        }}
        onOpenLeaderboard={() => actions.openPreGameModal('leaderboard')}
        onStartTutorial={() => actions.openPreGameModal('guide')}
      />

      {inviteRoomCode && (
        <QuickJoinModal
          roomCode={inviteRoomCode}
          activeProfile={activeProfile}
          onJoin={({ roomCode, playerName, companyName, password }) => {
            onDismissInvite();
            onSetQuickJoinRoomCode(roomCode);
            actions.goToMultiplayer('join', roomCode);
            void actions.joinMultiplayerRoom(roomCode, playerName, companyName, '#38bdf8', {
              password,
            });
          }}
          onOpenFullLobby={(code) => {
            onDismissInvite();
            onSetQuickJoinRoomCode(code);
            actions.goToMultiplayer('join', code);
          }}
          onClose={onDismissInvite}
        />
      )}

      <Suspense fallback={<ModalFallback />}>
        {activeModal === 'leaderboard' && (
          <LeaderboardPanel
            gameState={null}
            activeProfile={activeProfile}
            onOpenAuth={() => actions.openAuthModal()}
            onOpenRegister={() => actions.openAuthModal('register')}
            onClose={actions.closePreGameModal}
          />
        )}
        {showTutorialModal && (
          <TutorialModal
            onClose={actions.closePreGameModal}
            onStartTrainingMap={() => {
              trackEvent('training_map_start');
              actions.setShowTutorialModal(false);
              actions.startQuickTutorialGame();
            }}
          />
        )}
        {showAuthModal && (
          <AuthModal
            key={`pre_${authModalMode}`}
            currentProfile={activeProfile}
            initialMode={authModalMode}
            onAuthenticated={(prof) => {
              actions.applyUpdatedProfile(prof);
              actions.setShowAuthModal(false);
            }}
            onClose={() => actions.setShowAuthModal(false)}
          />
        )}
        {showProfileModal && (
          <ProfileModal
            profile={activeProfile}
            onUpdateProfile={actions.applyUpdatedProfile}
            onOpenShop={() => actions.openPreGameModal('shop')}
            onOpenBattlePass={() => actions.openPreGameModal('battlepass')}
            onOpenAuth={() => {
              actions.setShowProfileModal(false);
              actions.setShowAuthModal(true);
            }}
            onClose={actions.closePreGameModal}
          />
        )}
        {showShopModal && (
          <ShopModal
            profile={activeProfile}
            onUpdateProfile={actions.applyUpdatedProfile}
            onClose={actions.closePreGameModal}
          />
        )}
        {showBattlePassModal && (
          <BattlePassModal
            profile={activeProfile}
            onUpdateProfile={actions.applyUpdatedProfile}
            onClose={actions.closePreGameModal}
          />
        )}
        {showWeeklyModal && (
          <WeeklyChallengeModal
            profile={activeProfile}
            onStartChallenge={() => {
              trackEvent('weekly_challenge_start');
              actions.startWeeklyChallengeGame();
            }}
            onClose={actions.closePreGameModal}
          />
        )}
      </Suspense>
    </>
  );
};

const SetupScreen: React.FC = () => {
  const activeProfile = useGameStore((s) => s.activeProfile);
  const showShopModal = useGameStore((s) => s.showShopModal);
  const actions = useGameStore.getState();

  return (
    <>
      <GameSetup
        activeProfile={activeProfile}
        defaultPlayerName={!activeProfile.isGuest ? activeProfile.nick : undefined}
        onOpenShop={() => actions.openPreGameModal('shop')}
        onStart={(...args) => {
          if (args[0]?.mode === 'ranked_1h_autarky') {
            trackEvent('ranked_1h_start');
            void actions.startRanked1hLeagueGame({
              playerName: args[1],
              companyName: args[2],
              color: args[3],
            });
            return;
          }
          trackEvent('sp_match_start', { mode: args[0]?.mode, scenario: args[0]?.scenarioId });
          actions.startSinglePlayer(...args);
        }}
        onBack={actions.goToMenu}
      />
      <Suspense fallback={<ModalFallback />}>
        {showShopModal && (
          <ShopModal
            profile={activeProfile}
            onUpdateProfile={actions.applyUpdatedProfile}
            onClose={actions.closePreGameModal}
          />
        )}
      </Suspense>
    </>
  );
};

const LobbyScreen: React.FC<{ quickJoinRoomCode: string | null }> = ({ quickJoinRoomCode }) => {
  const activeProfile = useGameStore((s) => s.activeProfile);
  const initialRoomCode = useGameStore((s) => s.initialRoomCode);
  const mpLobbyTab = useGameStore((s) => s.mpLobbyTab);
  const lastMpSession = useGameStore((s) => s.lastMpSession);
  const lobbyState = useGameStore((s) => s.lobbyState);
  const isHost = useGameStore((s) => s.isHost);
  const localPlayerId = useGameStore((s) => s.localPlayerId);
  const showTutorialModal = useGameStore((s) => s.showTutorialModal);
  const showShopModal = useGameStore((s) => s.showShopModal);
  const actions = useGameStore.getState();

  const resolvedRoom = quickJoinRoomCode ?? initialRoomCode;

  return (
    <Suspense fallback={<ModalFallback />}>
      <MultiplayerLobby
        key={resolvedRoom ?? 'lobby'}
        activeProfile={activeProfile}
        initialRoomCode={resolvedRoom}
        activeTab={mpLobbyTab}
        onChangeTab={actions.setMpLobbyTab}
        lastMpSession={lastMpSession}
        lobbyState={lobbyState}
        isHost={isHost}
        localPlayerId={localPlayerId}
        onCreateRoom={actions.createMultiplayerRoom}
        onJoinRoom={actions.joinMultiplayerRoom}
        onStartMatch={() => {
          trackEvent('mp_match_start', { scenario: lobbyState?.scenarioId });
          actions.startMultiplayerMatch();
        }}
        onOpenTutorial={() => actions.openPreGameModal('guide')}
        onOpenShop={() => actions.openPreGameModal('shop')}
        onLeave={actions.leaveMultiplayer}
      />
      {showTutorialModal && <TutorialModal inLobby onClose={actions.closePreGameModal} />}
      {showShopModal && (
        <ShopModal
          profile={activeProfile}
          onUpdateProfile={actions.applyUpdatedProfile}
          onClose={actions.closePreGameModal}
        />
      )}
    </Suspense>
  );
};

const PlayingScreen: React.FC = () => {
  const gameState = useGameStore((s) => s.gameState);
  const selectedPlotId = useGameStore((s) => s.selectedPlotId);
  const showBuildSelector = useGameStore((s) => s.showBuildSelector);
  const activeModal = useGameStore((s) => s.activeModal);
  const inspectedResource = useGameStore((s) => s.inspectedResource);
  const showTutorial = useGameStore((s) => s.showTutorial);
  const tutorialStep = useGameStore((s) => s.tutorialStep);
  const showVictoryModal = useGameStore((s) => s.showVictoryModal);
  const isMultiplayer = useGameStore((s) => s.isMultiplayer);
  const isHost = useGameStore((s) => s.isHost);
  const localPlayerId = useGameStore((s) => s.localPlayerId);
  const lobbyState = useGameStore((s) => s.lobbyState);
  const toast = useGameStore((s) => s.toast);
  const saveSlotsMeta = useGameStore((s) => s.saveSlotsMeta);
  const showTransportRoutes = useGameStore((s) => s.showTransportRoutes);
  const showUtilityPopover = useGameStore((s) => s.showUtilityPopover);
  const heatmapMode = useGameStore((s) => s.heatmapMode);
  const targetMode = useGameStore((s) => s.targetMode);
  const cloneBuildingType = useGameStore((s) => s.cloneBuildingType);
  const focusRequest = useGameStore((s) => s.focusRequest);
  const showTutorialModal = useGameStore((s) => s.showTutorialModal);
  const pinnedResources = useGameStore((s) => s.pinnedResources);
  const activeProfile = useGameStore((s) => s.activeProfile);
  const showAuthModal = useGameStore((s) => s.showAuthModal);
  const authModalMode = useGameStore((s) => s.authModalMode);
  const showProfileModal = useGameStore((s) => s.showProfileModal);
  const showShopModal = useGameStore((s) => s.showShopModal);
  const showBattlePassModal = useGameStore((s) => s.showBattlePassModal);
  const lastMatchRewardSummary = useGameStore((s) => s.lastMatchRewardSummary);
  const mapToolMode = useGameStore((s) => s.mapToolMode);
  const areaSelectedPlotIds = useGameStore((s) => s.areaSelectedPlotIds);
  const hoveredBuildType = useGameStore((s) => s.hoveredBuildType);
  const cloneBlueprintSource = useGameStore((s) => s.cloneBlueprintSource);
  const performanceMode = useGameStore((s) => s.performanceMode);
  const mpSyncHealth = useGameStore((s) => s.mpSyncHealth);

  const [financeInitialTab, setFinanceInitialTab] = useState<
    'pnl' | 'balance' | 'stocks' | 'grey'
  >('pnl');
  const [chatOpen, setChatOpen] = useState(false);
  const [seenChatCount, setSeenChatCount] = useState(0);

  const actions = useGameStore.getState();
  const { isMobile } = useResponsive();
  const { t, lang } = useI18n();

  // Niezawodny autozapis co 15 s (SP + MP Host) + ostrzeżenie beforeunload dla aktywnego Hosta MP
  useEffect(() => {
    const canAutosave = !isMultiplayer || isHost;
    const timer = canAutosave
      ? window.setInterval(() => {
          useGameStore.getState().autosaveNow();
        }, 15_000)
      : null;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (canAutosave) {
        useGameStore.getState().autosaveNow();
      }
      if (isMultiplayer && isHost && useGameStore.getState().gameState) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && canAutosave) {
        useGameStore.getState().autosaveNow();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (timer !== null) clearInterval(timer);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isMultiplayer, isHost]);

  useEffect(() => {
    if (showVictoryModal && gameState) {
      const won = gameState.winnerId === localPlayerId;
      trackEvent(won ? 'match_victory' : 'match_defeat', {
        mode: gameState.settings.mode,
        scenario: gameState.settings.scenarioId,
        mp: isMultiplayer,
      });
    }
  }, [showVictoryModal, gameState, localPlayerId, isMultiplayer]);

  // Stabilne callbacki dla React.memo dzieci (TopTicker, GameCanvas, BuildingPanel)
  const handleToggleUtilityPopover = useCallback(() => {
    const st = useGameStore.getState();
    st.setShowUtilityPopover(!st.showUtilityPopover);
  }, []);

  const handleOpenFullBalance = useCallback(() => {
    setFinanceInitialTab('balance');
    useGameStore.getState().setActiveModal('finance');
  }, []);

  const handleOpenOffersModal = useCallback(() => {
    useGameStore.getState().setActiveModal('contracts');
  }, []);

  const handleOpenInfluenceModal = useCallback(() => {
    useGameStore.getState().setActiveModal('influence');
  }, []);

  const handleOpenTutorial = useCallback(() => {
    useGameStore.getState().setShowTutorialModal(true);
  }, []);

  const handleSaveOrMenu = useCallback(() => {
    const st = useGameStore.getState();
    st.refreshSavesMeta();
    st.setActiveModal('save');
  }, []);

  const handleCancelSpecialMode = useCallback(() => {
    const st = useGameStore.getState();
    st.setTargetMode(null);
    st.setCloneBlueprintSource(null);
    st.setCloneBuildingType(null);
    st.setMapToolMode('normal');
    st.setAreaSelectedPlotIds([]);
  }, []);

  const handleToggleCloneUpgrades = useCallback((inc: boolean) => {
    const st = useGameStore.getState();
    if (st.cloneBlueprintSource) {
      st.setCloneBlueprintSource({
        ...st.cloneBlueprintSource,
        includeUpgrades: inc,
      });
    }
  }, []);

  const handleCanvasSelectPlot = useCallback((plotId: string | null) => {
    const st = useGameStore.getState();
    if (st.cloneBlueprintSource && plotId) {
      st.cloneBuilding(
        plotId,
        st.cloneBlueprintSource.buildingId,
        st.cloneBlueprintSource.includeUpgrades
      );
      return;
    }
    if (st.cloneBuildingType && plotId && st.gameState) {
      const target = st.gameState.plots.find((p) => p.id === plotId);
      if (target && target.ownerId === st.localPlayerId && !target.building) {
        st.buildOnPlot(plotId, st.cloneBuildingType);
        st.setCloneBuildingType(null);
        st.selectPlot(plotId);
        return;
      }
      st.setCloneBuildingType(null);
    }
    st.selectPlot(plotId);
  }, []);

  const handleCanvasTargetPlot = useCallback((plotId: string) => {
    const st = useGameStore.getState();
    if (st.targetMode === 'missile') st.launchTacticalMissile(plotId);
    else if (st.targetMode === 'nuke') st.launchNuclearStrike(plotId);
    else if (
      st.targetMode === 'silo_tactical' &&
      st.gameState?.settings.scenarioId === 'missile_warfare'
    ) {
      st.launchSiloMissile('tactical_emp', plotId);
    } else if (
      st.targetMode === 'silo_strategic' &&
      st.gameState?.settings.scenarioId === 'missile_warfare'
    ) {
      st.launchSiloMissile('strategic_ballistic', plotId);
    }
  }, []);

  const handleInspectResource = useCallback(
    (rp: NonNullable<typeof inspectedResource>) => {
      useGameStore.getState().setInspectedResource(rp);
    },
    []
  );

  const handleProposeContractInline = useCallback(
    (
      partnerId: string,
      resource: Parameters<typeof actions.proposeContract>[1],
      qty: number,
      price: number,
      duration: number,
      isSelling: boolean,
      kind?: 'recurring' | 'standing'
    ) => {
      useGameStore.getState().proposeContract(partnerId, resource, qty, price, duration, isSelling, {
        kind: kind ?? (duration >= 900_000 ? 'standing' : 'recurring'),
      });
    },
    []
  );

  const handleCloseSidePanel = useCallback(() => {
    useGameStore.getState().selectPlot(null);
  }, []);

  const handleOpenB2BMarket = useCallback(() => {
    useGameStore.getState().setActiveModal('contracts');
  }, []);

  const handleCloneBuildingClick = useCallback(
    (bType: Parameters<typeof actions.setCloneBuildingType>[0]) => {
      const st = useGameStore.getState();
      st.setCloneBuildingType(bType);
      st.showToast(true, t('app.cloneToast'));
    },
    [t]
  );

  const handleStartCloneBlueprint = useCallback(
    (
      buildingId: string,
      buildingType: NonNullable<typeof cloneBlueprintSource>['buildingType']
    ) => {
      const st = useGameStore.getState();
      st.setCloneBlueprintSource({ buildingId, buildingType, includeUpgrades: true });
      st.showToast(true, t('app.cloneBlueprintToast'));
    },
    [t]
  );

  const handleStartSiloTarget = useCallback(
    (missileKind: 'tactical_emp' | 'strategic_ballistic', sourcePlotId: string) => {
      useGameStore
        .getState()
        .setTargetMode(
          missileKind === 'strategic_ballistic' ? 'silo_strategic' : 'silo_tactical',
          sourcePlotId
        );
    },
    []
  );

  const currentPlayer = useMemo(
    () => (gameState ? getLocalPlayer(gameState, localPlayerId) : null),
    [gameState, localPlayerId]
  );

  if (!gameState || !currentPlayer) {
    if (isMultiplayer) {
      return (
        <div className="min-h-screen w-full bg-[#080c14] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#111827] border border-[#243044] p-6 text-center space-y-4 shadow-2xl">
            <div className="w-10 h-10 mx-auto rounded-full border-2 border-sky-400 border-t-transparent animate-spin" />
            <div>
              <h2 className="text-base font-bold text-white">{t('app.syncTitle')}</h2>
              <p className="text-xs text-slate-400 mt-1">
                {t('app.syncDesc', { size: lobbyState?.mapSize ?? 24 })}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={actions.requestFullSync}
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white cursor-pointer"
              >
                {t('app.requestSyncBtn')}
              </button>
              <button
                type="button"
                onClick={actions.leaveMultiplayer}
                className="px-4 py-2 rounded-lg bg-[#1c2434] hover:bg-rose-950/60 text-xs text-slate-300 cursor-pointer"
              >
                {t('app.exitToMenuBtn')}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return null;
  }

  const selectedPlot = selectedPlotId
    ? gameState.plots.find((p) => p.id === selectedPlotId) ?? null
    : null;

  const unreadNewsCount = gameState.news.filter((n) => !n.read).length;
  const pendingContractsCount = gameState.contracts.filter(
    (c) =>
      (c.status === 'pending' || c.status === 'proposed') &&
      (c.responderId
        ? c.responderId === currentPlayer.id
        : c.proposerId !== currentPlayer.id &&
          (c.sellerId === currentPlayer.id || c.buyerId === currentPlayer.id))
  ).length;
  const pendingPlotOffersCount = gameState.plotOffers.filter(
    (o) =>
      o.toPlayerId === currentPlayer.id &&
      (o.status === 'pending' || o.status === 'countered')
  ).length;
  const chatTotalCount = gameState.chatMessages?.length ?? 0;
  const unreadChatCount = chatOpen ? 0 : Math.max(0, chatTotalCount - seenChatCount);

  const sidePanelContent = selectedPlot ? (
    selectedPlot.building ? (
      <BuildingPanel
        plot={selectedPlot}
        building={selectedPlot.building}
        gameState={gameState}
        currentPlayer={currentPlayer}
        onResearchTech={actions.researchBuildingTech}
        onHire={actions.hireWorkers}
        onFire={actions.fireWorkers}
        onTrain={actions.trainWorkers}
        onTrainMax={actions.trainWorkersMax}
        onTrainAllMax={actions.trainAllCrewsMax}
        onRepair={actions.repairBuilding}
        onSetAutoRepair={actions.setAutoRepair}
        onApplyAutoRepairTemplate={actions.applyAutoRepairTemplate}
        onBuyMissingResource={actions.buyWarehouseStock}
        onToggleStockpile={actions.toggleStockpile}
        onSetStockpileAllocation={actions.setStockpileAllocation}
        onAcceptContract={actions.acceptContract}
        onRejectContract={actions.rejectContract}
        onCancelContract={actions.cancelContract}
        onBuyServiceVehicle={actions.buyServiceVehicle}
        onDemolish={actions.demolishBuilding}
        onRebuildRuins={actions.rebuildRuins}
        onCloneBuilding={handleCloneBuildingClick}
        onStartCloneBlueprint={handleStartCloneBlueprint}
        onToggleInsurance={actions.toggleInsurance}
        onToggleEmergencyFuelImport={actions.toggleEmergencyFuelImport}
        onRevealFogPlot={actions.revealFogPlot}
        onOpenB2BMarket={handleOpenB2BMarket}
        onProposePlotOffer={actions.proposePlotOffer}
        onProposeContract={handleProposeContractInline}
        onStartSiloMissileTarget={
          gameState.settings.scenarioId === 'missile_warfare' ? handleStartSiloTarget : undefined
        }
        onClose={handleCloseSidePanel}
      />
    ) : showBuildSelector ? (
      <BuildSelector
        plot={selectedPlot}
        gameState={gameState}
        currentPlayer={currentPlayer}
        onBuild={actions.buildOnPlot}
        onBuyMissingResource={actions.buyWarehouseStock}
        onHoverBuildingType={actions.setHoveredBuildType}
        onBack={() => {
          actions.setHoveredBuildType(null);
          actions.setShowBuildSelector(false);
        }}
      />
    ) : (
      <PlotPanel
        plot={selectedPlot}
        gameState={gameState}
        currentPlayer={currentPlayer}
        onBuyPlot={actions.buyPlot}
        onSellPlot={actions.sellPlot}
        onSurveyPlot={actions.surveyPlot}
        onSurveyArea={actions.surveyArea}
        onBuildRoad={actions.buildPlayerRoad}
        onSetRoadPolicy={actions.setRoadPolicy}
        onApplyHighwayPolicyToAll={actions.applyHighwayPolicyToAll}
        onRevealFogPlot={actions.revealFogPlot}
        onProposePlotOffer={actions.proposePlotOffer}
        onOpenBuildSelector={() => actions.setShowBuildSelector(true)}
        onClose={handleCloseSidePanel}
      />
    )
  ) : null;

  const dockItems: {
    key: typeof activeModal;
    icon: string;
    label: string;
    badge?: number;
  }[] = [
    { key: 'newspaper', icon: '📰', label: t('app.dockNewspaper'), badge: unreadNewsCount },
    { key: 'finance', icon: '📊', label: t('app.dockFinance') },
    { key: 'tech', icon: '🔬', label: t('app.dockTech') },
    { key: 'entrepreneur', icon: '👤', label: t('app.dockEntrepreneur') },
    { key: 'influence', icon: '🏛️', label: t('app.dockInfluence') },
    {
      key: 'contracts',
      icon: '🤝',
      label: t('app.dockContracts'),
      badge: pendingContractsCount + pendingPlotOffersCount,
    },
    { key: 'leaderboard', icon: '🏆', label: t('app.dockLeaderboard') },
  ];

  const rightPanelOpen = !isMobile && Boolean(sidePanelContent);
  const isRanked1h = isRanked1hMode(gameState.settings.mode);

  return (
    <div className="relative w-screen h-dvh bg-[#080c14] text-slate-100 overflow-hidden select-none">
      {/* Sztywny górny pasek giełdowy HUD (stała wysokość 116px mobile / 80px desktop) */}
      <TopTicker
        gameState={gameState}
        currentPlayer={currentPlayer}
        isMultiplayer={isMultiplayer}
        isHost={isHost}
        mpSyncHealth={mpSyncHealth}
        performanceMode={performanceMode}
        onTogglePerformanceMode={actions.togglePerformanceMode}
        showUtilityPopover={showUtilityPopover}
        showTransportRoutes={showTransportRoutes}
        pinnedResources={pinnedResources}
        onTogglePinResource={actions.togglePinResource}
        onToggleUtilityPopover={handleToggleUtilityPopover}
        onToggleTransportRoutes={actions.toggleTransportRoutes}
        onOpenFullBalance={handleOpenFullBalance}
        onOpenOffersModal={handleOpenOffersModal}
        onOpenInfluenceModal={handleOpenInfluenceModal}
        onPlaceAuctionBid={actions.placeAuctionBid}
        onFocusPlot={actions.focusPlot}
        onOpenTutorial={handleOpenTutorial}
        onSetSpeed={actions.setSpeed}
        onRequestSpeed={actions.requestSpeedChange}
        onAcceptSpeedRequest={actions.setSpeed}
        onDismissSpeedRequest={actions.dismissSpeedRequest}
        onStartSpeedVote={actions.startSpeedVote}
        onCastSpeedVote={actions.castSpeedVote}
        onInspectResource={handleInspectResource}
        onSaveGame={handleSaveOrMenu}
        onOpenMenu={handleSaveOrMenu}
      />

      {/* Stały obszar roboczy MapCanvas — całkowicie odseparowany od jakichkolwiek zmian nagłówka */}
      <div className="fixed inset-x-0 bottom-0 top-[116px] md:top-[80px] z-0 flex overflow-hidden">
        <div className="relative flex-1 h-full min-w-0">
          <GameCanvas
            gameState={gameState}
            selectedPlotId={selectedPlotId}
            showTransportRoutes={showTransportRoutes}
            heatmapMode={heatmapMode}
            targetMode={targetMode}
            cloneBuildingType={cloneBuildingType}
            cloneBlueprintSource={cloneBlueprintSource}
            mapToolMode={mapToolMode}
            areaSelectedPlotIds={areaSelectedPlotIds}
            hoveredBuildType={hoveredBuildType}
            focusRequest={focusRequest}
            rightPanelOpen={rightPanelOpen}
            performanceMode={performanceMode}
            onCancelSpecialMode={handleCancelSpecialMode}
            onTargetPlot={handleCanvasTargetPlot}
            onChangeHeatmapMode={actions.setHeatmapMode}
            onChangeMapToolMode={actions.setMapToolMode}
            onAreaSelectionChange={actions.setAreaSelectedPlotIds}
            onBatchBuyPlots={actions.batchBuyPlots}
            onBatchSurveyPlots={actions.batchSurveyPlots}
            onBatchBuildRoad={actions.batchBuildRoad}
            onToggleCloneUpgrades={handleToggleCloneUpgrades}
            onSelectPlot={handleCanvasSelectPlot}
          />

          {/* Pilny alert rakietowy HUD (tylko Wojna Rakietowa PvP) */}
          {gameState.settings.scenarioId === 'missile_warfare' && gameState.activeMissileAlert && (
            <button
              type="button"
              onClick={() => {
                const a = gameState.activeMissileAlert;
                if (!a) return;
                const targetPlot = gameState.plots.find(
                  (p) => p.gridX === a.targetX && p.gridY === a.targetY
                );
                if (targetPlot) actions.focusPlot(targetPlot.id);
              }}
              className={`absolute top-2.5 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-xl border shadow-2xl backdrop-blur-md text-xs font-semibold flex items-center gap-2 cursor-pointer transition-transform hover:scale-[1.02] max-w-[calc(100%-24px)] ${
                gameState.activeMissileAlert.intercepted
                  ? 'bg-cyan-950/92 border-cyan-400/70 text-cyan-100'
                  : 'bg-rose-950/92 border-rose-500/80 text-rose-100 animate-pulse'
              }`}
            >
              <span>
                {gameState.activeMissileAlert.intercepted
                  ? '🛡️'
                  : gameState.activeMissileAlert.kind === 'strategic_ballistic'
                    ? '☢️'
                    : '⚡'}
              </span>
              <span className="truncate">
                {gameState.activeMissileAlert.intercepted
                  ? t('app.missileAlertIntercepted', {
                      company: gameState.activeMissileAlert.launcherCompany,
                      x: gameState.activeMissileAlert.targetX,
                      y: gameState.activeMissileAlert.targetY,
                    })
                  : gameState.activeMissileAlert.kind === 'strategic_ballistic'
                    ? t('app.missileAlertStrategic', {
                        company: gameState.activeMissileAlert.launcherCompany,
                        x: gameState.activeMissileAlert.targetX,
                        y: gameState.activeMissileAlert.targetY,
                      })
                    : t('app.missileAlertTactical', {
                        company: gameState.activeMissileAlert.launcherCompany,
                        x: gameState.activeMissileAlert.targetX,
                        y: gameState.activeMissileAlert.targetY,
                      })}
              </span>
            </button>
          )}

          {/* Powiadomienia akcji (Toast) */}
          {toast && (
            <div
              className={`absolute top-14 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-lg border shadow-xl text-xs font-medium backdrop-blur-md animate-fadeIn ${
                toast.ok
                  ? 'bg-emerald-950/90 border-emerald-400/50 text-emerald-200'
                  : 'bg-rose-950/90 border-rose-400/50 text-rose-200'
              }`}
            >
              {toast.text}
            </div>
          )}

          {/* Dolny pasek narzędziowy (Dock) */}
          <nav
            id="toolbar-dock"
            className={`absolute bottom-2.5 sm:bottom-3 left-2 sm:left-2.5 z-20 flex items-center gap-1.5 sm:gap-2 flex-nowrap overflow-x-auto no-scrollbar pt-2 pb-1.5 px-2 rounded-xl bg-[#0b0f17]/92 border border-[#243044] shadow-2xl backdrop-blur-md transition-all ${
              rightPanelOpen
                ? 'max-w-[calc(100%-408px)] lg:max-w-[calc(100%-430px)]'
                : 'right-14 md:right-auto max-w-[calc(100%-64px)]'
            }`}
          >
            {dockItems.map((item) => (
              <button
                key={item.key}
                type="button"
                title={item.label}
                onClick={() => {
                  if (item.key === 'finance') setFinanceInitialTab('pnl');
                  actions.setActiveModal(activeModal === item.key ? 'none' : item.key);
                }}
                className={`relative px-2 xl:px-2.5 py-1.5 xl:py-2 rounded-lg text-[11px] xl:text-xs font-medium flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors ${
                  activeModal === item.key
                    ? 'bg-amber-500/20 border border-amber-400/60 text-amber-300'
                    : 'bg-[#131b2b] hover:bg-[#1b263c] border border-[#212d42] text-slate-200'
                }`}
              >
                <span>{item.icon}</span>
                <span className="hidden sm:inline">{item.label}</span>
                {item.badge && item.badge > 0 ? (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-rose-500 text-white font-mono text-[10px] font-bold shadow animate-pulse pointer-events-none">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            ))}

            {isMultiplayer && (
              <button
                type="button"
                title={t('app.dockChatTitle')}
                onClick={() => {
                  const next = !chatOpen;
                  setSeenChatCount(chatTotalCount);
                  setChatOpen(next);
                }}
                className={`relative px-2 xl:px-2.5 py-1.5 xl:py-2 rounded-lg text-[11px] xl:text-xs font-medium flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors ${
                  chatOpen
                    ? 'bg-sky-500/20 border border-sky-400/70 text-sky-200'
                    : 'bg-[#131b2b] hover:bg-[#1b263c] border border-sky-500/35 text-slate-200'
                }`}
              >
                <span>💬</span>
                <span className="hidden sm:inline">{t('app.dockChat')}</span>
                {unreadChatCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-rose-500 text-white font-mono text-[10px] font-bold shadow animate-pulse pointer-events-none">
                    {unreadChatCount}
                  </span>
                )}
              </button>
            )}
          </nav>

          {/* Prawy panel inspektora działki/budynku zakotwiczony bezpiecznie w viewporcie na Desktopie */}
          {rightPanelOpen && (
            <aside
              id="right-inspector-panel"
              className="absolute top-2.5 right-2 sm:right-3 z-20 w-[340px] lg:w-[360px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-140px)] overflow-y-auto overflow-x-hidden rounded-2xl bg-[#111827]/96 border border-[#243044] shadow-2xl backdrop-blur-md p-3.5"
            >
              {sidePanelContent}
            </aside>
          )}
        </div>
      </div>

      {/* Kolejka powiadomień silnika (state.notifications -> auto-znikanie 4.8s) */}
      <NotificationToasts notifications={gameState.notifications} />

      {/* Wysuwana dolna szuflada na Telefonach */}
      {isMobile && sidePanelContent && (
        <BottomSheet
          title={
            selectedPlot?.building
              ? `${selectedPlot.building.icon} ${
                  (lang === 'en'
                    ? BUILDINGS_EN[selectedPlot.building.type]?.name
                    : undefined) ?? selectedPlot.building.name
                }`
              : t('app.plotSheetTitle', {
                  x: selectedPlot?.gridX ?? 0,
                  y: selectedPlot?.gridY ?? 0,
                })
          }
          onClose={handleCloseSidePanel}
        >
          {sidePanelContent}
        </BottomSheet>
      )}

      {/* Okna modalne makro-systemów (Lazy-loaded) */}
      {inspectedResource && (
        <PriceChartModal
          resource={
            gameState.resourcePrices.find((r) => r.type === inspectedResource.type) ??
            inspectedResource
          }
          onClose={() => actions.setInspectedResource(null)}
        />
      )}

      <Suspense fallback={<ModalFallback />}>
        {activeModal === 'newspaper' && (
          <NewspaperPanel
            gameState={gameState}
            onMarkRead={actions.markNewsRead}
            onFocusPlot={actions.focusPlot}
            onClose={() => actions.setActiveModal('none')}
          />
        )}

        {activeModal === 'tech' && (
          <TechTreePanel
            gameState={gameState}
            currentPlayer={currentPlayer}
            onResearchTech={actions.researchGlobalTech}
            onClose={() => actions.setActiveModal('none')}
          />
        )}

        {activeModal === 'entrepreneur' && (
          <EntrepreneurPanel
            gameState={gameState}
            currentPlayer={currentPlayer}
            onUnlockSkill={actions.unlockSkill}
            onClose={() => actions.setActiveModal('none')}
          />
        )}

        {activeModal === 'influence' && (
          <InfluencePanel
            gameState={gameState}
            currentPlayer={currentPlayer}
            onExecuteAction={actions.executeInfluence}
            onLobbyElection={actions.lobbyElection}
            onStartMissileTarget={() => actions.setTargetMode('missile')}
            onStartNuclearProject={actions.startNuclearProject}
            onStartNuclearStrikeTarget={() => actions.setTargetMode('nuke')}
            onStartSiloMissileTarget={
              gameState.settings.scenarioId === 'missile_warfare'
                ? (missileKind) => {
                    actions.setActiveModal('none');
                    actions.setTargetMode(
                      missileKind === 'strategic_ballistic' ? 'silo_strategic' : 'silo_tactical'
                    );
                  }
                : undefined
            }
            onCreateCoalition={actions.createCoalition}
            onInviteCoalition={actions.inviteCoalition}
            onRespondCoalitionInvite={actions.respondCoalitionInvite}
            onLeaveCoalition={actions.leaveCoalition}
            onToggleCoalitionGeology={actions.toggleCoalitionGeology}
            onProposeNAP={actions.proposeNAP}
            onAcceptNAP={actions.acceptNAP}
            onImposeEmbargo={actions.imposeEmbargo}
            onClose={() => actions.setActiveModal('none')}
          />
        )}

        {activeModal === 'finance' && (
          <FinancePanel
            gameState={gameState}
            currentPlayer={currentPlayer}
            initialTab={financeInitialTab}
            showTransportRoutes={showTransportRoutes}
            onToggleTransportRoutes={actions.toggleTransportRoutes}
            onTakeLoan={actions.takeLoan}
            onRepayLoan={actions.repayLoan}
            onSellStock={actions.sellWarehouseStock}
            onBuyStock={actions.buyWarehouseStock}
            onTradeCorporateStock={actions.tradeStock}
            onIssueBond={actions.issueBond}
            onBuyTreasuryBond={actions.buyTreasuryBond}
            onRedeemTreasuryBond={actions.redeemTreasuryBond}
            onGreyMarketAction={actions.greyMarketAction}
            onApplyAutoRepairTemplate={actions.applyAutoRepairTemplate}
            onTrainAllCrewsMax={actions.trainAllCrewsMax}
            onClose={() => actions.setActiveModal('none')}
          />
        )}

        {activeModal === 'contracts' && (
          <ContractsMarketPanel
            gameState={gameState}
            currentPlayer={currentPlayer}
            onPropose={actions.proposeContract}
            onAccept={actions.acceptContract}
            onReject={actions.rejectContract}
            onCancel={actions.cancelContract}
            onTransferCash={actions.transferCashB2B}
            onSubmitTender={actions.submitTenderDelivery}
            onRespondPlotOffer={actions.respondPlotOffer}
            onClose={() => actions.setActiveModal('none')}
          />
        )}

        {showTutorialModal && (
          <TutorialModal
            inLobby={isMultiplayer}
            onClose={() => actions.setShowTutorialModal(false)}
            onStartTrainingMap={
              !isMultiplayer
                ? () => {
                    actions.setShowTutorialModal(false);
                    actions.startQuickTutorialGame();
                  }
                : undefined
            }
          />
        )}

        {activeModal === 'leaderboard' && (
          <LeaderboardPanel
            gameState={gameState}
            activeProfile={activeProfile}
            onOpenAuth={() => actions.openAuthModal()}
            onOpenRegister={() => actions.openAuthModal('register')}
            onClose={() => actions.setActiveModal('none')}
          />
        )}

        {showVictoryModal && activeModal !== 'leaderboard' && (
          <VictoryModal
            gameState={gameState}
            currentPlayer={currentPlayer}
            isMultiplayer={isMultiplayer}
            isHost={isHost}
            isGuestProfile={activeProfile.isGuest}
            rewardSummary={lastMatchRewardSummary}
            onContinueEndless={actions.continueEndlessAfterVictory}
            onRematchMultiplayer={isMultiplayer && isHost ? actions.rematchMultiplayer : undefined}
            onOpenLeaderboard={() => {
              actions.setActiveModal('leaderboard');
            }}
            onOpenProfile={() => actions.setShowProfileModal(true)}
            onExitToMenu={actions.goToMenu}
          />
        )}

        {showAuthModal && (
          <AuthModal
            key={`play_${authModalMode}`}
            currentProfile={activeProfile}
            initialMode={authModalMode}
            onAuthenticated={(prof) => {
              actions.applyUpdatedProfile(prof);
              actions.setShowAuthModal(false);
            }}
            onClose={() => actions.setShowAuthModal(false)}
          />
        )}

        {showProfileModal && (
          <ProfileModal
            profile={activeProfile}
            onUpdateProfile={actions.applyUpdatedProfile}
            onOpenShop={() => actions.setShowShopModal(true)}
            onOpenBattlePass={() => actions.setShowBattlePassModal(true)}
            onOpenAuth={() => {
              actions.setShowProfileModal(false);
              actions.setShowAuthModal(true);
            }}
            onClose={() => actions.setShowProfileModal(false)}
          />
        )}

        {showShopModal && (
          <ShopModal
            profile={activeProfile}
            onUpdateProfile={actions.applyUpdatedProfile}
            onClose={() => actions.setShowShopModal(false)}
          />
        )}

        {showBattlePassModal && (
          <BattlePassModal
            profile={activeProfile}
            onUpdateProfile={actions.applyUpdatedProfile}
            onClose={() => actions.setShowBattlePassModal(false)}
          />
        )}
      </Suspense>

      {isMultiplayer && (
        <MultiplayerChatWidget
          messages={gameState.chatMessages ?? []}
          selectedPlot={selectedPlot}
          onSendMessage={actions.sendChatMessage}
          onFocusPlot={actions.focusPlot}
          isOpen={chatOpen}
          onOpenChange={(next) => {
            setSeenChatCount(chatTotalCount);
            setChatOpen(next);
          }}
          hideCollapsedToggle
        />
      )}

      {activeModal === 'save' && (
        <PauseSaveModal
          saveSlots={saveSlotsMeta}
          isMultiplayer={isMultiplayer}
          isRankedIronman={isRanked1h}
          rankedWeekKey={gameState.rankedWeekKey ?? gameState.settings.rankedWeekKey}
          performanceMode={performanceMode}
          onTogglePerformanceMode={actions.togglePerformanceMode}
          onSaveToSlot={actions.saveToSlot}
          onLoadFromSlot={actions.loadFromSlot}
          onExitToMenu={() => {
            actions.autosaveNow();
            actions.goToMenu();
          }}
          onClose={() => actions.setActiveModal('none')}
        />
      )}

      {showTutorial && (
        <QuickStart
          step={tutorialStep}
          onNext={actions.nextTutorialStep}
          onSkip={() => {
            trackEvent('tutorial_closed', { step: tutorialStep });
            actions.closeTutorial();
          }}
        />
      )}

      {gameState.disconnectAlert && (
        <DisconnectModal
          alert={gameState.disconnectAlert}
          isHost={!isMultiplayer || isHost}
          isMissileWarfare={gameState.settings.scenarioId === 'missile_warfare'}
          onPause={actions.pauseOnDisconnect}
          onTakeoverByAI={actions.takeoverDisconnectedPlayer}
          onDismiss={actions.dismissDisconnectAlert}
        />
      )}
    </div>
  );
};

export function App() {
  const phase = useGameStore((s) => s.phase);
  const gameSpeed = useGameStore((s) => s.gameState?.speed ?? 0);
  const isMultiplayer = useGameStore((s) => s.isMultiplayer);
  const isHost = useGameStore((s) => s.isHost);
  const lobbyGameStarted = useGameStore((s) => Boolean(s.lobbyState?.gameStarted));

  const [quickJoinRoomCode, setQuickJoinRoomCode] = useState<string | null>(null);
  const [inviteRoomCode, setInviteRoomCode] = useState<string | null>(() =>
    extractQuickJoinInviteCode()
  );
  const [showSplash, setShowSplash] = useState(() =>
    extractQuickJoinInviteCode() ? false : shouldShowSplashIntro()
  );

  const actions = useGameStore.getState();

  useEffect(() => {
    document.title = GAME_CONFIG.title;
    initTelemetryIfConfigured();

    // Jeśli wejście nastąpiło przez ?join=MD-XXXX, oczyść pasek adresu (stan inviteRoomCode zainicjalizowany w useState)
    const quickInvite = extractQuickJoinInviteCode(window.location.search);
    if (quickInvite) {
      try {
        const cleanUrl = `${window.location.pathname}${window.location.hash || '#/menu'}`;
        window.history.replaceState(null, '', cleanUrl);
      } catch {
        // Ignore history restrictions
      }
    } else {
      normalizeInitialHashIfEmpty();
    }

    useGameStore.getState().initNetworkListeners();

    const syncFromHash = () => {
      const route = parseHashRoute(window.location.hash, window.location.search);
      useGameStore.getState().applyHashRoute(route);
    };

    window.addEventListener('hashchange', syncFromHash);
    window.addEventListener('popstate', syncFromHash);

    const unsubscribeAuth = initAuthSessionListener({
      onProfileSynced: (prof) => {
        useGameStore.getState().applyUpdatedProfile(prof);
      },
      onPasswordRecovery: () => {
        useGameStore.getState().openAuthModal('set_new_password');
      },
      onSignedOut: (guest) => {
        useGameStore.getState().applyUpdatedProfile(guest);
      },
    });

    return () => {
      window.removeEventListener('hashchange', syncFromHash);
      window.removeEventListener('popstate', syncFromHash);
      unsubscribeAuth();
      audioManager.stopAll(0);
    };
  }, []);

  const isPreGameScreen =
    phase === 'MainMenu' ||
    phase === 'Setup' ||
    (phase === 'Lobby' && !lobbyGameStarted);
  const desiredTrack: AudioTrackKey = isPreGameScreen ? 'lobby' : 'gameplay';

  useEffect(() => {
    audioManager.setTrack(desiredTrack);
  }, [desiredTrack]);

  // Skróty klawiszowe (Spacja = pauza, 1-4 = prędkość, B = buduj, R = droga, C = klonuj, Esc = anuluj/zamknij)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const st = useGameStore.getState();
      if (st.phase !== 'Playing' || !st.gameState) return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        st.setSpeed(st.gameState.speed === 0 ? 1 : 0);
      } else if (e.key === '1') {
        st.setSpeed(0.5);
      } else if (e.key === '2') {
        st.setSpeed(1);
      } else if (e.key === '3') {
        st.setSpeed(2);
      } else if (e.key === '4') {
        st.setSpeed(5);
      } else if (e.code === 'KeyB') {
        const sp = st.selectedPlotId
          ? st.gameState.plots.find((p) => p.id === st.selectedPlotId)
          : null;
        if (sp && sp.ownerId === st.localPlayerId && !sp.building && !sp.hasRoad) {
          st.setShowBuildSelector(true);
        }
      } else if (e.code === 'KeyR') {
        st.setMapToolMode(st.mapToolMode === 'road_local' ? 'normal' : 'road_local');
      } else if (e.code === 'KeyC') {
        const sp = st.selectedPlotId
          ? st.gameState.plots.find((p) => p.id === st.selectedPlotId)
          : null;
        if (sp?.building && sp.ownerId === st.localPlayerId && !sp.building.destroyedRuins) {
          st.setCloneBlueprintSource({
            buildingId: sp.building.id,
            buildingType: sp.building.type,
            includeUpgrades: true,
          });
        }
      } else if (e.key === 'Escape') {
        if (st.targetMode) st.setTargetMode(null);
        else if (st.cloneBlueprintSource) st.setCloneBlueprintSource(null);
        else if (st.cloneBuildingType) st.setCloneBuildingType(null);
        else if (st.mapToolMode !== 'normal') st.setMapToolMode('normal');
        else if (st.areaSelectedPlotIds.length > 0) st.setAreaSelectedPlotIds([]);
        else if (st.showProfileModal) st.setShowProfileModal(false);
        else if (st.showAuthModal) st.setShowAuthModal(false);
        else if (st.showTutorialModal) st.setShowTutorialModal(false);
        else if (st.showUtilityPopover) st.setShowUtilityPopover(false);
        else if (st.inspectedResource) st.setInspectedResource(null);
        else if (st.activeModal !== 'none') st.setActiveModal('none');
        else if (st.showBuildSelector) {
          st.setHoveredBuildType(null);
          st.setShowBuildSelector(false);
        } else st.selectPlot(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useGameLoop(
    phase,
    gameSpeed,
    !isMultiplayer || isHost,
    actions.tickSimulation,
    actions.tickSecond
  );

  if (phase === 'MainMenu') {
    return (
      <MainMenuScreen
        showSplash={showSplash}
        onFinishSplash={() => setShowSplash(false)}
        inviteRoomCode={inviteRoomCode}
        onDismissInvite={() => setInviteRoomCode(null)}
        onSetQuickJoinRoomCode={setQuickJoinRoomCode}
      />
    );
  }

  if (phase === 'Setup') {
    return <SetupScreen />;
  }

  if (phase === 'Lobby' && !lobbyGameStarted) {
    return <LobbyScreen quickJoinRoomCode={quickJoinRoomCode} />;
  }

  return <PlayingScreen />;
}

export default App;
