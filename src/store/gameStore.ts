import { create } from 'zustand';
import { isRanked1hMode } from '../config/gameConfig';
import { type AchievementDefinition } from '../data/achievements';
import { computePvPDivision } from '../data/battlePass';
import { getUnlockedScenariosForProfile } from '../data/shopCatalog';
import {
  buildRanked1hLeagueGameSettings,
  buildWeeklyChallengeGameSettings,
  getRanked1hLeagueSpec,
  type WeeklyChallengeSpec,
} from '../data/weeklyChallenge';
import {
  applyPlayerAction,
  clearSaveSlot,
  getLatestSaveMeta,
  getMpHostAutosaveMeta,
  getRankedIronmanSaveMeta,
  hasSavedGame,
  initializeMultiplayerGame,
  initializeSinglePlayerGame,
  listSaveSlots,
  loadGameFromLocalStorage,
  loadGameFromSlot,
  loadLastMpSession,
  migrateGameStateInPlace,
  resolveSpeedVoteIfReadyOrExpired,
  saveGameToLocalStorage,
  saveGameToSlot,
  saveLastMpSession,
  stepGameSimulation,
} from '../engine/GameEngine';
import {
  applyUiThemeToDocument,
  evaluateLiveAchievements,
  getActiveProfile,
  recordCompletedMatchToProfile,
  toPlayerCard,
} from '../engine/profileManager';
import { getCurrentLanguage } from '../i18n';
import { localizeAchievement, localizeQuest } from '../i18n/dataTranslations';
import { formatMoney } from '../utils/formatters';
import type {
  ArchetypeId,
  BuildingType,
  GamePhase,
  GameSettings,
  GameSpeed,
  GameState,
  GovernmentKind,
  LastMpSession,
  LobbyState,
  MapHeatmapMode,
  Player,
  PlayerAction,
  PlayerQuestProgress,
  ResourcePrice,
  ResourceType,
  SaveSlotId,
  SaveSlotMeta,
  TollRate,
  UserAccountProfile,
} from '../engine/types';
import { submitLeaderboardResult } from '../network/leaderboardService';
import {
  startRanked1hRunCloud,
  syncMatchRewardToCloud,
  type CloudAuthModalMode,
} from '../network/authManager';
import { multiplayerManager, type SyncHealthStatus } from '../network/multiplayerManager';
import { refreshBuildingsRoadStatus } from '../engine/TransportSystem';
import {
  buildHashForModal,
  buildHashForMultiplayer,
  navigateHash,
  parseHashRoute,
  type ModalRouteKey,
  type MpModeView,
  type ParsedHashRoute,
} from '../utils/hashRouter';

export type ActiveModal =
  | 'none'
  | 'newspaper'
  | 'tech'
  | 'entrepreneur'
  | 'influence'
  | 'finance'
  | 'contracts'
  | 'leaderboard'
  | 'save';

interface ToastMessage {
  id: string;
  ok: boolean;
  text: string;
}

interface GameStoreState {
  phase: GamePhase;
  gameState: GameState | null;
  selectedPlotId: string | null;
  showBuildSelector: boolean;
  activeModal: ActiveModal;
  inspectedResource: ResourcePrice | null;
  showTutorial: boolean;
  tutorialStep: number;
  showVictoryModal: boolean;

  isMultiplayer: boolean;
  isHost: boolean;
  localPlayerId: string;
  lobbyState: LobbyState | null;
  initialRoomCode: string | null;
  mpLobbyTab: MpModeView;
  mpSyncHealth: SyncHealthStatus;
  performanceMode: boolean;

  toast: ToastMessage | null;
  kickedNotice: string | null;
  savedAvailable: boolean;
  saveSlotsMeta: SaveSlotMeta[];
  latestSaveMeta: SaveSlotMeta | null;
  rankedIronmanMeta: SaveSlotMeta | null;
  mpHostAutosaveMeta: SaveSlotMeta | null;
  lastMpSession: LastMpSession | null;
  showTransportRoutes: boolean;
  showUtilityPopover: boolean;
  heatmapMode: MapHeatmapMode;
  targetMode: 'missile' | 'nuke' | 'silo_tactical' | 'silo_strategic' | null;
  siloSourcePlotId: string | null;
  cloneBuildingType: BuildingType | null;
  focusRequest: { plotId: string; nonce: number } | null;
  showTutorialModal: boolean;
  pinnedResources: ResourceType[];

  // v6.0, v7.0 & v9.0 UI/Profile/QoL State
  activeProfile: UserAccountProfile;
  showAuthModal: boolean;
  authModalMode: CloudAuthModalMode;
  showProfileModal: boolean;
  showWeeklyModal: boolean;
  showShopModal: boolean;
  showBattlePassModal: boolean;
  lastMatchRewardSummary: {
    xpEarned: number;
    mCoinsEarned: number;
    bpXpEarned: number;
    rewardMultiplier: number;
    tooShortForCoins?: boolean;
    completedQuests: PlayerQuestProgress[];
    newlyUnlocked: AchievementDefinition[];
  } | null;
  recordedMatchEnded: boolean;
  mapToolMode: 'normal' | 'area_select' | 'road_local' | 'road_highway';
  areaSelectedPlotIds: string[];
  hoveredBuildType: BuildingType | null;
  cloneBlueprintSource: {
    buildingId: string;
    buildingType: BuildingType;
    includeUpgrades: boolean;
  } | null;

  setShowAuthModal: (show: boolean) => void;
  openAuthModal: (mode?: CloudAuthModalMode) => void;
  setShowProfileModal: (show: boolean) => void;
  setShowWeeklyModal: (show: boolean) => void;
  setShowShopModal: (show: boolean) => void;
  setShowBattlePassModal: (show: boolean) => void;
  refreshActiveProfile: () => void;
  applyUpdatedProfile: (profile: UserAccountProfile) => void;
  setMapToolMode: (mode: 'normal' | 'area_select' | 'road_local' | 'road_highway') => void;
  setAreaSelectedPlotIds: (ids: string[]) => void;
  setHoveredBuildType: (bType: BuildingType | null) => void;
  setCloneBlueprintSource: (
    src: { buildingId: string; buildingType: BuildingType; includeUpgrades: boolean } | null
  ) => void;

  setTargetMode: (
    mode: 'missile' | 'nuke' | 'silo_tactical' | 'silo_strategic' | null,
    sourcePlotId?: string | null
  ) => void;
  setCloneBuildingType: (bType: BuildingType | null) => void;
  focusPlot: (plotId: string) => void;
  setShowTutorialModal: (show: boolean) => void;
  togglePinResource: (res: ResourceType) => void;
  setPerformanceMode: (enabled: boolean) => void;
  togglePerformanceMode: () => void;

  goToMenu: () => void;
  goToSetup: () => void;
  goToMultiplayer: (tab?: MpModeView, roomCode?: string | null) => void;
  setMpLobbyTab: (tab: MpModeView) => void;
  openPreGameModal: (modal: ModalRouteKey) => void;
  closePreGameModal: () => void;
  applyHashRoute: (route: ParsedHashRoute) => void;
  startSinglePlayer: (
    settings: GameSettings,
    playerName: string,
    companyName: string,
    color: string,
    withTutorial: boolean,
    opts?: { archetype?: ArchetypeId }
  ) => void;
  startWeeklyChallengeGame: (spec?: WeeklyChallengeSpec) => void;
  startRanked1hLeagueGame: (opts?: {
    playerName?: string;
    companyName?: string;
    color?: string;
  }) => Promise<void>;
  resumeRanked1hGame: () => void;
  abandonRanked1hGame: () => void;
  resumeMpHostAutosave: () => void;
  rematchMultiplayer: () => void;
  dismissKickedNotice: () => void;
  continueSavedGame: () => void;
  saveCurrentGame: () => void;
  autosaveNow: () => void;
  saveToSlot: (slotId: SaveSlotId) => void;
  loadFromSlot: (slotId: SaveSlotId) => void;
  refreshSavesMeta: () => void;
  toggleTransportRoutes: () => void;
  setShowUtilityPopover: (show: boolean) => void;
  setHeatmapMode: (mode: MapHeatmapMode) => void;
  startQuickTutorialGame: () => void;

  initNetworkListeners: () => void;
  createMultiplayerRoom: (
    name: string,
    company: string,
    color: string,
    opts?: { archetype?: ArchetypeId; isPublic?: boolean; roomName?: string; roomPassword?: string }
  ) => Promise<void>;
  joinMultiplayerRoom: (
    code: string,
    name: string,
    company: string,
    color: string,
    opts?: { archetype?: ArchetypeId; password?: string }
  ) => Promise<void>;
  startMultiplayerMatch: () => void;
  requestFullSync: () => void;
  leaveMultiplayer: () => void;
  takeoverDisconnectedPlayer: (playerId: string) => void;
  pauseOnDisconnect: () => void;
  dismissDisconnectAlert: () => void;

  tickSimulation: () => void;
  tickSecond: () => void;

  selectPlot: (plotId: string | null) => void;
  setShowBuildSelector: (show: boolean) => void;
  setActiveModal: (modal: ActiveModal) => void;
  setInspectedResource: (res: ResourcePrice | null) => void;
  nextTutorialStep: () => void;
  closeTutorial: () => void;
  continueEndlessAfterVictory: () => void;
  markNewsRead: (articleId: string) => void;
  showToast: (ok: boolean, text: string) => void;

  dispatchAction: (action: PlayerAction) => void;
  setSpeed: (speed: GameSpeed) => void;
  requestSpeedChange: (speed: GameSpeed) => void;
  dismissSpeedRequest: () => void;
  startSpeedVote: (speed: GameSpeed) => void;
  castSpeedVote: (voteId: string, vote: 'for' | 'against') => void;
  buyPlot: (plotId: string) => void;
  sellPlot: (plotId: string) => void;
  surveyPlot: (plotId: string) => void;
  buildOnPlot: (plotId: string, buildingType: BuildingType) => void;
  demolishBuilding: (plotId: string) => void;
  rebuildRuins: (plotId: string) => void;
  repairBuilding: (buildingId: string) => void;
  setAutoRepair: (buildingId: string, enabled: boolean, threshold: number) => void;
  applyAutoRepairTemplate: (enabled: boolean, threshold: number, setAsDefault: boolean) => void;
  toggleStockpile: (buildingId: string) => void;
  setStockpileAllocation: (opts: {
    globalPercent?: number;
    resource?: ResourceType;
    resourcePercent?: number | null;
  }) => void;
  sellWarehouseStock: (resource: ResourceType, amount: number) => void;
  buyWarehouseStock: (resource: ResourceType, amount: number) => void;
  researchBuildingTech: (buildingId: string, nodeId: string) => void;
  hireWorkers: (buildingId: string, count: number) => void;
  fireWorkers: (buildingId: string, count: number) => void;
  trainWorkers: (buildingId: string) => void;
  trainWorkersMax: (buildingId: string) => void;
  trainAllCrewsMax: () => void;
  researchGlobalTech: (nodeId: string) => void;
  unlockSkill: (nodeId: string) => void;
  takeLoan: (amount: number, months: number) => void;
  repayLoan: (loanId: string) => void;
  proposeContract: (
    partnerId: string,
    resource: ResourceType,
    quantityPerTick: number,
    pricePerUnit: number,
    durationTicks: number,
    isSelling: boolean,
    opts?: {
      kind?: 'recurring' | 'spot' | 'barter' | 'standing';
      barterResource?: ResourceType;
      barterQtyPerTick?: number;
      openListing?: boolean;
    }
  ) => void;
  acceptContract: (contractId: string) => void;
  rejectContract: (contractId: string) => void;
  cancelContract: (contractId: string) => void;
  transferCashB2B: (recipientId: string, amount: number, note?: string) => void;
  executeInfluence: (
    actionId: string,
    targetPlayerId?: string,
    targetPlotId?: string,
    targetBuildingId?: string
  ) => void;
  launchTacticalMissile: (targetPlotId: string) => void;
  launchSiloMissile: (
    missileKind: 'tactical_emp' | 'strategic_ballistic',
    targetPlotId: string
  ) => void;
  startNuclearProject: () => void;
  launchNuclearStrike: (targetPlotId: string) => void;
  createCoalition: (name: string, tag: string, color: string) => void;
  inviteCoalition: (targetPlayerId: string) => void;
  respondCoalitionInvite: (coalitionId: string, accept: boolean) => void;
  leaveCoalition: () => void;
  toggleCoalitionGeology: () => void;
  proposeNAP: (targetPlayerId: string) => void;
  acceptNAP: (napId: string) => void;
  imposeEmbargo: (targetPlayerId: string) => void;
  submitTenderDelivery: (tenderId: string) => void;
  sendChatMessage: (
    text: string,
    pingPlot?: { plotId: string; gridX: number; gridY: number; label: string }
  ) => void;
  buildPlayerRoad: (plotId: string, roadClass?: 'local' | 'highway' | 'bridge') => void;
  setRoadPolicy: (
    plotId: string,
    opts: { tollRate?: TollRate; roadBlocked?: boolean; toggleBlockedPlayerId?: string }
  ) => void;
  surveyArea: (plotId: string) => void;
  buyServiceVehicle: (buildingId: string) => void;
  tradeStock: (targetCompanyId: string, shareDeltaPercent: number) => void;
  issueBond: (amount: number) => void;
  buyTreasuryBond: (amount: number) => void;
  redeemTreasuryBond: (bondId: string) => void;
  greyMarketAction: (
    actionId: 'black_arms' | 'black_fuel' | 'tax_shelter' | 'bribe_auditor'
  ) => void;
  proposePlotOffer: (
    plotId: string,
    offeredPrice: number,
    includeBuilding: boolean
  ) => void;
  respondPlotOffer: (
    offerId: string,
    response: 'accept' | 'reject' | 'counter',
    counterPrice?: number
  ) => void;
  // v6.0 & v7.0 dispatchers
  batchBuyPlots: (plotIds: string[]) => void;
  batchSurveyPlots: (plotIds: string[]) => void;
  batchBuildRoad: (plotIds: string[], roadClass: 'local' | 'highway' | 'bridge') => void;
  applyHighwayPolicyToAll: (tollRate: TollRate, roadBlocked: boolean) => void;
  cloneBuilding: (plotId: string, sourceBuildingId: string, includeUpgrades: boolean) => void;
  toggleInsurance: (buildingId: string) => void;
  toggleEmergencyFuelImport: (buildingId: string) => void;
  placeAuctionBid: (auctionId: string, bidAmount: number) => void;
  lobbyElection: (govKind: GovernmentKind, useInfluence: boolean) => void;
  revealFogPlot: (plotId: string) => void;
}

const PERFORMANCE_MODE_STORAGE_KEY = 'market_dominion_performance_mode_v1';

function loadInitialPerformanceMode(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(PERFORMANCE_MODE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function savePerformanceMode(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PERFORMANCE_MODE_STORAGE_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // Ignoruj błąd zapisu w środowiskach bez localStorage
  }
}

function cloneNestedResourceRecord(
  rec: Record<string, Partial<Record<GameState['resourcePrices'][number]['type'], number>>>
): Record<string, Partial<Record<GameState['resourcePrices'][number]['type'], number>>> {
  const out: Record<string, Partial<Record<GameState['resourcePrices'][number]['type'], number>>> = {};
  for (const k of Object.keys(rec)) {
    out[k] = { ...rec[k] };
  }
  return out;
}

/**
 * Szybkie płytko-strukturalne klonowanie stanu gry dla mutacji tickowych i akcji gracza.
 * Unika głębokiego `structuredClone` na tysiącach niezmiennych węzłów definicji technologii i pustych działek,
 * zachowując pełną izolację wszystkich mutowalnych struktur rozgrywki oraz referencyjną spójność dla delt MP.
 */
function cloneGameStateFast(state: GameState): GameState {
  const clonedPlots = state.plots.map((p) => {
    const b = p.building;
    const clonedBuilding = b
      ? {
          ...b,
          storage: { ...b.storage },
          status: { ...b.status },
          costs: { ...b.costs },
          productionPerTick: { ...b.productionPerTick },
          consumptionPerTick: { ...b.consumptionPerTick },
          activeHazard: b.activeHazard ? { ...b.activeHazard } : null,
          inputBuffers: b.inputBuffers
            ? Object.fromEntries(
                Object.entries(b.inputBuffers).map(([rk, buf]) => [rk, buf ? { ...buf } : buf])
              )
            : undefined,
          unlockedTechIds: b.unlockedTechIds ? [...b.unlockedTechIds] : [],
          ...(b.techTree ? { techTree: b.techTree.map((n) => ({ ...n })) } : {}),
        }
      : null;

    return {
      ...p,
      deposits: p.deposits.length > 0 ? p.deposits.map((d) => ({ ...d })) : p.deposits,
      surveyedBy: p.surveyedBy ? { ...p.surveyedBy } : {},
      blockedPlayers:
        p.blockedPlayers && p.blockedPlayers.length > 0 ? [...p.blockedPlayers] : p.blockedPlayers,
      activeSynergies:
        p.activeSynergies && p.activeSynergies.length > 0
          ? [...p.activeSynergies]
          : p.activeSynergies,
      building: clonedBuilding,
    };
  });

  const clonedPlayers = state.players.map((pl) => {
    const clonedGlobalTech: Player['globalTech'] = {};
    for (const tk of Object.keys(pl.globalTech)) {
      clonedGlobalTech[tk] = { ...pl.globalTech[tk] };
    }
    return {
      ...pl,
      influence: { ...pl.influence },
      globalTech: clonedGlobalTech,
      entrepreneurSkills: { ...pl.entrepreneurSkills },
      loans: pl.loans.map((l) => ({ ...l })),
      bonds: (pl.bonds ?? []).map((b) => ({ ...b })),
      warehouseStockpile: { ...pl.warehouseStockpile },
      stockLocations: pl.stockLocations ? cloneNestedResourceRecord(pl.stockLocations) : undefined,
      stockpileAllocation: pl.stockpileAllocation
        ? {
            globalPercent: pl.stockpileAllocation.globalPercent,
            byResource: { ...pl.stockpileAllocation.byResource },
          }
        : undefined,
      defaultAutoRepair: { ...pl.defaultAutoRepair },
      spiedPlayers: { ...pl.spiedPlayers },
      actionCooldowns: { ...pl.actionCooldowns },
      financialHistory: [...pl.financialHistory],
      lastTickRevenueByCategory: { ...pl.lastTickRevenueByCategory },
      lastTickCostsByCategory: { ...pl.lastTickCostsByCategory },
      lastTickTaxes: { ...pl.lastTickTaxes },
      pinnedResources: pl.pinnedResources ? [...pl.pinnedResources] : undefined,
      secretGoals: pl.secretGoals ? pl.secretGoals.map((g) => ({ ...g })) : undefined,
      revealedFogPlots: pl.revealedFogPlots ? { ...pl.revealedFogPlots } : undefined,
      skillMilestonesEarned: pl.skillMilestonesEarned ? [...pl.skillMilestonesEarned] : undefined,
      statsAccum: pl.statsAccum ? { ...pl.statsAccum } : undefined,
    };
  });

  return {
    ...state,
    time: { ...state.time },
    settings: {
      ...state.settings,
      mutators: state.settings.mutators ? { ...state.settings.mutators } : undefined,
      weeklyBannedBuildings: state.settings.weeklyBannedBuildings
        ? [...state.settings.weeklyBannedBuildings]
        : undefined,
    },
    players: clonedPlayers,
    plots: clonedPlots,
    resourcePrices: state.resourcePrices.map((rp) => ({
      ...rp,
      history: [...rp.history],
      candles:
        rp.candles.length > 0
          ? rp.candles.slice(0, -1).concat({ ...rp.candles[rp.candles.length - 1] })
          : [],
    })),
    activeEvents: state.activeEvents.map((ev) => ({ ...ev })),
    pendingForecasts: state.pendingForecasts.map((f) => ({ ...f })),
    news: [...state.news],
    contracts: state.contracts.map((c) => ({ ...c })),
    cashTransfers: state.cashTransfers ? [...state.cashTransfers] : undefined,
    plotOffers: state.plotOffers.map((o) => ({ ...o })),
    vehicles: state.vehicles.map((v) => ({ ...v })),
    transportLines: [...state.transportLines],
    dispatches: (state.dispatches ?? []).map((d) => ({ ...d })),
    fuelDeliveries: state.fuelDeliveries ? [...state.fuelDeliveries] : undefined,
    b2bRoutes: state.b2bRoutes ? [...state.b2bRoutes] : undefined,
    stocks: (state.stocks ?? []).map((s) => ({
      ...s,
      priceHistory: [...s.priceHistory],
      holdings: { ...s.holdings },
    })),
    coalitions: (state.coalitions ?? []).map((c) => ({
      ...c,
      memberIds: [...c.memberIds],
      invitedPlayerIds: [...c.invitedPlayerIds],
    })),
    naps: (state.naps ?? []).map((n) => ({ ...n })),
    embargoes: (state.embargoes ?? []).map((e) => ({ ...e })),
    patents: (state.patents ?? []).map((p) => ({ ...p })),
    tenders: (state.tenders ?? []).map((t) => ({
      ...t,
      deliveredByPlayer: Object.fromEntries(
        Object.entries(t.deliveredByPlayer).map(([pid, rec]) => [pid, { ...rec }])
      ),
    })),
    marketCycles: state.marketCycles
      ? state.marketCycles.map((mc) => ({ ...mc, history: [...mc.history] }))
      : undefined,
    blastEffects: state.blastEffects ? state.blastEffects.map((b) => ({ ...b })) : undefined,
    chatMessages: state.chatMessages ? [...state.chatMessages] : undefined,
    activeLaws: [...state.activeLaws],
    notifications: [...state.notifications],
    government: state.government
      ? { ...state.government, lobbyVotes: { ...state.government.lobbyVotes } }
      : undefined,
    liveAuction: state.liveAuction ? { ...state.liveAuction } : null,
    matchStatsHistory: state.matchStatsHistory ? [...state.matchStatsHistory] : undefined,
    activeBreakthrough: state.activeBreakthrough ? { ...state.activeBreakthrough } : null,
    missileFlights: state.missileFlights ? state.missileFlights.map((m) => ({ ...m })) : undefined,
    activeMissileAlert: state.activeMissileAlert ? { ...state.activeMissileAlert } : null,
    disconnectAlert: state.disconnectAlert ? { ...state.disconnectAlert } : null,
    speedRequest: state.speedRequest ? { ...state.speedRequest } : null,
  };
}

const initialRoute: ParsedHashRoute =
  typeof window !== 'undefined'
    ? parseHashRoute(window.location.hash, window.location.search)
    : { screen: 'menu' };
const initialActiveProfile = getActiveProfile();
applyUiThemeToDocument(initialActiveProfile.uiThemeId);

function findCameraAnchorPlotId(state: GameState, playerId: string): string | null {
  const hq = state.plots.find((p) => p.ownerId === playerId && p.building?.type === 'corporateHQ');
  if (hq) return hq.id;
  const anyBldg = state.plots.find((p) => p.ownerId === playerId && p.building !== null);
  if (anyBldg) return anyBldg.id;
  const anyOwned = state.plots.find((p) => p.ownerId === playerId);
  if (anyOwned) return anyOwned.id;
  const urban = state.plots.find((p) => p.terrain === 'urban');
  if (urban) return urban.id;
  const mid = Math.floor(state.plots.length / 2);
  return state.plots[mid]?.id ?? null;
}

function finalizeMatchRewardsAndLeaderboard(
  state: GameState,
  me: Player,
  set: (partial: Partial<GameStoreState>) => void,
  get: () => GameStoreState
): void {
  if (get().recordedMatchEnded) return;
  const isRanked1h = isRanked1hMode(state.settings.mode);
  if (isRanked1h) {
    clearSaveSlot('ranked_ironman');
  }
  void submitLeaderboardResult({
    playerName: me.name,
    companyName: me.companyName,
    netWorth: me.netWorth,
    strategy: me.dominantStrategy,
    mode: state.settings.mode,
    scenarioId: state.settings.scenarioId,
    weekKey: state.rankedWeekKey ?? state.settings.rankedWeekKey,
    rankedRunId: state.rankedRunId,
  });
  const reward = recordCompletedMatchToProfile(state, me);
  set({
    recordedMatchEnded: true,
    rankedIronmanMeta: getRankedIronmanSaveMeta(),
    lastMatchRewardSummary: {
      xpEarned: reward.xpEarned,
      mCoinsEarned: reward.mCoinsEarned,
      bpXpEarned: reward.bpXpEarned,
      rewardMultiplier: reward.rewardMultiplier,
      tooShortForCoins: reward.tooShortForCoins,
      completedQuests: reward.completedQuests,
      newlyUnlocked: reward.newlyUnlocked,
    },
    activeProfile: reward.profile,
  });

  if (reward.profile.isCloudVerified) {
    const isCoalitionWin = Boolean(
      state.winningCoalitionId &&
        (state.coalitions ?? [])
          .find((c) => c.id === state.winningCoalitionId)
          ?.memberIds.includes(me.id)
    );
    const won = state.winnerId === me.id || isCoalitionWin;
    void syncMatchRewardToCloud({
      state,
      player: me,
      won,
      score: Math.max(0, Math.round(me.netWorth / 1000)),
      xpEarned: reward.xpEarned,
      mCoinsEarned: reward.mCoinsEarned,
      bpXpEarned: reward.bpXpEarned,
      localProfile: reward.profile,
    }).then((syncedProfile) => {
      if (syncedProfile) {
        set({ activeProfile: syncedProfile });
      }
    });
  }
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  phase:
    initialRoute.screen === 'singleplayer'
      ? 'Setup'
      : initialRoute.screen === 'multiplayer'
        ? 'Lobby'
        : 'MainMenu',
  gameState: null,
  selectedPlotId: null,
  showBuildSelector: false,
  activeModal:
    initialRoute.screen === 'modal' && initialRoute.modal === 'leaderboard'
      ? 'leaderboard'
      : 'none',
  inspectedResource: null,
  showTutorial: false,
  tutorialStep: 0,
  showVictoryModal: false,

  isMultiplayer: initialRoute.screen === 'multiplayer',
  isHost: false,
  localPlayerId: 'player_1',
  lobbyState: null,
  initialRoomCode: initialRoute.screen === 'multiplayer' ? initialRoute.roomCode : null,
  mpLobbyTab: initialRoute.screen === 'multiplayer' ? initialRoute.mpTab : 'choose',
  mpSyncHealth: 'stable',
  performanceMode: loadInitialPerformanceMode(),

  toast: null,
  kickedNotice: null,
  savedAvailable: hasSavedGame(),
  saveSlotsMeta: listSaveSlots(),
  latestSaveMeta: getLatestSaveMeta(),
  rankedIronmanMeta: getRankedIronmanSaveMeta(),
  mpHostAutosaveMeta: getMpHostAutosaveMeta(),
  lastMpSession: loadLastMpSession(),
  showTransportRoutes: true,
  showUtilityPopover: false,
  heatmapMode: 'standard',
  targetMode: null,
  siloSourcePlotId: null,
  cloneBuildingType: null,
  focusRequest: null,
  showTutorialModal: initialRoute.screen === 'modal' && initialRoute.modal === 'guide',
  pinnedResources: ['coal', 'steel', 'oil', 'gold'],

  activeProfile: initialActiveProfile,
  showAuthModal: false,
  authModalMode: 'login',
  showProfileModal: initialRoute.screen === 'modal' && initialRoute.modal === 'profile',
  showWeeklyModal: initialRoute.screen === 'modal' && initialRoute.modal === 'weekly',
  showShopModal: initialRoute.screen === 'modal' && initialRoute.modal === 'shop',
  showBattlePassModal: initialRoute.screen === 'modal' && initialRoute.modal === 'battlepass',
  lastMatchRewardSummary: null,
  recordedMatchEnded: false,
  mapToolMode: 'normal',
  areaSelectedPlotIds: [],
  hoveredBuildType: null,
  cloneBlueprintSource: null,

  setShowAuthModal: (show) =>
    set((prev) => ({
      showAuthModal: show,
      authModalMode:
        show && !prev.activeProfile.isGuest && prev.activeProfile.isCloudVerified
          ? 'settings'
          : 'login',
    })),
  openAuthModal: (mode) =>
    set((prev) => ({
      showAuthModal: true,
      authModalMode:
        mode ??
        (!prev.activeProfile.isGuest && prev.activeProfile.isCloudVerified
          ? 'settings'
          : 'login'),
    })),
  setShowProfileModal: (show) => set({ showProfileModal: show }),
  setShowWeeklyModal: (show) => set({ showWeeklyModal: show }),
  setShowShopModal: (show) => set({ showShopModal: show }),
  setShowBattlePassModal: (show) => set({ showBattlePassModal: show }),
  refreshActiveProfile: () => {
    const p = getActiveProfile();
    applyUiThemeToDocument(p.uiThemeId);
    set({ activeProfile: p });
  },
  applyUpdatedProfile: (profile) => {
    applyUiThemeToDocument(profile.uiThemeId);
    set({ activeProfile: profile });
    if (get().isMultiplayer && get().phase === 'Lobby') {
      multiplayerManager.updateLocalLobbyProfile({ playerCard: toPlayerCard(profile) });
    }
  },
  setMapToolMode: (mode) =>
    set({
      mapToolMode: mode,
      areaSelectedPlotIds: mode === 'area_select' ? get().areaSelectedPlotIds : [],
      cloneBuildingType: null,
      cloneBlueprintSource: null,
      targetMode: null,
    }),
  setAreaSelectedPlotIds: (ids) => set({ areaSelectedPlotIds: ids }),
  setHoveredBuildType: (bType) => set({ hoveredBuildType: bType }),
  setCloneBlueprintSource: (src) =>
    set({
      cloneBlueprintSource: src,
      cloneBuildingType: src ? src.buildingType : null,
      mapToolMode: 'normal',
      targetMode: null,
    }),

  goToMenu: () => {
    multiplayerManager.disconnect();
    set({
      phase: 'MainMenu',
      isMultiplayer: false,
      isHost: false,
      lobbyState: null,
      activeModal: 'none',
      showShopModal: false,
      showBattlePassModal: false,
      showProfileModal: false,
      showTutorialModal: false,
      showWeeklyModal: false,
      showAuthModal: false,
      mapToolMode: 'normal',
      areaSelectedPlotIds: [],
      cloneBlueprintSource: null,
      cloneBuildingType: null,
      recordedMatchEnded: false,
      lastMatchRewardSummary: null,
      savedAvailable: hasSavedGame(),
      saveSlotsMeta: listSaveSlots(),
      latestSaveMeta: getLatestSaveMeta(),
      lastMpSession: loadLastMpSession(),
      activeProfile: getActiveProfile(),
    });
    navigateHash('#/menu');
  },

  goToSetup: () => {
    set({
      phase: 'Setup',
      activeModal: 'none',
      showShopModal: false,
      showBattlePassModal: false,
      showProfileModal: false,
      showTutorialModal: false,
      showWeeklyModal: false,
    });
    navigateHash('#/singleplayer');
  },

  goToMultiplayer: (tab = 'choose', roomCode = null) => {
    set({
      phase: 'Lobby',
      isMultiplayer: true,
      isHost: false,
      lobbyState: null,
      gameState: null,
      activeModal: 'none',
      initialRoomCode: roomCode ?? null,
      mpLobbyTab: tab,
      showShopModal: false,
      showBattlePassModal: false,
      showProfileModal: false,
      showTutorialModal: false,
      showWeeklyModal: false,
      lastMpSession: loadLastMpSession(),
    });
    navigateHash(buildHashForMultiplayer(tab, roomCode));
  },

  setMpLobbyTab: (tab) => {
    set({ mpLobbyTab: tab });
    navigateHash(buildHashForMultiplayer(tab, get().initialRoomCode));
  },

  openPreGameModal: (modal) => {
    set({
      activeModal: modal === 'leaderboard' ? 'leaderboard' : 'none',
      showShopModal: modal === 'shop',
      showBattlePassModal: modal === 'battlepass',
      showProfileModal: modal === 'profile',
      showTutorialModal: modal === 'guide',
      showWeeklyModal: modal === 'weekly',
    });
    navigateHash(buildHashForModal(modal));
  },

  closePreGameModal: () => {
    const { phase, mpLobbyTab, initialRoomCode } = get();
    set({
      activeModal: 'none',
      showShopModal: false,
      showBattlePassModal: false,
      showProfileModal: false,
      showTutorialModal: false,
      showWeeklyModal: false,
    });
    if (phase === 'Setup') {
      navigateHash('#/singleplayer');
    } else if (phase === 'Lobby') {
      navigateHash(buildHashForMultiplayer(mpLobbyTab, initialRoomCode));
    } else {
      navigateHash('#/menu');
    }
  },

  applyHashRoute: (route) => {
    const st = get();
    if (route.screen === 'play') {
      return;
    }

    if (st.phase === 'Playing') {
      if (!st.isMultiplayer && st.gameState) {
        st.autosaveNow();
      }
      if (st.isMultiplayer) {
        multiplayerManager.disconnect();
      }
    } else if (st.phase === 'Lobby' && route.screen !== 'multiplayer' && route.screen !== 'modal') {
      multiplayerManager.disconnect();
    }

    if (route.screen === 'menu') {
      set({
        phase: 'MainMenu',
        isMultiplayer: false,
        isHost: false,
        lobbyState: null,
        activeModal: 'none',
        showShopModal: false,
        showBattlePassModal: false,
        showProfileModal: false,
        showTutorialModal: false,
        showWeeklyModal: false,
        showAuthModal: false,
        savedAvailable: hasSavedGame(),
        saveSlotsMeta: listSaveSlots(),
        latestSaveMeta: getLatestSaveMeta(),
        lastMpSession: loadLastMpSession(),
        activeProfile: getActiveProfile(),
      });
      return;
    }

    if (route.screen === 'singleplayer') {
      set({
        phase: 'Setup',
        isMultiplayer: false,
        isHost: false,
        lobbyState: null,
        activeModal: 'none',
        showShopModal: false,
        showBattlePassModal: false,
        showProfileModal: false,
        showTutorialModal: false,
        showWeeklyModal: false,
        showAuthModal: false,
      });
      return;
    }

    if (route.screen === 'multiplayer') {
      set((prev) => ({
        phase: 'Lobby',
        isMultiplayer: true,
        lobbyState: prev.phase === 'Lobby' ? prev.lobbyState : null,
        gameState: prev.phase === 'Lobby' ? prev.gameState : null,
        mpLobbyTab: route.mpTab,
        initialRoomCode: route.roomCode ?? prev.initialRoomCode,
        activeModal: 'none',
        showShopModal: false,
        showBattlePassModal: false,
        showProfileModal: false,
        showTutorialModal: false,
        showWeeklyModal: false,
        showAuthModal: false,
        lastMpSession: loadLastMpSession(),
      }));
      return;
    }

    // route.screen === 'modal'
    set((prev) => ({
      phase: prev.phase === 'Playing' ? 'MainMenu' : prev.phase,
      activeModal: route.modal === 'leaderboard' ? 'leaderboard' : 'none',
      showShopModal: route.modal === 'shop',
      showBattlePassModal: route.modal === 'battlepass',
      showProfileModal: route.modal === 'profile',
      showTutorialModal: route.modal === 'guide',
      showWeeklyModal: route.modal === 'weekly',
    }));
  },

  startSinglePlayer: (settings, playerName, companyName, color, withTutorial, opts) => {
    if (isRanked1hMode(settings.mode)) {
      void get().startRanked1hLeagueGame({ playerName, companyName, color });
      return;
    }
    const profile = getActiveProfile();
    const gs = initializeSinglePlayerGame(settings, playerName, companyName, color, {
      archetype: opts?.archetype ?? 'standard',
      playerCard: toPlayerCard(profile),
    });
    saveGameToSlot('autosave', gs);
    const anchor = findCameraAnchorPlotId(gs, 'player_1');
    set({
      phase: 'Playing',
      gameState: gs,
      localPlayerId: 'player_1',
      isMultiplayer: false,
      isHost: true,
      selectedPlotId: null,
      showBuildSelector: false,
      activeModal: 'none',
      showTutorial: withTutorial,
      tutorialStep: 0,
      showVictoryModal: false,
      recordedMatchEnded: false,
      lastMatchRewardSummary: null,
      mapToolMode: 'normal',
      areaSelectedPlotIds: [],
      cloneBlueprintSource: null,
      focusRequest: anchor ? { plotId: anchor, nonce: Date.now() } : null,
      savedAvailable: true,
      saveSlotsMeta: listSaveSlots(),
      latestSaveMeta: getLatestSaveMeta(),
    });
    navigateHash('#/play');
  },

  startRanked1hLeagueGame: async (opts) => {
    const en = getCurrentLanguage() === 'en';
    const profile = getActiveProfile();
    const spec = getRanked1hLeagueSpec();
    const settings = buildRanked1hLeagueGameSettings(spec);
    const playerName = (opts?.playerName?.trim() || profile.nick || (en ? 'CEO' : 'Prezes')).slice(0, 24);
    const companyName = (opts?.companyName?.trim() || profile.companyName || 'Dominion Capital S.A.').slice(0, 36);
    const color = opts?.color || '#f59e0b';

    const gs = initializeSinglePlayerGame(settings, playerName, companyName, color, {
      archetype: 'standard',
      playerCard: toPlayerCard(profile),
    });

    if (!profile.isGuest && profile.isCloudVerified) {
      const reg = await startRanked1hRunCloud(spec.weekKey);
      if (reg.ok && reg.runId) {
        gs.rankedRunId = reg.runId;
      }
    }

    saveGameToSlot('ranked_ironman', gs);
    const anchor = findCameraAnchorPlotId(gs, 'player_1');
    set({
      phase: 'Playing',
      gameState: gs,
      localPlayerId: 'player_1',
      isMultiplayer: false,
      isHost: true,
      selectedPlotId: null,
      showBuildSelector: false,
      showWeeklyModal: false,
      activeModal: 'none',
      showTutorial: false,
      tutorialStep: 0,
      showVictoryModal: false,
      recordedMatchEnded: false,
      lastMatchRewardSummary: null,
      mapToolMode: 'normal',
      areaSelectedPlotIds: [],
      cloneBlueprintSource: null,
      focusRequest: anchor ? { plotId: anchor, nonce: Date.now() } : null,
      rankedIronmanMeta: getRankedIronmanSaveMeta(),
    });
    navigateHash('#/play');
    get().showToast(
      true,
      profile.isGuest
        ? en
          ? `🏆 Ranked 1h (${spec.weekKey}) started in Guest Training mode — sign in to post official leaderboard scores.`
          : `🏆 Liga 1h (${spec.weekKey}) uruchomiona w trybie treningowym Gościa — zaloguj się, aby trafiać do oficjalnego rankingu.`
        : en
          ? `🏆 Official 1h Hardcore League (${spec.weekKey}) started! 60:00 · 1× · Self-sufficient.`
          : `🏆 Oficjalna Liga 1h Hardcore (${spec.weekKey}) rozpoczęta! 60:00 · 1× · Własna produkcja.`
    );
  },

  resumeRanked1hGame: () => {
    const en = getCurrentLanguage() === 'en';
    const loaded = loadGameFromSlot('ranked_ironman');
    if (!loaded || !isRanked1hMode(loaded.settings.mode) || loaded.challengeCompleted) {
      clearSaveSlot('ranked_ironman');
      set({ rankedIronmanMeta: null });
      get().showToast(
        false,
        en ? 'No active Ranked 1h Ironman session found.' : 'Brak aktywnej sesji Ironman Ligi 1h.'
      );
      return;
    }
    multiplayerManager.disconnect();
    migrateGameStateInPlace(loaded);
    const anchor = findCameraAnchorPlotId(loaded, loaded.currentPlayerId);
    set({
      phase: 'Playing',
      gameState: loaded,
      localPlayerId: loaded.currentPlayerId,
      isMultiplayer: false,
      isHost: true,
      selectedPlotId: null,
      activeModal: 'none',
      showVictoryModal: false,
      recordedMatchEnded: false,
      focusRequest: anchor ? { plotId: anchor, nonce: Date.now() } : null,
    });
    navigateHash('#/play');
    get().showToast(
      true,
      en ? '🏆 Resumed Ranked 1h Ironman session.' : '🏆 Wznowiono sesję Ironman Ligi 1h.'
    );
  },

  abandonRanked1hGame: () => {
    const en = getCurrentLanguage() === 'en';
    clearSaveSlot('ranked_ironman');
    set({ rankedIronmanMeta: null });
    get().showToast(
      true,
      en ? 'Ranked 1h Ironman session cleared.' : 'Usunięto aktywną sesję Ironman Ligi 1h.'
    );
  },

  resumeMpHostAutosave: () => {
    const en = getCurrentLanguage() === 'en';
    const loaded = loadGameFromSlot('mp_host_autosave');
    if (!loaded) {
      clearSaveSlot('mp_host_autosave');
      set({ mpHostAutosaveMeta: null });
      get().showToast(false, en ? 'MP Host autosave is empty.' : 'Autozapis Hosta MP jest pusty.');
      return;
    }
    migrateGameStateInPlace(loaded);
    const anchor = findCameraAnchorPlotId(loaded, loaded.currentPlayerId);
    set({
      phase: 'Playing',
      gameState: loaded,
      localPlayerId: loaded.currentPlayerId,
      isMultiplayer: false,
      isHost: true,
      selectedPlotId: null,
      activeModal: 'none',
      showVictoryModal: false,
      focusRequest: anchor ? { plotId: anchor, nonce: Date.now() } : null,
    });
    navigateHash('#/play');
    get().showToast(
      true,
      en
        ? 'Restored MP Host autosave locally (continue solo/vs AI or review empire).'
        : 'Przywrócono autozapis Hosta MP (możesz kontynuować partię lokalnie).'
    );
  },

  rematchMultiplayer: () => {
    const { isMultiplayer, isHost, lobbyState } = get();
    if (!isMultiplayer || !isHost || !lobbyState) return;
    get().startMultiplayerMatch();
  },

  dismissKickedNotice: () => set({ kickedNotice: null }),

  startWeeklyChallengeGame: (spec) => {
    const profile = getActiveProfile();
    const settings = buildWeeklyChallengeGameSettings(spec);
    const gs = initializeSinglePlayerGame(
      settings,
      profile.nick,
      `${profile.nick} Capital`,
      '#f59e0b',
      {
        archetype: 'standard',
        playerCard: toPlayerCard(profile),
      }
    );
    saveGameToSlot('autosave', gs);
    set({
      phase: 'Playing',
      gameState: gs,
      localPlayerId: 'player_1',
      isMultiplayer: false,
      isHost: true,
      selectedPlotId: null,
      showBuildSelector: false,
      showWeeklyModal: false,
      activeModal: 'none',
      showTutorial: false,
      showVictoryModal: false,
      recordedMatchEnded: false,
      lastMatchRewardSummary: null,
      mapToolMode: 'normal',
      areaSelectedPlotIds: [],
      cloneBlueprintSource: null,
      savedAvailable: true,
      saveSlotsMeta: listSaveSlots(),
      latestSaveMeta: getLatestSaveMeta(),
    });
    navigateHash('#/play');
  },

  startQuickTutorialGame: () => {
    const gs = initializeSinglePlayerGame(
      {
        mode: 'endless',
        playerCount: 1,
        aiDifficulty: 1,
        mapSize: 20,
        challengeDurationSeconds: 0,
        economyMultiplier: 1.0,
        disastersEnabled: false,
        victoryMode: 'solo',
        dominationThreshold: 75,
      },
      'Prezes',
      'Akademia Biznesu S.A.',
      '#10b981'
    );
    saveGameToSlot('autosave', gs);
    set({
      phase: 'Playing',
      gameState: gs,
      localPlayerId: 'player_1',
      isMultiplayer: false,
      isHost: true,
      showTutorial: true,
      showTutorialModal: false,
      tutorialStep: 0,
      activeModal: 'none',
      showVictoryModal: false,
      savedAvailable: true,
      saveSlotsMeta: listSaveSlots(),
      latestSaveMeta: getLatestSaveMeta(),
    });
    navigateHash('#/play');
  },

  continueSavedGame: () => {
    const en = getCurrentLanguage() === 'en';
    const loaded = loadGameFromLocalStorage();
    if (!loaded) {
      get().showToast(false, en ? 'Failed to load saved match.' : 'Nie udało się wczytać zapisanej gry.');
      return;
    }
    migrateGameStateInPlace(loaded);
    const anchor = findCameraAnchorPlotId(loaded, loaded.currentPlayerId);
    set({
      phase: 'Playing',
      gameState: loaded,
      localPlayerId: loaded.currentPlayerId,
      isMultiplayer: false,
      isHost: true,
      selectedPlotId: null,
      showBuildSelector: false,
      activeModal: 'none',
      showTutorial: false,
      showVictoryModal: false,
      recordedMatchEnded: false,
      lastMatchRewardSummary: null,
      mapToolMode: 'normal',
      areaSelectedPlotIds: [],
      cloneBlueprintSource: null,
      focusRequest: anchor ? { plotId: anchor, nonce: Date.now() } : null,
    });
    navigateHash('#/play');
  },

  saveCurrentGame: () => {
    const en = getCurrentLanguage() === 'en';
    const gs = get().gameState;
    if (!gs) return;
    if (isRanked1hMode(gs.settings.mode)) {
      get().showToast(
        false,
        en
          ? 'Ranked 1h Ironman: manual save slots are disabled (continuous auto-save active).'
          : 'Liga 1h Ironman: ręczne sloty zapisu są zablokowane (działa ciągły autozapis sesji).'
      );
      return;
    }
    const ok = saveGameToLocalStorage(gs);
    set({
      savedAvailable: hasSavedGame(),
      saveSlotsMeta: listSaveSlots(),
      latestSaveMeta: getLatestSaveMeta(),
    });
    get().showToast(
      ok,
      ok
        ? en
          ? 'Match saved to Slot 1.'
          : 'Gra zapisana w Slocie 1.'
        : en
          ? 'Failed to save match state.'
          : 'Błąd zapisu stanu gry.'
    );
  },

  autosaveNow: () => {
    const { gameState, isMultiplayer, isHost, phase } = get();
    if (!gameState || phase !== 'Playing') return;
    if (isMultiplayer) {
      if (isHost && !gameState.winnerId && !gameState.challengeCompleted) {
        if (saveGameToSlot('mp_host_autosave', gameState)) {
          set({ mpHostAutosaveMeta: getMpHostAutosaveMeta() });
        }
      }
      return;
    }
    if (isRanked1hMode(gameState.settings.mode)) {
      if (gameState.challengeCompleted) return;
      if (saveGameToSlot('ranked_ironman', gameState)) {
        set({ rankedIronmanMeta: getRankedIronmanSaveMeta() });
      }
      return;
    }
    if (saveGameToSlot('autosave', gameState)) {
      set({
        savedAvailable: hasSavedGame(),
        saveSlotsMeta: listSaveSlots(),
        latestSaveMeta: getLatestSaveMeta(),
      });
    } else {
      const en = getCurrentLanguage() === 'en';
      get().showToast(
        false,
        en
          ? 'Autosave failed: browser storage quota full. Delete an old save slot.'
          : 'Autozapis nie powiódł się: pełna pamięć przeglądarki. Usuń starszy slot zapisu.'
      );
    }
  },

  saveToSlot: (slotId) => {
    const en = getCurrentLanguage() === 'en';
    const gs = get().gameState;
    if (!gs) return;
    if (isRanked1hMode(gs.settings.mode)) {
      get().showToast(
        false,
        en
          ? 'Ranked 1h Ironman: manual save slots are disabled.'
          : 'Liga 1h Ironman: ręczne sloty zapisu są zablokowane.'
      );
      return;
    }
    const ok = saveGameToSlot(slotId, gs);
    set({
      savedAvailable: hasSavedGame(),
      saveSlotsMeta: listSaveSlots(),
      latestSaveMeta: getLatestSaveMeta(),
    });
    get().showToast(
      ok,
      ok
        ? en
          ? 'Match saved.'
          : 'Zapisano stan gry.'
        : en
          ? 'Could not save match (storage quota limit).'
          : 'Nie udało się zapisać stanu (limit pamięci).'
    );
  },

  loadFromSlot: (slotId) => {
    const en = getCurrentLanguage() === 'en';
    const cur = get().gameState;
    if (cur && isRanked1hMode(cur.settings.mode) && !cur.challengeCompleted && slotId !== 'ranked_ironman') {
      get().showToast(
        false,
        en
          ? 'Ranked 1h Ironman: loading older save slots is disabled during an active League run.'
          : 'Liga 1h Ironman: wczytywanie innych slotów jest zablokowane w trakcie aktywnego biegu Ligi.'
      );
      return;
    }
    const loaded = loadGameFromSlot(slotId);
    if (!loaded) {
      get().showToast(
        false,
        en ? 'Selected save slot is empty or corrupted.' : 'Wybrany slot zapisu jest pusty lub uszkodzony.'
      );
      return;
    }
    multiplayerManager.disconnect();
    migrateGameStateInPlace(loaded);
    const anchor = findCameraAnchorPlotId(loaded, loaded.currentPlayerId);
    set({
      phase: 'Playing',
      gameState: loaded,
      localPlayerId: loaded.currentPlayerId,
      isMultiplayer: false,
      isHost: true,
      selectedPlotId: null,
      showBuildSelector: false,
      activeModal: 'none',
      showTutorial: false,
      showVictoryModal: false,
      recordedMatchEnded: false,
      lastMatchRewardSummary: null,
      mapToolMode: 'normal',
      areaSelectedPlotIds: [],
      cloneBlueprintSource: null,
      focusRequest: anchor ? { plotId: anchor, nonce: Date.now() } : null,
    });
    navigateHash('#/play');
    get().showToast(true, en ? 'Saved match loaded.' : 'Wczytano zapisaną rozgrywkę.');
  },

  refreshSavesMeta: () => {
    set({
      savedAvailable: hasSavedGame(),
      saveSlotsMeta: listSaveSlots(),
      latestSaveMeta: getLatestSaveMeta(),
      rankedIronmanMeta: getRankedIronmanSaveMeta(),
      mpHostAutosaveMeta: getMpHostAutosaveMeta(),
      lastMpSession: loadLastMpSession(),
    });
  },

  toggleTransportRoutes: () =>
    set((s) => ({ showTransportRoutes: !s.showTransportRoutes })),

  setShowUtilityPopover: (show) => set({ showUtilityPopover: show }),
  setHeatmapMode: (mode) => set({ heatmapMode: mode }),
  setTargetMode: (mode, sourcePlotId = null) => {
    if (
      (mode === 'silo_tactical' || mode === 'silo_strategic') &&
      get().gameState?.settings.scenarioId !== 'missile_warfare'
    ) {
      return;
    }
    set({
      targetMode: mode,
      siloSourcePlotId: mode ? sourcePlotId : null,
      cloneBuildingType: null,
    });
  },
  setCloneBuildingType: (bType) =>
    set({ cloneBuildingType: bType, targetMode: null, siloSourcePlotId: null }),
  focusPlot: (plotId) =>
    set({
      selectedPlotId: plotId,
      focusRequest: { plotId, nonce: Date.now() },
      activeModal: 'none',
    }),
  setShowTutorialModal: (show) => set({ showTutorialModal: show }),
  togglePinResource: (res) =>
    set((s) => {
      const exists = s.pinnedResources.includes(res);
      const next = exists
        ? s.pinnedResources.filter((r) => r !== res)
        : [...s.pinnedResources, res].slice(0, 8);
      return { pinnedResources: next };
    }),

  setPerformanceMode: (enabled) => {
    savePerformanceMode(enabled);
    set({ performanceMode: enabled });
  },
  togglePerformanceMode: () => {
    const next = !get().performanceMode;
    savePerformanceMode(next);
    set({ performanceMode: next });
  },

  initNetworkListeners: () => {
    multiplayerManager.setCallbacks({
      onLobbyChange: (lobby) => set({ lobbyState: { ...lobby } }),
      onGameStartSignal: (lobby, localId) => {
        const resolvedId = localId || get().localPlayerId;
        set((prev) => ({
          phase: 'Playing',
          lobbyState: { ...lobby, gameStarted: true },
          localPlayerId: resolvedId,
          isMultiplayer: true,
          isHost: false,
          selectedPlotId: null,
          activeModal: 'none',
          showVictoryModal: false,
          gameState: prev.isHost ? prev.gameState : prev.gameState,
        }));
        navigateHash('#/play');
      },
      onGameOver: (victoryFullState, assignedId) => {
        const localId = assignedId || get().localPlayerId;
        const nextVictory: GameState = {
          ...victoryFullState,
          currentPlayerId: localId,
          speed: 0,
        };

        if (!get().recordedMatchEnded) {
          const me = nextVictory.players.find((p) => p.id === localId);
          if (me) {
            finalizeMatchRewardsAndLeaderboard(nextVictory, me, set, get);
          }
        }
        set({
          phase: 'Playing',
          gameState: nextVictory,
          localPlayerId: localId,
          showVictoryModal: true,
        });
      },
      onContinueGame: () => {
        const prev = get().gameState;
        const en = getCurrentLanguage() === 'en';
        if (prev) {
          set({
            phase: 'Playing',
            showVictoryModal: false,
            gameState: {
              ...prev,
              phase: 'Playing',
              speed: 1,
              settings: {
                ...prev.settings,
                mode: prev.settings.mode === 'mp_fast' ? 'mp_long' : prev.settings.mode,
              },
              challengeCompleted: true,
              challengeTimeRemaining: 0,
              winnerId: null,
              winningCoalitionId: null,
              victoryReason: null,
            },
          });
        } else {
          set({ showVictoryModal: false });
        }
        get().showToast(
          true,
          en
            ? '♾️ Host resumed the match in Free Mode!'
            : '♾️ Host wznowił rozgrywkę w Trybie Wolnym!'
        );
      },
      onStateSync: (remoteState, assignedId) => {
        const localId = assignedId || get().localPlayerId;
        const prevGs = get().gameState;
        const needRoadRefresh =
          !prevGs ||
          (prevGs.networkRevision ?? -1) !== (remoteState.networkRevision ?? 0) ||
          (prevGs.coalitions?.length ?? 0) !== (remoteState.coalitions?.length ?? 0) ||
          (prevGs.embargoes?.length ?? 0) !== (remoteState.embargoes?.length ?? 0);

        const synced: GameState = {
          ...remoteState,
          currentPlayerId: localId,
          plots: needRoadRefresh
            ? remoteState.plots.map((p) =>
                p.building
                  ? { ...p, building: { ...p.building, status: { ...p.building.status } } }
                  : p
              )
            : remoteState.plots,
        };
        if (needRoadRefresh) {
          refreshBuildingsRoadStatus(synced);
        }

        if (prevGs) {
          const prevTransferIds = new Set((prevGs.cashTransfers ?? []).map((t) => t.id));
          const incomingTransfer = (synced.cashTransfers ?? []).find(
            (t) => t.toPlayerId === localId && !prevTransferIds.has(t.id)
          );
          if (incomingTransfer) {
            const en = getCurrentLanguage() === 'en';
            get().showToast(
              true,
              en
                ? `💸 B2B Transfer +${formatMoney(incomingTransfer.amount, 'en')} from ${incomingTransfer.fromCompanyName}${incomingTransfer.note ? ` (${incomingTransfer.note})` : ''}!`
                : `💸 Przelew B2B +${formatMoney(incomingTransfer.amount, 'pl')} od ${incomingTransfer.fromCompanyName}${incomingTransfer.note ? ` (${incomingTransfer.note})` : ''}!`
            );
          } else {
            const prevPendingIds = new Set(
              prevGs.contracts
                .filter(
                  (c) =>
                    (c.status === 'pending' || c.status === 'proposed') &&
                    (c.responderId
                      ? c.responderId === localId
                      : c.proposerId !== localId && (c.sellerId === localId || c.buyerId === localId))
                )
                .map((c) => c.id)
            );
            const newIncomingB2B = synced.contracts.find(
              (c) =>
                (c.status === 'pending' || c.status === 'proposed') &&
                !prevPendingIds.has(c.id) &&
                (c.responderId
                  ? c.responderId === localId
                  : c.proposerId !== localId && (c.sellerId === localId || c.buyerId === localId))
            );
            if (newIncomingB2B) {
              const en = getCurrentLanguage() === 'en';
              const senderName =
                newIncomingB2B.proposerId === newIncomingB2B.sellerId
                  ? newIncomingB2B.sellerName
                  : newIncomingB2B.buyerName;
              get().showToast(
                true,
                en ? `🤝 New B2B contract offer from ${senderName}!` : `🤝 Nowa oferta kontraktu B2B od ${senderName}!`
              );
            }
          }
        }

        const justFinishedChallenge = Boolean(
          synced.challengeCompleted && prevGs && !prevGs.challengeCompleted
        );
        const showVic = Boolean(
          synced.winnerId ||
            synced.phase === 'GameOver' ||
            justFinishedChallenge
        );
        if (showVic && !get().recordedMatchEnded) {
          const me = synced.players.find((p) => p.id === localId);
          if (me) {
            finalizeMatchRewardsAndLeaderboard(synced, me, set, get);
          }
        }
        set((prev) => {
          const forceEnterPlaying = !prev.isHost && synced.phase === 'Playing';
          return {
            phase: forceEnterPlaying ? 'Playing' : prev.phase,
            gameState: synced,
            localPlayerId: localId,
            activeModal: prev.phase === 'Lobby' ? 'none' : prev.activeModal,
            selectedPlotId: prev.phase === 'Lobby' ? null : prev.selectedPlotId,
            showVictoryModal: prev.showVictoryModal || showVic,
          };
        });
        if (synced.phase === 'Playing') {
          navigateHash('#/play');
        }
      },
      onRequestFullSync: () => get().gameState,
      onClientReconnected: (playerId) => {
        const gs = get().gameState;
        if (!gs || !get().isHost) return;
        const next: GameState = {
          ...gs,
          players: gs.players.map((p) =>
            p.id === playerId && !p.isAI ? { ...p, connectionStatus: 'connected' } : p
          ),
          disconnectAlert: gs.disconnectAlert?.playerId === playerId ? null : gs.disconnectAlert,
        };
        const target = next.players.find((p) => p.id === playerId);
        set({ gameState: next });
        get().showToast(
          true,
          getCurrentLanguage() === 'en'
            ? `Player ${target?.name ?? ''} reconnected.`
            : `Gracz ${target?.name ?? ''} ponownie połączony.`
        );
      },
      onClientAction: (action) => {
        const gs = get().gameState;
        if (!gs || !get().isHost) return;
        const hostId = get().localPlayerId;
        const en = getCurrentLanguage() === 'en';
        const next = cloneGameStateFast(gs);
        const res = applyPlayerAction(next, action);
        if (res.ok && action.type === 'transferCashB2B' && action.recipientId === hostId) {
          const sender = next.players.find((p) => p.id === action.playerId);
          get().showToast(
            true,
            en
              ? `💸 B2B Transfer +${formatMoney(Math.round(action.amount), 'en')} from ${sender?.companyName ?? 'partner'}!`
              : `💸 Przelew B2B +${formatMoney(Math.round(action.amount), 'pl')} od ${sender?.companyName ?? 'partnera'}!`
          );
        } else if (res.ok && action.type === 'proposeContract' && action.partnerId === hostId) {
          const sender = next.players.find((p) => p.id === action.playerId);
          get().showToast(
            true,
            en
              ? `🤝 New B2B contract offer from ${sender?.companyName ?? 'partner'}!`
              : `🤝 Nowa oferta kontraktu B2B od ${sender?.companyName ?? 'partnera'}!`
          );
        }
        multiplayerManager.sendActionFeedbackToClient(
          action.playerId,
          res.ok,
          res.message ?? (res.ok ? (en ? 'Completed.' : 'Wykonano.') : en ? 'Action rejected.' : 'Akcja odrzucona.')
        );
        set({ gameState: next });
        multiplayerManager.broadcastStateSync(next, true);
      },
      onActionFeedback: (ok, message) => {
        if (message) get().showToast(ok, message);
      },
      onPeerDisconnected: (playerId) => {
        const gs = get().gameState;
        if (!gs) return;
        const targetOld = gs.players.find((p) => p.id === playerId);
        if (targetOld && !targetOld.isAI) {
          const next: GameState = {
            ...gs,
            players: gs.players.map((p) =>
              p.id === playerId && !p.isAI ? { ...p, connectionStatus: 'disconnected' } : p
            ),
            disconnectAlert: {
              playerId: targetOld.id,
              playerName: targetOld.name,
              companyName: targetOld.companyName,
              timestamp: Date.now(),
              reconnectDeadlineMs: Date.now() + 60_000,
            },
          };
          set({ gameState: next });
          multiplayerManager.broadcastStateSync(next, true);
        }
      },
      onSyncHealthChange: (health) => set({ mpSyncHealth: health }),
      onHostDisconnected: () => {
        get().showToast(
          false,
          getCurrentLanguage() === 'en' ? 'Lost connection to Room Host.' : 'Utracono połączenie z Hostem pokoju.'
        );
      },
      onKicked: (reason) => {
        const en = getCurrentLanguage() === 'en';
        const msg =
          reason?.trim() ||
          (en ? 'You were removed from the room by the Host.' : 'Zostałeś usunięty z pokoju przez Hosta.');
        get().leaveMultiplayer();
        set({ kickedNotice: msg });
        get().showToast(false, msg);
      },
      onError: (msg) => get().showToast(false, msg),
    });
  },

  createMultiplayerRoom: async (name, company, color, opts) => {
    get().initNetworkListeners();
    set({ gameState: null });
    const profile = getActiveProfile();
    const div = computePvPDivision(profile.pvpMatches, profile.pvpWins, profile.prestigeLevel);
    const lobby = await multiplayerManager.createRoom(name, company, color, {
      archetype: opts?.archetype ?? 'standard',
      playerCard: toPlayerCard(profile),
      isPublic: opts?.isPublic ?? true,
      roomName: opts?.roomName,
      roomPassword: opts?.roomPassword,
      hostDivision: div.id,
      hostPrestige: profile.prestigeLevel,
      hostUnlockedScenarios: getUnlockedScenariosForProfile(profile.unlockedCosmetics),
    });
    const session: LastMpSession = {
      roomCode: lobby.roomCode,
      playerName: name,
      companyName: company,
      color,
      isHost: true,
      updatedAt: Date.now(),
    };
    saveLastMpSession(session);
    set({
      isMultiplayer: true,
      isHost: true,
      localPlayerId: 'player_1',
      lobbyState: lobby,
      lastMpSession: session,
      gameState: null,
    });
  },

  joinMultiplayerRoom: async (code, name, company, color, opts) => {
    get().initNetworkListeners();
    set({ gameState: null });
    const profile = getActiveProfile();
    const { lobby, playerId } = await multiplayerManager.joinRoom(code, name, company, color, {
      archetype: opts?.archetype ?? 'standard',
      playerCard: toPlayerCard(profile),
      password: opts?.password,
    });
    const session: LastMpSession = {
      roomCode: lobby.roomCode,
      playerName: name,
      companyName: company,
      color,
      isHost: false,
      updatedAt: Date.now(),
    };
    saveLastMpSession(session);
    set({
      phase: lobby.gameStarted ? 'Playing' : 'Lobby',
      isMultiplayer: true,
      isHost: false,
      localPlayerId: playerId,
      lobbyState: lobby,
      lastMpSession: session,
    });
    if (lobby.gameStarted) {
      navigateHash('#/play');
      multiplayerManager.requestFullSync();
    }
  },

  startMultiplayerMatch: () => {
    const lobby = get().lobbyState;
    if (!lobby || !get().isHost) return;
    const gs = initializeMultiplayerGame(lobby, 'player_1');
    set({
      phase: 'Playing',
      gameState: gs,
      localPlayerId: 'player_1',
      selectedPlotId: null,
      activeModal: 'none',
      showVictoryModal: false,
      recordedMatchEnded: false,
      lastMatchRewardSummary: null,
      mapToolMode: 'normal',
      areaSelectedPlotIds: [],
      cloneBlueprintSource: null,
    });
    navigateHash('#/play');
    multiplayerManager.broadcastGameStart(gs);
  },

  requestFullSync: () => {
    multiplayerManager.requestFullSync();
  },

  leaveMultiplayer: () => {
    multiplayerManager.disconnect();
    set({
      phase: 'MainMenu',
      isMultiplayer: false,
      isHost: false,
      lobbyState: null,
      initialRoomCode: null,
      gameState: null,
      showShopModal: false,
      showTutorialModal: false,
    });
    navigateHash('#/menu');
  },

  takeoverDisconnectedPlayer: (playerId) => {
    const gs = get().gameState;
    if (!gs || !get().isHost) return;
    const next: GameState = {
      ...gs,
      players: gs.players.map((pl) =>
        pl.id === playerId
          ? {
              ...pl,
              isAI: true,
              aiStrategy: pl.aiStrategy ?? 'industrialist',
              aiDifficulty: gs.settings.aiDifficulty,
              connectionStatus: 'ai_takeover',
            }
          : pl
      ),
      disconnectAlert: null,
    };
    const p = next.players.find((pl) => pl.id === playerId);
    set({ gameState: next });
    multiplayerManager.broadcastStateSync(next, true);
    get().showToast(
      true,
      getCurrentLanguage() === 'en'
        ? `AI assumed control of ${p?.companyName ?? ''}.`
        : `AI przejęło kontrolę nad firmą ${p?.companyName ?? ''}.`
    );
  },

  pauseOnDisconnect: () => {
    const gs = get().gameState;
    if (!gs || !get().isHost) return;
    const next: GameState = {
      ...gs,
      speed: 0,
      disconnectAlert: null,
    };
    set({ gameState: next });
    multiplayerManager.broadcastStateSync(next, true);
  },

  dismissDisconnectAlert: () => {
    const gs = get().gameState;
    if (!gs) return;
    set({ gameState: { ...gs, disconnectAlert: null } });
  },

  tickSimulation: () => {
    const { gameState, isMultiplayer, isHost, localPlayerId } = get();
    if (!gameState || gameState.phase !== 'Playing' || gameState.speed === 0) return;
    if (isMultiplayer && !isHost) return;

    const tickStart = typeof performance !== 'undefined' ? performance.now() : 0;
    const next = cloneGameStateFast(gameState);
    stepGameSimulation(next);
    next.currentPlayerId = localPlayerId;
    if (isMultiplayer && isHost && typeof performance !== 'undefined') {
      multiplayerManager.reportHostTickDuration(performance.now() - tickStart);
    }

    const wonNow = Boolean(
      (next.winnerId && !gameState.winnerId) ||
        (next.challengeCompleted && !gameState.challengeCompleted)
    );
    const me = next.players.find((p) => p.id === localPlayerId);

    if (wonNow && me && !get().recordedMatchEnded) {
      finalizeMatchRewardsAndLeaderboard(next, me, set, get);
    } else if (me && next.time.tick % 4 === 0) {
      const res = evaluateLiveAchievements(next, me);
      if (res.newlyUnlocked.length > 0 || res.completedQuests.length > 0) {
        set({ activeProfile: res.profile });
        if (res.newlyUnlocked.length > 0) {
          const lang = getCurrentLanguage();
          const first = localizeAchievement(res.newlyUnlocked[0], lang);
          get().showToast(
            true,
            lang === 'en'
              ? `🏆 Achievement unlocked: ${first.name} (+${first.xpReward} XP)!`
              : `🏆 Osiągnięcie: ${first.name} (+${first.xpReward} XP)!`
          );
        } else if (res.completedQuests.length > 0) {
          const lang = getCurrentLanguage();
          const q = localizeQuest(res.completedQuests[0], lang);
          get().showToast(
            true,
            lang === 'en'
              ? `🎯 Quest completed: ${q.title} (+${q.bpXpReward} BP XP, +${q.mCoinReward} M)!`
              : `🎯 Zadanie ukończone: ${q.title} (+${q.bpXpReward} BP XP, +${q.mCoinReward} M)!`
          );
        }
      }
    }

    if (wonNow) {
      next.speed = 0;
    }

    set((prev) => ({
      gameState: next,
      showVictoryModal: prev.showVictoryModal || wonNow,
    }));

    if (isMultiplayer && isHost) {
      if (wonNow) {
        multiplayerManager.broadcastStateSync(next, true);
        multiplayerManager.broadcastGameOver(next);
      } else {
        multiplayerManager.broadcastStateSync(next);
      }
    }
  },

  tickSecond: () => {
    const { gameState, isMultiplayer, isHost, localPlayerId } = get();
    if (!gameState || gameState.phase !== 'Playing') return;
    if (isMultiplayer && !isHost) return;

    if (gameState.speed === 0) {
      if (!gameState.speedVote) return;
      const nextVoteState: GameState = {
        ...gameState,
        speedVote: { ...gameState.speedVote, votes: { ...gameState.speedVote.votes } },
        notifications: [...gameState.notifications],
      };
      const changed = resolveSpeedVoteIfReadyOrExpired(nextVoteState, Date.now());
      if (changed) {
        set({ gameState: nextVoteState });
        if (isMultiplayer && isHost) {
          multiplayerManager.broadcastStateSync(nextVoteState, true);
        }
      }
      return;
    }

    const hasTimer =
      (gameState.settings.mode === 'challenge1h' ||
        gameState.settings.mode === 'mp_fast' ||
        gameState.settings.mode === 'ranked_1h_autarky') &&
      !gameState.challengeCompleted &&
      gameState.challengeTimeRemaining > 0;

    const next: GameState = {
      ...gameState,
      elapsedSeconds: gameState.elapsedSeconds + 1,
      lastSyncTimestamp: Date.now(),
      liveAuction: gameState.liveAuction ? { ...gameState.liveAuction } : null,
      speedVote: gameState.speedVote
        ? { ...gameState.speedVote, votes: { ...gameState.speedVote.votes } }
        : null,
      notifications: [...gameState.notifications],
    };
    let justCompleted = false;

    const voteChanged = resolveSpeedVoteIfReadyOrExpired(next, Date.now());

    if (next.liveAuction && next.liveAuction.status === 'active') {
      const rem = Math.max(0, Math.ceil((next.liveAuction.expiresAtMs - Date.now()) / 1000));
      next.liveAuction.secondsRemaining = rem;
    }

    if (hasTimer) {
      next.challengeTimeRemaining = Math.max(0, next.challengeTimeRemaining - 1);
      if (next.challengeTimeRemaining === 0) {
        next.challengeCompleted = true;
        next.speed = 0;
        justCompleted = true;
        if (isRanked1hMode(next.settings.mode)) {
          const en = getCurrentLanguage() === 'en';
          const wk = next.rankedWeekKey ?? next.settings.rankedWeekKey ?? '';
          next.victoryReason = en
            ? `1h Hardcore League (${wk}) completed! Final Net Worth locked after 60:00 of self-sufficient play at 1× speed.`
            : `Liga 1h Hardcore (${wk}) ukończona! Końcowa Wycena Netto zapisana po 60:00 gry na własnej produkcji (prędkość 1×).`;
        }
        const me = next.players.find((p) => p.id === localPlayerId);
        if (me) {
          finalizeMatchRewardsAndLeaderboard(next, me, set, get);
        }
      }
    }

    set((prev) => ({
      gameState: next,
      showVictoryModal: prev.showVictoryModal || justCompleted,
    }));

    if (isMultiplayer && isHost) {
      if (justCompleted) {
        multiplayerManager.broadcastStateSync(next, true);
        multiplayerManager.broadcastGameOver(next);
      } else {
        multiplayerManager.broadcastStateSync(next, voteChanged);
      }
    }
  },

  selectPlot: (plotId) =>
    set({ selectedPlotId: plotId, showBuildSelector: false }),

  setShowBuildSelector: (show) => set({ showBuildSelector: show }),

  setActiveModal: (modal) => set({ activeModal: modal }),

  setInspectedResource: (res) => set({ inspectedResource: res }),

  nextTutorialStep: () =>
    set((s) => ({ tutorialStep: s.tutorialStep + 1 })),

  closeTutorial: () => set({ showTutorial: false, tutorialStep: 0 }),

  continueEndlessAfterVictory: () => {
    const gs = get().gameState;
    if (!gs) return;
    const isMp = get().isMultiplayer;
    if (isMp && !get().isHost) return;
    const next: GameState = {
      ...gs,
      phase: 'Playing',
      speed: 1,
      settings: {
        ...gs.settings,
        mode: isMp
          ? gs.settings.mode === 'mp_fast'
            ? 'mp_long'
            : gs.settings.mode
          : 'endless',
      },
      challengeCompleted: true,
      challengeTimeRemaining: 0,
      winnerId: null,
      winningCoalitionId: null,
      victoryReason: null,
      lastSyncTimestamp: Date.now(),
    };
    set({ gameState: next, showVictoryModal: false });
    if (isMp && get().isHost) {
      multiplayerManager.broadcastStateSync(next, true);
      multiplayerManager.broadcastContinueGame();
    }
  },

  markNewsRead: (articleId) => {
    const gs = get().gameState;
    if (!gs) return;
    const next = {
      ...gs,
      news: gs.news.map((a) => (a.id === articleId ? { ...a, read: true } : a)),
    };
    set({ gameState: next });
  },

  showToast: (ok, text) => {
    const id = String(Date.now());
    set({ toast: { id, ok, text } });
    window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 3400);
  },

  dispatchAction: (action) => {
    const { gameState, isMultiplayer, isHost } = get();
    if (!gameState) return;

    const isMissileOnly =
      action.type === 'launchSiloMissile' ||
      (action.type === 'buildOnPlot' &&
        (action.buildingType === 'missileSilo' || action.buildingType === 'antiMissileShield'));
    if (isMissileOnly && gameState.settings.scenarioId !== 'missile_warfare') {
      const en = getCurrentLanguage() === 'en';
      get().showToast(
        false,
        en
          ? 'Missile Silos and Anti-Missile Shields are restricted to Missile Warfare.'
          : 'Silosy Rakietowe i Tarcze Antyrakietowe są dostępne wyłącznie w Wojnie Rakietowej.'
      );
      return;
    }

    if (isMultiplayer && !isHost) {
      multiplayerManager.sendActionToHost(action);
      return;
    }

    const next = cloneGameStateFast(gameState);
    const res = applyPlayerAction(next, action);
    if (res.message) {
      get().showToast(res.ok, res.message);
    }
    if (res.ok) {
      const localP = next.players.find((p) => p.id === get().localPlayerId);
      if (localP) {
        const achRes = evaluateLiveAchievements(next, localP);
        if (achRes.newlyUnlocked.length > 0) {
          set({ activeProfile: achRes.profile });
          const lang = getCurrentLanguage();
          const first = localizeAchievement(achRes.newlyUnlocked[0], lang);
          get().showToast(
            true,
            lang === 'en'
              ? `🏆 Achievement unlocked: ${first.name} (+${first.xpReward} XP)!`
              : `🏆 Osiągnięcie: ${first.name} (+${first.xpReward} XP)!`
          );
        }
      }
    }
    set({ gameState: next });

    if (isMultiplayer && isHost) {
      multiplayerManager.broadcastStateSync(next, true);
    } else if (res.ok && !isMultiplayer) {
      const keyAutosaveTypes = new Set<PlayerAction['type']>([
        'buyPlot',
        'sellPlot',
        'buildOnPlot',
        'demolishBuilding',
        'buildPlayerRoad',
        'setRoadPolicy',
        'surveyArea',
        'batchBuyPlots',
        'batchBuildRoad',
        'cloneBuilding',
        'buyServiceVehicle',
        'tradeStock',
        'issueBond',
        'greyMarketAction',
        'researchGlobalTech',
        'unlockSkill',
        'respondPlotOffer',
        'takeLoan',
        'repayLoan',
        'trainWorkers',
        'trainWorkersMax',
        'trainAllCrewsMax',
      ]);
      if (keyAutosaveTypes.has(action.type)) {
        const savedOk = saveGameToSlot('autosave', next);
        if (!savedOk) {
          const en = getCurrentLanguage() === 'en';
          get().showToast(
            false,
            en
              ? 'Autosave skipped: storage quota limit reached.'
              : 'Autozapis pominięty: osiągnięto limit pamięci przeglądarki.'
          );
        }
      }
    }
  },

  setSpeed: (speed) => {
    const { gameState, isMultiplayer, isHost, localPlayerId } = get();
    if (gameState && isRanked1hMode(gameState.settings.mode) && speed !== 0 && speed !== 1) {
      const en = getCurrentLanguage() === 'en';
      get().showToast(
        false,
        en
          ? 'Speed is locked to 1× in Ranked 1h League.'
          : 'W Lidze 1h prędkość jest zablokowana na 1×.'
      );
      return;
    }
    if (isMultiplayer && !isHost) {
      get().requestSpeedChange(speed);
      return;
    }
    get().dispatchAction({ type: 'setSpeed', playerId: localPlayerId, speed });
  },
  requestSpeedChange: (speed) => {
    get().dispatchAction({ type: 'requestSpeedChange', playerId: get().localPlayerId, speed });
    get().showToast(
      true,
      getCurrentLanguage() === 'en'
        ? 'Speed change request sent to Host.'
        : 'Wysłano prośbę o zmianę prędkości do Hosta.'
    );
  },
  dismissSpeedRequest: () => {
    get().dispatchAction({ type: 'dismissSpeedRequest', playerId: get().localPlayerId });
  },
  startSpeedVote: (speed) => {
    get().dispatchAction({ type: 'startSpeedVote', playerId: get().localPlayerId, speed });
  },
  castSpeedVote: (voteId, vote) => {
    get().dispatchAction({ type: 'castSpeedVote', playerId: get().localPlayerId, voteId, vote });
  },
  buyPlot: (plotId) => {
    get().dispatchAction({ type: 'buyPlot', playerId: get().localPlayerId, plotId });
  },
  sellPlot: (plotId) => {
    get().dispatchAction({ type: 'sellPlot', playerId: get().localPlayerId, plotId });
  },
  surveyPlot: (plotId) => {
    get().dispatchAction({ type: 'surveyPlot', playerId: get().localPlayerId, plotId });
  },
  buildOnPlot: (plotId, buildingType) => {
    get().dispatchAction({
      type: 'buildOnPlot',
      playerId: get().localPlayerId,
      plotId,
      buildingType,
    });
    set({ showBuildSelector: false });
  },
  demolishBuilding: (plotId) => {
    get().dispatchAction({ type: 'demolishBuilding', playerId: get().localPlayerId, plotId });
  },
  rebuildRuins: (plotId) => {
    get().dispatchAction({ type: 'rebuildRuins', playerId: get().localPlayerId, plotId });
  },
  repairBuilding: (buildingId) => {
    get().dispatchAction({ type: 'repairBuilding', playerId: get().localPlayerId, buildingId });
  },
  setAutoRepair: (buildingId, enabled, threshold) => {
    get().dispatchAction({
      type: 'setAutoRepair',
      playerId: get().localPlayerId,
      buildingId,
      enabled,
      threshold,
    });
  },
  applyAutoRepairTemplate: (enabled, threshold, setAsDefault) => {
    get().dispatchAction({
      type: 'applyAutoRepairTemplate',
      playerId: get().localPlayerId,
      enabled,
      threshold,
      setAsDefault,
    });
  },
  toggleStockpile: (buildingId) => {
    get().dispatchAction({ type: 'toggleStockpile', playerId: get().localPlayerId, buildingId });
  },
  setStockpileAllocation: (opts) => {
    get().dispatchAction({
      type: 'setStockpileAllocation',
      playerId: get().localPlayerId,
      globalPercent: opts.globalPercent,
      resource: opts.resource,
      resourcePercent: opts.resourcePercent,
    });
  },
  sellWarehouseStock: (resource, amount) => {
    get().dispatchAction({
      type: 'sellWarehouseStock',
      playerId: get().localPlayerId,
      resource,
      amount,
    });
  },
  buyWarehouseStock: (resource, amount) => {
    get().dispatchAction({
      type: 'buyWarehouseStock',
      playerId: get().localPlayerId,
      resource,
      amount,
    });
  },
  researchBuildingTech: (buildingId, nodeId) => {
    get().dispatchAction({
      type: 'researchBuildingTech',
      playerId: get().localPlayerId,
      buildingId,
      nodeId,
    });
  },
  hireWorkers: (buildingId, count) => {
    get().dispatchAction({ type: 'hireWorkers', playerId: get().localPlayerId, buildingId, count });
  },
  fireWorkers: (buildingId, count) => {
    get().dispatchAction({ type: 'fireWorkers', playerId: get().localPlayerId, buildingId, count });
  },
  trainWorkers: (buildingId) => {
    get().dispatchAction({ type: 'trainWorkers', playerId: get().localPlayerId, buildingId });
  },
  trainWorkersMax: (buildingId) => {
    get().dispatchAction({ type: 'trainWorkersMax', playerId: get().localPlayerId, buildingId });
  },
  trainAllCrewsMax: () => {
    get().dispatchAction({ type: 'trainAllCrewsMax', playerId: get().localPlayerId });
  },
  researchGlobalTech: (nodeId) => {
    get().dispatchAction({ type: 'researchGlobalTech', playerId: get().localPlayerId, nodeId });
  },
  unlockSkill: (nodeId) => {
    get().dispatchAction({ type: 'unlockSkill', playerId: get().localPlayerId, nodeId });
  },
  takeLoan: (amount, months) => {
    get().dispatchAction({ type: 'takeLoan', playerId: get().localPlayerId, amount, months });
  },
  repayLoan: (loanId) => {
    get().dispatchAction({ type: 'repayLoan', playerId: get().localPlayerId, loanId });
  },
  proposeContract: (partnerId, resource, quantityPerTick, pricePerUnit, durationTicks, isSelling, opts) => {
    get().dispatchAction({
      type: 'proposeContract',
      playerId: get().localPlayerId,
      partnerId,
      resource,
      quantityPerTick,
      pricePerUnit,
      durationTicks,
      isSelling,
      kind: opts?.kind,
      barterResource: opts?.barterResource,
      barterQtyPerTick: opts?.barterQtyPerTick,
      openListing: opts?.openListing,
    });
  },
  acceptContract: (contractId) => {
    get().dispatchAction({ type: 'acceptContract', playerId: get().localPlayerId, contractId });
  },
  rejectContract: (contractId) => {
    get().dispatchAction({ type: 'rejectContract', playerId: get().localPlayerId, contractId });
  },
  cancelContract: (contractId) => {
    get().dispatchAction({ type: 'cancelContract', playerId: get().localPlayerId, contractId });
  },
  transferCashB2B: (recipientId, amount, note) => {
    get().dispatchAction({
      type: 'transferCashB2B',
      playerId: get().localPlayerId,
      recipientId,
      amount,
      note,
    });
  },
  executeInfluence: (actionId, targetPlayerId, targetPlotId, targetBuildingId) => {
    get().dispatchAction({
      type: 'executeInfluence',
      playerId: get().localPlayerId,
      actionId,
      targetPlayerId,
      targetPlotId,
      targetBuildingId,
    });
  },
  launchTacticalMissile: (targetPlotId) => {
    get().dispatchAction({
      type: 'launchTacticalMissile',
      playerId: get().localPlayerId,
      targetPlotId,
    });
    set({ targetMode: null, siloSourcePlotId: null });
  },
  launchSiloMissile: (missileKind, targetPlotId) => {
    const sourcePlotId = get().siloSourcePlotId ?? undefined;
    get().dispatchAction({
      type: 'launchSiloMissile',
      playerId: get().localPlayerId,
      missileKind,
      targetPlotId,
      sourcePlotId,
    });
    set({ targetMode: null, siloSourcePlotId: null });
  },
  startNuclearProject: () => {
    get().dispatchAction({
      type: 'startNuclearProject',
      playerId: get().localPlayerId,
    });
  },
  launchNuclearStrike: (targetPlotId) => {
    get().dispatchAction({
      type: 'launchNuclearStrike',
      playerId: get().localPlayerId,
      targetPlotId,
    });
    set({ targetMode: null });
  },
  createCoalition: (name, tag, color) => {
    get().dispatchAction({
      type: 'createCoalition',
      playerId: get().localPlayerId,
      name,
      tag,
      color,
    });
  },
  inviteCoalition: (targetPlayerId) => {
    get().dispatchAction({
      type: 'inviteCoalition',
      playerId: get().localPlayerId,
      targetPlayerId,
    });
  },
  respondCoalitionInvite: (coalitionId, accept) => {
    get().dispatchAction({
      type: 'respondCoalitionInvite',
      playerId: get().localPlayerId,
      coalitionId,
      accept,
    });
  },
  leaveCoalition: () => {
    get().dispatchAction({
      type: 'leaveCoalition',
      playerId: get().localPlayerId,
    });
  },
  toggleCoalitionGeology: () => {
    get().dispatchAction({
      type: 'toggleCoalitionGeology',
      playerId: get().localPlayerId,
    });
  },
  proposeNAP: (targetPlayerId) => {
    get().dispatchAction({
      type: 'proposeNAP',
      playerId: get().localPlayerId,
      targetPlayerId,
    });
  },
  acceptNAP: (napId) => {
    get().dispatchAction({
      type: 'acceptNAP',
      playerId: get().localPlayerId,
      napId,
    });
  },
  imposeEmbargo: (targetPlayerId) => {
    get().dispatchAction({
      type: 'imposeEmbargo',
      playerId: get().localPlayerId,
      targetPlayerId,
    });
  },
  submitTenderDelivery: (tenderId) => {
    get().dispatchAction({
      type: 'submitTenderDelivery',
      playerId: get().localPlayerId,
      tenderId,
    });
  },
  sendChatMessage: (text, pingPlot) => {
    get().dispatchAction({
      type: 'sendChatMessage',
      playerId: get().localPlayerId,
      text,
      pingPlot,
    });
  },
  buildPlayerRoad: (plotId, roadClass = 'local') => {
    get().dispatchAction({
      type: 'buildPlayerRoad',
      playerId: get().localPlayerId,
      plotId,
      roadClass,
    });
  },
  setRoadPolicy: (plotId, opts) => {
    get().dispatchAction({
      type: 'setRoadPolicy',
      playerId: get().localPlayerId,
      plotId,
      tollRate: opts.tollRate,
      roadBlocked: opts.roadBlocked,
      toggleBlockedPlayerId: opts.toggleBlockedPlayerId,
    });
  },
  surveyArea: (plotId) => {
    get().dispatchAction({
      type: 'surveyArea',
      playerId: get().localPlayerId,
      plotId,
    });
  },
  buyServiceVehicle: (buildingId) => {
    get().dispatchAction({
      type: 'buyServiceVehicle',
      playerId: get().localPlayerId,
      buildingId,
    });
  },
  tradeStock: (targetCompanyId, shareDeltaPercent) => {
    get().dispatchAction({
      type: 'tradeStock',
      playerId: get().localPlayerId,
      targetCompanyId,
      shareDeltaPercent,
    });
  },
  issueBond: (amount) => {
    get().dispatchAction({
      type: 'issueBond',
      playerId: get().localPlayerId,
      amount,
    });
  },
  buyTreasuryBond: (amount) => {
    get().dispatchAction({
      type: 'buyTreasuryBond',
      playerId: get().localPlayerId,
      amount,
    });
  },
  redeemTreasuryBond: (bondId) => {
    get().dispatchAction({
      type: 'redeemTreasuryBond',
      playerId: get().localPlayerId,
      bondId,
    });
  },
  greyMarketAction: (actionId) => {
    get().dispatchAction({
      type: 'greyMarketAction',
      playerId: get().localPlayerId,
      actionId,
    });
  },
  proposePlotOffer: (plotId, offeredPrice, includeBuilding) => {
    get().dispatchAction({
      type: 'proposePlotOffer',
      playerId: get().localPlayerId,
      plotId,
      offeredPrice,
      includeBuilding,
    });
  },
  respondPlotOffer: (offerId, response, counterPrice) => {
    get().dispatchAction({
      type: 'respondPlotOffer',
      playerId: get().localPlayerId,
      offerId,
      response,
      counterPrice,
    });
  },
  batchBuyPlots: (plotIds) => {
    get().dispatchAction({ type: 'batchBuyPlots', playerId: get().localPlayerId, plotIds });
    set({ areaSelectedPlotIds: [] });
  },
  batchSurveyPlots: (plotIds) => {
    get().dispatchAction({ type: 'batchSurveyPlots', playerId: get().localPlayerId, plotIds });
    set({ areaSelectedPlotIds: [] });
  },
  batchBuildRoad: (plotIds, roadClass) => {
    get().dispatchAction({ type: 'batchBuildRoad', playerId: get().localPlayerId, plotIds, roadClass });
  },
  applyHighwayPolicyToAll: (tollRate, roadBlocked) => {
    get().dispatchAction({
      type: 'applyHighwayPolicyToAll',
      playerId: get().localPlayerId,
      tollRate,
      roadBlocked,
    });
  },
  cloneBuilding: (plotId, sourceBuildingId, includeUpgrades) => {
    get().dispatchAction({
      type: 'cloneBuilding',
      playerId: get().localPlayerId,
      plotId,
      sourceBuildingId,
      includeUpgrades,
    });
  },
  toggleInsurance: (buildingId) => {
    get().dispatchAction({ type: 'toggleInsurance', playerId: get().localPlayerId, buildingId });
  },
  toggleEmergencyFuelImport: (buildingId) => {
    get().dispatchAction({ type: 'toggleEmergencyFuelImport', playerId: get().localPlayerId, buildingId });
  },
  placeAuctionBid: (auctionId, bidAmount) => {
    get().dispatchAction({ type: 'placeAuctionBid', playerId: get().localPlayerId, auctionId, bidAmount });
  },
  lobbyElection: (govKind, useInfluence) => {
    get().dispatchAction({ type: 'lobbyElection', playerId: get().localPlayerId, govKind, useInfluence });
  },
  revealFogPlot: (plotId) => {
    get().dispatchAction({ type: 'revealFogPlot', playerId: get().localPlayerId, plotId });
  },
}));

export function getLocalPlayer(state: GameState, localId: string): Player {
  return state.players.find((p) => p.id === localId) ?? state.players[0];
}
