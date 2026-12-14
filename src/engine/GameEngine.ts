import {
  AI_STRATEGY_LABELS,
  CORPORATION_LEVELS,
  CURRENT_SAVE_SCHEMA_VERSION,
  DEFAULT_BILLIONAIRE_TARGET,
  DEFAULT_MUTATORS,
  DIFFICULTY_PRESETS,
  GAME_CONFIG,
  PLAYER_COLORS,
  formatBillionaireTargetLabel,
  isClosedEconomyMode,
  isRanked1hMode,
} from '../config/gameConfig';
import { getArchetypeDefinition } from '../data/archetypes';
import { BUILDING_DEFINITIONS } from '../data/buildings';
import { DEFAULT_ENTREPRENEUR_SKILLS } from '../data/entrepreneurTree';
import { RESOURCE_DEFINITIONS, createInitialResourcePrices } from '../data/resources';
import { assignSecretGoalsForPlayers, evaluateSecretGoalsTick } from '../data/secretGoals';
import { DEFAULT_GLOBAL_TECH_TREE } from '../data/techTrees';
import { getRanked1hLeagueSpec } from '../data/weeklyChallenge';
import { getCurrentLanguage } from '../i18n';
import { BUILDINGS_EN } from '../i18n/buildingsEn';
import {
  localizeCorpLevel,
  localizeResourceName,
  localizeResourceUnit,
  localizeSkillNode,
  localizeTechNode,
} from '../i18n/dataTranslations';
import { formatGameDate, formatMoney } from '../utils/formatters';
import { censorProfanity } from '../utils/profanityFilter';
import { executeAITurn } from './AIBot';
import { computePlayerUtilityAndResourceBalance } from './BalanceSystem';
import { stripTechTreeFromBuilding } from './buildingTechUtils';
import {
  cloneBuildingOnPlot,
  computeCorporationLevel,
  constructBuildingOnPlot,
  createScenarioPrebuiltBuilding,
  demolishBuildingOnPlot,
  ensureBuildingInputBuffers,
  getPhysicalInputSpecsForBuilding,
  getPlayerResourceStockCap,
  getPowerPlantFuelSpec,
  isBuildingAllowedInScenario,
  processBuildingTick,
  processPowerPlantFuelDeliveriesTick,
  processWarehouseOverflowExportTick,
  rebuildBuildingFromRuins,
  repairBuilding,
  startBuildingTechResearch,
  toggleBuildingInsurance,
  toggleEmergencyFuelImport,
  type ProducedResourceLot,
  type UtilityTickSnapshot,
} from './BuildingSystem';
import {
  acceptNAPForPlayer,
  createCoalitionForPlayer,
  getPlayerCoalition,
  imposeEmbargoForPlayer,
  inviteToCoalitionForPlayer,
  leaveCoalitionForPlayer,
  processDiplomacyExpiryTick,
  proposeNAPForPlayer,
  respondToCoalitionInvite,
  toggleCoalitionGeology,
} from './CoalitionSystem';
import {
  acceptB2BContract,
  cancelB2BContract,
  executeCashTransferB2B,
  processContractsTick,
  proposeB2BContract,
  rejectB2BContract,
} from './ContractSystem';
import {
  calculateCoalitionNetWorthSum,
  getPlayerGlobalTechModifiers,
  calculatePlayerNetWorth,
  canWinByMarketDomination,
  createInitialMarketCycles,
  getCapitalRaceTarget,
  getCoalitionDominanceScore,
  getOverallDominanceScore,
  getPlayerEntrepreneurModifiers,
  getResourcePrice,
  processInsolvencyAndBailiffTick,
  processLoansTick,
  repayBankLoan,
  takeBankLoan,
  updateMarketCyclesTick,
  updateMarketPrices,
} from './EconomyEngine';
import {
  computeDynamicTaxAndZUS,
  lobbyGovernmentElection,
  placeLiveAuctionBid,
  processEventsTick,
  processPatentsAndTendersTick,
  submitTenderDelivery,
} from './EventSystem';
import { buyServiceVehicleForPlayer, processHazardsTick } from './HazardSystem';
import {
  computeLaborShortageIndex,
  fireWorkersFromBuilding,
  hireWorkersForBuilding,
  trainAllCrewsToMax,
  trainBuildingWorkers,
  trainBuildingWorkersToMax,
} from './HRSystem';
import {
  executeInfluenceAction,
  executeNuclearStrike,
  executeSiloMissileStrike,
  executeTacticalMissileStrike,
  processNuclearProjectTick,
  startSecretNuclearProject,
} from './InfluenceSystem';
import { recordMatchStatsSample, updatePlayerMatchStatsAccumTick } from './MatchStatsTracker';
import {
  applyHighwayPolicyToAllForPlayer,
  batchBuildRoadForPlayer,
  batchBuyPlotsForPlayer,
  batchSurveyPlotsForPlayer,
  buildPlayerRoadOnPlot,
  buyPlotForPlayer,
  generateMap,
  getPlayerOwnedPlotCount,
  proposePlotOfferForPlayer,
  recalculateSpatialNetwork,
  respondPlotOfferForPlayer,
  revealFogPlotForPlayer,
  sellPlotForPlayer,
  setRoadPolicyForPlayer,
  surveyAreaForPlayer,
  surveyPlotForPlayer,
} from './PlotSystem';
import {
  buyTreasuryBondForPlayer,
  executeGreyMarketActionForPlayer,
  issueCorporateBondForPlayer,
  processStockDividendsAndBondsTick,
  redeemTreasuryBondForPlayer,
  syncCorporateStocks,
  tradeCorporateStock,
} from './StockMarketSystem';
import { recalculateSynergiesAndPassengerDemand } from './SynergySystem';
import {
  addPlayerWarehouseStock,
  addPlotWarehouseStock,
  computeEmergencyResponseEtaGrid,
  computeNetworkClusters,
  consumePlayerWarehouseStockAny,
  getPlayerUnifiedResourceStock,
  processTollsAndLogisticsTick,
  reconcilePlayerWarehouseStock,
  refreshBuildingsRoadStatus,
  resolvePlayerDeliveryPlot,
  syncVehiclesForWorld,
} from './TransportSystem';
import type {
  AIStrategy,
  ArchetypeId,
  DifficultyPreset,
  GameSettings,
  GameState,
  HQVariantId,
  LastMpSession,
  LobbyState,
  Player,
  PlayerAction,
  PlayerCardProfile,
  ResourceType,
  SaveSlotId,
  SaveSlotMeta,
} from './types';

const AI_NAMES = [
  { name: 'Wiktor Kruk', company: 'Kruk Heavy Industries', strategy: 'industrialist' as AIStrategy },
  { name: 'Helena Vane', company: 'Vane Atom & Grid', strategy: 'energyMagnate' as AIStrategy },
  { name: 'Artur Sobieraj', company: 'Sobieraj Capital Estate', strategy: 'realEstate' as AIStrategy },
  { name: 'Marek Szary', company: 'Eminencja Media Group', strategy: 'shadowBroker' as AIStrategy },
  { name: 'Gen. Marek Wilk', company: 'Kondotier Tactical', strategy: 'military' as AIStrategy },
  { name: 'Zofia Lin', company: 'Nexus B2B Logistics', strategy: 'supplyChain' as AIStrategy },
  { name: 'Aleksander Novak', company: 'Novak Lithium & Tech', strategy: 'supplyChain' as AIStrategy },
];

export function createPlayerEntity(opts: {
  id: string;
  name: string;
  companyName: string;
  color: string;
  isAI: boolean;
  aiStrategy?: AIStrategy;
  aiDifficulty?: number;
  peerId?: string;
  connectionStatus?: Player['connectionStatus'];
  archetype?: ArchetypeId;
  hqVariant?: HQVariantId;
  playerCard?: PlayerCardProfile;
  difficultyPreset?: DifficultyPreset;
}): Player {
  const globalTech: Player['globalTech'] = {};
  for (const node of DEFAULT_GLOBAL_TECH_TREE) {
    globalTech[node.id] = { status: node.prerequisites.length === 0 ? 'available' : 'locked', progress: 0 };
  }
  const entrepreneurSkills: Player['entrepreneurSkills'] = {};
  for (const sk of DEFAULT_ENTREPRENEUR_SKILLS) {
    entrepreneurSkills[sk.id] = sk.prerequisites.length === 0 ? 'available' : 'locked';
  }

  const arch = opts.archetype ?? 'standard';
  const archMods = getArchetypeDefinition(arch).modifiers;
  const preset = DIFFICULTY_PRESETS[opts.difficultyPreset ?? 'standard'] ?? DIFFICULTY_PRESETS.standard;
  const startCash = Math.round(GAME_CONFIG.startingCash * preset.startingCashMult * archMods.startingCashMult);
  const startApproval = Math.max(10, Math.min(95, 50 + archMods.baseApprovalDelta));

  return {
    id: opts.id,
    name: opts.name,
    companyName: opts.companyName,
    color: opts.color,
    isAI: opts.isAI,
    aiStrategy: opts.aiStrategy,
    aiDifficulty: opts.aiDifficulty,
    peerId: opts.peerId,
    connectionStatus: opts.connectionStatus ?? (opts.isAI ? 'local' : 'connected'),
    corporationLevel: 1,
    cash: startCash,
    netWorth: startCash,
    incomePerMin: 0,
    expensesPerMin: 0,
    cashFlowPerMin: 0,
    electricityBalance: 0,
    waterBalance: 0,
    sewageBalance: 0,
    wasteBalance: 0,
    researchPoints: 15,
    skillPoints: 1,
    reputation: 50,
    militaryPower: 10,
    influence: {
      financial: 15,
      military: 10,
      social: 15,
      churchSupport: 15,
      mediaControl: 10,
      voterApproval: startApproval,
    },
    globalTech,
    entrepreneurSkills,
    loans: [],
    bonds: [],
    inspectionRisk: 0,
    warehouseStockpile: {},
    defaultAutoRepair: { enabled: true, threshold: 40 },
    activeTaxReliefTicks: 0,
    spiedPlayers: {},
    actionCooldowns: {},
    financialHistory: [
      {
        tick: 0,
        label: 'Start',
        revenue: 0,
        costs: 0,
        netIncome: 0,
        netWorth: startCash,
      },
    ],
    lastTickRevenueByCategory: {},
    lastTickCostsByCategory: {},
    lastTickTaxes: { cit: 0, property: 0, environmental: 0 },
    dominantStrategy: opts.aiStrategy ? AI_STRATEGY_LABELS[opts.aiStrategy] : 'Strategia Zrównoważona',
    totalRevenueEarned: 0,
    isEliminated: false,
    insolvencyGraceTicks: 0,
    coalitionId: null,
    leftCoalitionCooldown: 0,
    secretNuclearRevealed: false,
    nuclearProjectActive: false,
    nuclearProjectProgress: 0,
    nuclearWarheadsReady: 0,
    nuclearDetectedByPlayers: [],
    pinnedResources: ['coal', 'steel', 'oil', 'gold'],
    archetype: arch,
    hqVariant: opts.playerCard?.hqVariant ?? opts.hqVariant ?? 'classic',
    playerCard: opts.playerCard,
    secretGoals: [],
    secretGoalDominanceBonus: 0,
    revealedFogPlots: {},
    skillMilestonesEarned: [],
    statsAccum: {
      maxDebt: 0,
      tollEarned: 0,
      peakMarketTradeProfit: 0,
      totalPollution: 0,
      greenScore: 0,
      bailiffSeizures: 0,
      stockDividendsAndTrades: 0,
      patentsOwnedCount: 0,
      highApprovalTicks: 0,
      ownedPlotsPeak: 0,
    },
  };
}

export function initializeSinglePlayerGame(
  settings: GameSettings,
  playerName: string,
  companyName: string,
  playerColor: string,
  opts?: { archetype?: ArchetypeId; playerCard?: PlayerCardProfile }
): GameState {
  let effectiveSettings: GameSettings = settings;
  if (isRanked1hMode(settings.mode)) {
    const spec = getRanked1hLeagueSpec();
    effectiveSettings = {
      ...settings,
      mode: 'ranked_1h_autarky',
      difficultyPreset: 'kryzysowy',
      playerCount: 1,
      aiDifficulty: 2,
      mapSize: spec.mapSize,
      challengeDurationSeconds: spec.durationSeconds,
      economyMultiplier: 1.0,
      disastersEnabled: false,
      victoryMode: 'solo',
      dominationThreshold: 75,
      scenarioId: 'sandbox',
      mutators: { ...DEFAULT_MUTATORS },
      mapSeed: settings.mapSeed ?? spec.seed,
      rankedWeekKey: settings.rankedWeekKey ?? spec.weekKey,
    };
  } else if (settings.scenarioId === 'cold_war' && settings.playerCount < 3) {
    effectiveSettings = { ...settings, playerCount: 3 };
  }
  const diffPreset = effectiveSettings.difficultyPreset ?? 'standard';
  const aiArchetypes: ArchetypeId[] = ['industrial_giant', 'tech_incubator', 'investment_fund', 'logistics_cartel', 'eco_innovator'];
  const players: Player[] = [
    createPlayerEntity({
      id: 'player_1',
      name: playerName || 'Gracz',
      companyName: companyName || 'Dominion Capital S.A.',
      color: playerColor || PLAYER_COLORS[0],
      isAI: false,
      connectionStatus: 'local',
      archetype: opts?.archetype ?? 'standard',
      hqVariant: opts?.playerCard?.hqVariant ?? 'classic',
      playerCard: opts?.playerCard,
      difficultyPreset: diffPreset,
    }),
  ];

  const usedColors = new Set([playerColor]);
  for (let i = 1; i < effectiveSettings.playerCount; i++) {
    const template = AI_NAMES[(i - 1) % AI_NAMES.length];
    const color = PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[i % PLAYER_COLORS.length];
    usedColors.add(color);
    players.push(
      createPlayerEntity({
        id: `ai_${i}`,
        name: template.name,
        companyName: template.company,
        color,
        isAI: true,
        aiStrategy: template.strategy,
        aiDifficulty: effectiveSettings.aiDifficulty,
        archetype: aiArchetypes[(i - 1) % aiArchetypes.length],
        difficultyPreset: diffPreset,
      })
    );
  }

  return createBaseGameState(effectiveSettings, players, 'player_1');
}

export function initializeMultiplayerGame(lobby: LobbyState, localPlayerId: string): GameState {
  const isFast = lobby.mode === 'mp_fast';
  const diffPreset = lobby.difficultyPreset ?? 'standard';
  const rawLobbyPlayers =
    lobby.scenarioId === 'missile_warfare'
      ? lobby.players.filter((p) => !p.isAI)
      : lobby.players;
  const settings: GameSettings = {
    mode: lobby.mode,
    playerCount: rawLobbyPlayers.length,
    aiDifficulty: lobby.aiDifficulty,
    mapSize: lobby.mapSize,
    challengeDurationSeconds: isFast ? GAME_CONFIG.mpFastDurationSeconds : 0,
    economyMultiplier: isFast ? 2.4 : 1.0,
    disastersEnabled: lobby.disastersEnabled ?? false,
    victoryMode: lobby.victoryMode ?? 'solo',
    dominationThreshold: lobby.dominationThreshold ?? 75,
    netWorthTarget: lobby.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET,
    difficultyPreset: diffPreset,
    scenarioId: lobby.scenarioId ?? 'sandbox',
    mutators: lobby.mutators ? { ...lobby.mutators } : { ...DEFAULT_MUTATORS },
  };

  const players: Player[] = rawLobbyPlayers.map((lp, idx) =>
    createPlayerEntity({
      id: lp.id,
      name: lp.name,
      companyName: lp.companyName,
      color: lp.color || PLAYER_COLORS[idx % PLAYER_COLORS.length],
      isAI: lp.isAI,
      aiStrategy: lp.aiStrategy ?? AI_NAMES[idx % AI_NAMES.length].strategy,
      aiDifficulty: lobby.aiDifficulty,
      peerId: lp.peerId,
      connectionStatus: lp.isAI ? 'local' : lp.connected ? 'connected' : 'disconnected',
      archetype: lp.archetype ?? 'standard',
      hqVariant: lp.playerCard?.hqVariant ?? 'classic',
      playerCard: lp.playerCard,
      difficultyPreset: diffPreset,
    })
  );

  return createBaseGameState(settings, players, localPlayerId);
}

function applyScenarioSetup(state: GameState): void {
  const scenario = state.settings.scenarioId ?? 'sandbox';
  const size = state.settings.mapSize;
  const center = Math.floor(size / 2);

  if (scenario === 'fallen_giant') {
    const preset = DIFFICULTY_PRESETS[state.settings.difficultyPreset ?? 'standard'] ?? DIFFICULTY_PRESETS.standard;
    const plotAt = (gx: number, gy: number) =>
      state.plots.find((p) => p.gridX === gx && p.gridY === gy) ?? null;

    // 1. Wyrównany, dynamiczny start bez paraliżującego długu: gracze i boty budują zaplecze pod aukcje Syndykatu
    for (const pl of state.players) {
      pl.loans = [];
      pl.cash = Math.max(1_250_000, Math.round(GAME_CONFIG.startingCash * preset.startingCashMult * 1.4));
    }

    // 2. Centralna Aleja Syndykatu w sercu mapy zapewniająca pełne połączenie drogowe dla obiektów z licytacji
    for (let dx = -3; dx <= 3; dx++) {
      const rp = plotAt(center + dx, center);
      if (!rp) continue;
      if (rp.terrain === 'water') rp.terrain = 'urban';
      rp.hasRoad = true;
      rp.roadType = 'highway';
      rp.building = null;
      rp.tollRate = 'free';
      rp.ownerId = null;
      rp.purchasable = false;
      rp.isPlayerRoad = false;
    }

    // Upewnij się, że Aleja łączy się z główną siecią dróg mapy (łącznik pionowy do najbliższej drogi)
    const centralRoadSample = plotAt(center, center);
    if (centralRoadSample) {
      let linkedToMain = false;
      for (const p of state.plots) {
        if (
          p.hasRoad &&
          Math.abs(p.gridX - center) <= 3 &&
          p.gridY === center - 1
        ) {
          linkedToMain = true;
          break;
        }
      }
      if (!linkedToMain) {
        for (let gy = 0; gy < size; gy++) {
          const vp = plotAt(center, gy);
          if (!vp) continue;
          if (vp.terrain === 'water') vp.terrain = 'grass';
          if (!vp.building) {
            vp.hasRoad = true;
            vp.roadType = 'local';
            vp.tollRate = 'free';
            vp.purchasable = false;
          }
        }
      }
    }

    // 3. Umieść wszystkie 4 unikatowe Mega-Struktury Upadłego Giganta wokół centralnej Alei
    const megaPlacements: Array<{
      dx: number;
      dy: number;
      type: 'giantFoundry' | 'giantUtilityCore' | 'giantConglomerateVault' | 'giantResearchSpire';
    }> = [
      { dx: -2, dy: -1, type: 'giantFoundry' },
      { dx: 2, dy: -1, type: 'giantUtilityCore' },
      { dx: -2, dy: 1, type: 'giantConglomerateVault' },
      { dx: 2, dy: 1, type: 'giantResearchSpire' },
    ];

    for (const slot of megaPlacements) {
      const mp = plotAt(center + slot.dx, center + slot.dy);
      if (!mp) continue;
      mp.terrain = 'urban';
      mp.ownerId = null;
      mp.purchasable = false;
      mp.hasRoad = false;
      mp.roadType = 'none';
      mp.isPlayerRoad = false;
      mp.auctionReserveMult = 1.0;
      if (slot.type === 'giantUtilityCore') {
        mp.hasWater = true;
      }
      createScenarioPrebuiltBuilding(state, mp, 'fallen_giant_pool', slot.type, {
        level: 3,
        condition: 100,
        isActive: false,
      });
    }

    const en = getCurrentLanguage() === 'en';
    state.news.unshift({
      id: 'scn_fg_intro',
      headline: en
        ? '🏛️ Scenario: Fallen Giant — Battle for 4 Unique Mega-Structures!'
        : '🏛️ Scenariusz: Upadek Giganta — Wyścig o 4 Unikatowe Mega-Struktury!',
      brief: en
        ? 'The central monopoly collapsed! Four monumental Syndicate Mega-Structures (Foundry, Hydro-Grid Core, Sovereign Vault, Research Spire) await live auctions from Tick 12.'
        : 'Dawny monopol upadł! W sercu mapy stoją 4 monumentalne Mega-Struktury Syndykatu (Odlewnia, Rdzeń Hydro-MW, Skarbiec, Iglica R&D) dostępne na aukcjach od 12. tury.',
      fullText: en
        ? 'Build your industrial cash engine fast to outbid rivals on 3.8M–5.8M Syndicate auctions. Unsold structures return next round at -12% reserve!'
        : 'Rozwiń własną gospodarkę i gromadź kapitał na zacięte licytacje (3,8–5,8 mln zł). Niesprzedane kolosy wracają w kolejnej rundzie z ceną obniżoną o 12%!',
      analysis: en
        ? 'Securing even one Mega-Structure warps late-game industrial output, utilities, cashflow, or tech speed.'
        : 'Przejęcie nawet jednej Mega-Struktury daje potężną przewagę przemysłową, energetyczną, finansową lub naukową.',
      hints: en
        ? [
            'Fallen Giant Mega-Structures cannot be built manually — win them in live Syndicate auctions!',
            'Check the Top Ticker every 26 ticks starting at Tick 12 to place bids.',
          ]
        : [
            'Mega-Struktury nie pojawiają się w menu budowy — zdobądź je wyłącznie na żywo na aukcjach!',
            'Śledź pasek aukcji na górnym tickerze od 12. tury (co 26 cykli).',
          ],
      type: 'opportunity',
      dateLabel: '01 Sty 2026',
      tick: 0,
      read: false,
    });
  } else if (scenario === 'cold_war' && state.players.length >= 2) {
    state.settings.victoryMode = 'coalition';
    const half = Math.ceil(state.players.length / 2);
    const northMembers = state.players.slice(0, half).map((p) => p.id);
    const southMembers = state.players.slice(half).map((p) => p.id);
    const northColId = 'col_cw_north';
    const southColId = 'col_cw_south';
    state.coalitions = [
      {
        id: northColId,
        name: 'Blok Północny',
        tag: 'NORD',
        color: '#38bdf8',
        leaderId: northMembers[0],
        memberIds: northMembers,
        invitedPlayerIds: [],
        shareGeology: true,
        createdTick: 0,
      },
      {
        id: southColId,
        name: 'Blok Południowy',
        tag: 'SUD',
        color: '#f43f5e',
        leaderId: southMembers[0],
        memberIds: southMembers,
        invitedPlayerIds: [],
        shareGeology: true,
        createdTick: 0,
      },
    ];
    for (const p of state.players) {
      p.coalitionId = northMembers.includes(p.id) ? northColId : southColId;
    }
    state.embargoes = state.embargoes ?? [];
    for (const nId of northMembers) {
      for (const sId of southMembers) {
        state.embargoes.push({ issuerId: nId, targetId: sId, expiresTick: 9999 });
        state.embargoes.push({ issuerId: sId, targetId: nId, expiresTick: 9999 });
      }
    }
    state.news.unshift({
      id: 'scn_cw_intro',
      headline: '⚔️ Scenariusz: Zimna Wojna Korporacji (NORD vs SUD)!',
      brief: 'Wszystkie firmy zostały podzielone na dwa bloki objęte wzajemnym embargiem handlowym. Wspólne drogi koalicji i zbrojenia są kluczowe!',
      fullText: 'Członkowie Twojego bloku dzielą badania geologiczne i korzystają z darmowego przejazdu po sojuszniczych autostradach.',
      analysis: 'W trybie koalicyjnym walczycie razem o dominację sojuszu.',
      hints: [],
      type: 'negative',
      dateLabel: '01 Sty 2026',
      tick: 0,
      read: false,
    });
  } else if (scenario === 'green_transition') {
    if (state.government) {
      state.government.lobbyVotes.ecological = 5;
    }
    state.news.unshift({
      id: 'scn_gt_intro',
      headline: '🌿 Scenariusz: Zielona Transformacja — Ustawa CO₂ od 40. tury!',
      brief:
        'Już od 40. tury wchodzi ostry podatek CO₂ (do 5 200 zł/turę) na węgiel, ropę i spalarnie. Farmy OZE, baterie, oczyszczalnie i recykling otrzymują -30% kosztów utrzymania i +28% premii!',
      fullText: 'Wczesna transformacja energetyczna uchroni spółkę przed gigantycznym podatkiem emisyjnym.',
      analysis: 'Farmy wiatrowe, słoneczne, baterie EV i recykling otrzymają wsparcie rządowe od startu.',
      hints: [],
      type: 'forecast',
      dateLabel: '01 Sty 2026',
      tick: 0,
      read: false,
    });
  } else if (scenario === 'gold_rush') {
    state.news.unshift({
      id: 'scn_gr_intro',
      headline: '💎 Scenariusz: Gorączka Złota i Diamentów!',
      brief:
        'Geolodzy zgłaszają wyjątkowo bogate żyły złota, diamentów i litu pod mapą! Koszt geologii i georadaru 3×3 spadł o 45%, wydobycie kruszców przyspiesza o +22%.',
      fullText: 'Wyślij geologów i Georadar 3×3 zanim konkurencja wykupi najbogatsze grunty.',
      analysis: 'Wysoka zmienność cen premiuje szybkie kontrakty i arbitraż w trakcie baniek.',
      hints: [],
      type: 'opportunity',
      dateLabel: '01 Sty 2026',
      tick: 0,
      read: false,
    });
  } else if (scenario === 'missile_warfare') {
    for (const rp of state.resourcePrices) {
      if (['steel', 'uranium', 'electronics', 'semiconductors', 'fuel', 'oil'].includes(rp.type)) {
        rp.price = Math.round(rp.price * 1.22);
      }
    }
    state.news.unshift({
      id: 'scn_mw_intro',
      headline: '🚀 SCENARIUSZ ONLINE PvP: Wojna Rakietowa Aktywna!',
      brief:
        'Gospodarka wojenna podbija ceny Stali, Elektroniki, Paliw i Uranu! Silosy Rakietowe dostępne od Poziomu 1, a Tarcze Antyrakietowe chronią sektor w promieniu 5 pól.',
      fullText:
        'Zbieraj zapasy surowców na salwy EMP (3×3) lub Strategiczne Rakiety Balistyczne i łącz Tarcze Antyrakietowe dla ponad 90% obrony!',
      analysis: 'Uwaga: 2 lub więcej ataków strategicznych wywoła Sankcje Międzynarodowe.',
      hints: [
        'Silos Rakietowy i Tarcza Antyrakietowa znajdują się w zakładce Militarnej menu budowy.',
        'Nakładające się Tarcze Antyrakietowe sumują szansę przechwycenia pocisków!',
      ],
      type: 'negative',
      dateLabel: '01 Sty 2026',
      tick: 0,
      read: false,
    });
  }
}

function createBaseGameState(settings: GameSettings, players: Player[], currentPlayerId: string): GameState {
  const plots = generateMap(settings.mapSize, settings.mapSeed, {
    goldRush: settings.scenarioId === 'gold_rush',
    playerCount: players.length,
  });
  const resourcePrices = createInitialResourcePrices();
  const domThreshold = settings.dominationThreshold ?? 75;
  const netWorthTarget = settings.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET;
  const normalizedSettings: GameSettings = {
    ...settings,
    economyMultiplier: settings.economyMultiplier ?? 1,
    disastersEnabled: settings.disastersEnabled ?? false,
    dominationThreshold: domThreshold,
    netWorthTarget,
  };

  const state: GameState = {
    saveSchemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
    rankedWeekKey: normalizedSettings.rankedWeekKey,
    rankedRunId: null,
    phase: 'Playing',
    speed: 1,
    time: { tick: 0, day: 1, month: 1, year: 2026, hour: 9, minute: 0 },
    elapsedSeconds: 0,
    lastSyncTimestamp: Date.now(),
    speedRequest: null,
    settings: normalizedSettings,
    challengeTimeRemaining:
      settings.mode === 'challenge1h' ||
      settings.mode === 'mp_fast' ||
      settings.mode === 'ranked_1h_autarky'
        ? settings.challengeDurationSeconds || 3600
        : 0,
    challengeCompleted: false,
    winnerId: null,
    victoryReason: null,
    players,
    currentPlayerId,
    plots,
    resourcePrices,
    globalTechDefs: DEFAULT_GLOBAL_TECH_TREE.map((t) => ({ ...t })),
    entrepreneurSkillDefs: DEFAULT_ENTREPRENEUR_SKILLS.map((s) => ({ ...s })),
    activeEvents: [],
    pendingForecasts: [],
    news: [
      {
        id: 'welcome_edition',
        headline: `${GAME_CONFIG.title}: Rynek otwarty! Nowi gracze ruszają po dominację`,
        brief:
          'Bank centralny utrzymuje stabilne stopy procentowe. Analitycy spodziewają się ostrej rywalizacji o złoża surowców, energetykę i strategiczne grunty.',
        fullText:
          'Dzisiejsze wydanie Dziennika Rynkowego otwiera nowy rozdział gospodarki. Zaczynasz jako Start-up (Poziom 1) — rozwijaj majątek i edukację, aby awansować na wyższe Poziomy Korporacji i odblokowywać miedź, złoto, jubilerstwo, porty, lotniska cargo, jednostki HAZMAT oraz atom.',
        analysis: 'Zbuduj własne drogi łączące kopalnie z główną arterią i kontroluj bilans prądu oraz wody w górnym pasku.',
        hints: [
          'Kliknij działkę na mapie i kup grunt z dobrym dostępem do drogi lub połóż własną drogę.',
          'Złóż ofertę wykupu działki konkurentowi, jeśli blokuje ważne złoża!',
        ],
        type: 'neutral',
        dateLabel: '01 Sty 2026',
        tick: 0,
        read: false,
      },
    ],
    contracts: [],
    cashTransfers: [],
    plotOffers: [],
    vehicles: [],
    transportLines: [],
    dispatches: [],
    fuelDeliveries: [],
    b2bRoutes: [],
    stocks: [],
    coalitions: [],
    naps: [],
    embargoes: [],
    patents: [],
    tenders: [],
    marketCycles: createInitialMarketCycles(),
    blastEffects: [],
    chatMessages: [],
    networkRevision: 1,
    baseTaxRate: GAME_CONFIG.baseTaxRateCIT,
    taxRate: GAME_CONFIG.baseTaxRateCIT,
    zusMultiplier: 1.0,
    baseInterestRate: GAME_CONFIG.baseLoanInterestRate,
    voterMood: 10,
    laborShortageIndex: 10,
    activeLaws: [],
    monopolyThreshold: domThreshold,
    disconnectAlert: null,
    notifications: [],
    government: {
      currentGov: 'free_market',
      nextElectionTick: 72,
      lastElectionTick: 0,
      lobbyVotes: { free_market: 2, ecological: 1, interventionist: 2 },
    },
    liveAuction: null,
    matchStatsHistory: [],
    greenTransitionEntered: false,
    carbonTaxActive: false,
    matchId: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    activeBreakthrough: null,
    missileFlights: [],
    activeMissileAlert: null,
  };

  applyScenarioSetup(state);
  assignSecretGoalsForPlayers(state);
  syncCorporateStocks(state);
  for (const st of state.stocks ?? []) {
    st.buybackReserve = st.buybackReserve ?? 0;
  }
  recalculateSpatialNetwork(state.plots);
  refreshBuildingsRoadStatus(state);
  recalculateSynergiesAndPassengerDemand(state);
  computeEmergencyResponseEtaGrid(state, currentPlayerId);
  syncVehiclesForWorld(state);
  recordMatchStatsSample(state, true);
  return state;
}

const lastWorldSyncSigByMatch = new Map<string, string>();

function syncWorldNetworkOnTick(state: GameState): void {
  const matchKey = state.matchId ?? 'default';
  const coalitionSig = state.coalitions?.map((c) => `${c.id}:${c.memberIds.length}`).join(',') ?? '';
  const embargoSig = state.embargoes?.length ?? 0;
  let anomalySig = 0;
  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if ((p.irradiatedTicks ?? 0) > 0) anomalySig += (i + 1) * 3;
    if (p.building?.destroyedRuins) anomalySig += (i + 1) * 7;
  }
  const sig = `${state.networkRevision ?? 0}|${coalitionSig}|${embargoSig}|${anomalySig}`;
  const isDirty = lastWorldSyncSigByMatch.get(matchKey) !== sig;
  if (isDirty) {
    lastWorldSyncSigByMatch.set(matchKey, sig);
    recalculateSpatialNetwork(state.plots);
    refreshBuildingsRoadStatus(state);
    recalculateSynergiesAndPassengerDemand(state);
    computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
    syncVehiclesForWorld(state);
    return;
  }

  // Okresowe lekkie odświeżenie synergi/popytu/pojazdów bez zbędnego BFS przy braku zmian sieci drogowej
  if (state.time.tick % 20 === 0) {
    recalculateSpatialNetwork(state.plots);
    recalculateSynergiesAndPassengerDemand(state);
    computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
    syncVehiclesForWorld(state);
  }
}

export function stepGameSimulation(state: GameState): void {
  if (state.phase !== 'Playing' || state.speed === 0) return;

  state.time.tick += 1;
  state.time.day += 1;
  if (state.time.day > 30) {
    state.time.day = 1;
    state.time.month += 1;
    if (state.time.month > 12) {
      state.time.month = 1;
      state.time.year += 1;
    }
  }
  state.lastSyncTimestamp = Date.now();

  processEventsTick(state);
  updateMarketCyclesTick(state);
  processDiplomacyExpiryTick(state);
  const { effectiveTaxRate, effectiveZusMult } = computeDynamicTaxAndZUS(state);
  state.taxRate = effectiveTaxRate;
  state.zusMultiplier = effectiveZusMult;
  state.laborShortageIndex = computeLaborShortageIndex(state);

  // Przelicz bilans mediów każdego gracza przed tiknięciem budynków (z rozbiciem na klastry sieciowe)
  const utilityByPlayer = new Map<string, UtilityTickSnapshot>();
  const allProducedLots: ProducedResourceLot[] = [];
  const preNetworkRev = state.networkRevision ?? 0;
  const preClusters = computeNetworkClusters(state);
  for (const player of state.players) {
    if (player.isEliminated) continue;
    const minTechMilPower = getPlayerGlobalTechModifiers(state, player).militaryPower;
    if (minTechMilPower > 0 && player.militaryPower < minTechMilPower) {
      player.militaryPower = minTechMilPower;
    }
    const util = computePlayerUtilityAndResourceBalance(state, player, preClusters);
    player.electricityBalance = util.electricityNet;
    player.waterBalance = util.waterNet;
    player.sewageBalance = util.sewageNet;
    player.wasteBalance = util.wasteNet;
    const byCluster: NonNullable<UtilityTickSnapshot['byCluster']> = {};
    for (const c of util.clusters ?? []) {
      byCluster[c.clusterId] = {
        elecRatio: c.electricityCoverageRatio,
        waterRatio: c.waterCoverageRatio,
        sewageNet: c.sewageNet,
        wasteNet: c.wasteNet,
      };
    }
    const b2bDivertRemaining: Partial<Record<ResourceType, number>> = {};
    for (const c of state.contracts) {
      if (
        c.status === 'active' &&
        c.sellerId === player.id &&
        c.kind !== 'spot' &&
        c.kind !== 'barter' &&
        c.transportMode !== 'blocked' &&
        c.quantityPerTick > 0
      ) {
        const buyer = state.players.find((bp) => bp.id === c.buyerId && !bp.isEliminated);
        if (buyer && buyer.cash >= c.quantityPerTick * c.pricePerUnit * 0.25) {
          b2bDivertRemaining[c.resource] = (b2bDivertRemaining[c.resource] ?? 0) + c.quantityPerTick;
        }
      }
    }

    utilityByPlayer.set(player.id, {
      elecRatio: util.electricityCoverageRatio,
      waterRatio: util.waterCoverageRatio,
      sewageNet: util.sewageNet,
      wasteNet: util.wasteNet,
      byCluster,
      producedLots: allProducedLots,
      b2bDivertRemaining,
    });

    player.lastTickRevenueByCategory = {};
    player.lastTickCostsByCategory = {};
    player.lastTickTaxes = { cit: 0, property: 0, environmental: 0 };

    if (player.activeTaxReliefTicks > 0) player.activeTaxReliefTicks--;
    for (const k of Object.keys(player.spiedPlayers)) {
      player.spiedPlayers[k]--;
      if (player.spiedPlayers[k] <= 0) delete player.spiedPlayers[k];
    }
    for (const k of Object.keys(player.actionCooldowns)) {
      player.actionCooldowns[k]--;
      if (player.actionCooldowns[k] <= 0) delete player.actionCooldowns[k];
    }

    // Pasywny przyrost pkt Prezesa (1 pkt / 36 tur) + kamienie milowe korporacji
    if (state.time.tick % 36 === 0) {
      player.skillPoints += 1;
    }

    const milestones = player.skillMilestonesEarned ?? [];
    if (!milestones.includes('nw_10m') && player.netWorth >= 10_000_000) {
      milestones.push('nw_10m');
      player.skillPoints += 2;
    }
    if (!milestones.includes('nw_25m') && player.netWorth >= 25_000_000) {
      milestones.push('nw_25m');
      player.skillPoints += 3;
    }
    if (!milestones.includes('rev_500k') && player.totalRevenueEarned >= 1_500_000) {
      milestones.push('rev_500k');
      player.skillPoints += 1;
    }
    player.skillMilestonesEarned = milestones;

    const entMods = getPlayerEntrepreneurModifiers(state, player);
    const archResMult = getArchetypeDefinition(player.archetype).modifiers.researchSpeedMult;
    for (const def of state.globalTechDefs) {
      const gt = player.globalTech[def.id];
      if (!gt || gt.status !== 'researching') continue;
      gt.progress = Math.min(100, gt.progress + (100 / def.researchTicks) * (1 + entMods.researchSpeedBonus) * archResMult);
      if (gt.progress >= 100) {
        gt.status = 'done';
        if (def.modifiers.militaryPower) {
          player.militaryPower += def.modifiers.militaryPower;
        }
        for (const otherDef of state.globalTechDefs) {
          const og = player.globalTech[otherDef.id];
          if (
            og &&
            og.status === 'locked' &&
            otherDef.prerequisites.every((pid) => player.globalTech[pid]?.status === 'done')
          ) {
            og.status = 'available';
          }
        }
        if (player.id === state.currentPlayerId) {
          const lang = getCurrentLanguage();
          const en = lang === 'en';
          const locDef = localizeTechNode(def, lang);
          pushNotification(
            state,
            en ? 'Research Complete' : 'Badania ukończone',
            en
              ? `Technology "${locDef.name}" has been deployed!`
              : `Technologia "${locDef.name}" została wdrożona!`,
            'success'
          );
        }
      }
    }
  }

  // Pożary i incydenty HAZMAT
  processHazardsTick(state);

  const supplyAccum: Partial<Record<ResourceType, number>> = {};
  const demandAccum: Partial<Record<ResourceType, number>> = {};

  // Faza I: Podatek gruntowy + wydobycie, OZE bez paliwa i gospodarka odpadami
  const deferredProcessingPlots: typeof state.plots = [];
  const deferredFuelPowerPlots: typeof state.plots = [];
  for (const plot of state.plots) {
    const owner = plot.ownerId ? state.players.find((p) => p.id === plot.ownerId) : undefined;
    if (!owner || owner.isEliminated) continue;

    const propTax = GAME_CONFIG.propertyTaxPerPlotPerTick * (plot.terrain === 'urban' ? 1.5 : 1);
    owner.cash -= propTax;
    owner.lastTickTaxes.property += propTax;
    owner.lastTickCostsByCategory['Podatek od Nieruchomości'] =
      (owner.lastTickCostsByCategory['Podatek od Nieruchomości'] ?? 0) + propTax;

    if (plot.building && plot.building.isActive && !plot.building.destroyedRuins) {
      const cat = BUILDING_DEFINITIONS[plot.building.type].category;
      const isFuelPowerPlant = getPowerPlantFuelSpec(plot.building.type) !== null;
      if (isFuelPowerPlant) {
        deferredFuelPowerPlots.push(plot);
      } else if (cat === 'mining' || cat === 'energy' || cat === 'waste') {
        processBuildingTick(
          plot.building,
          plot,
          owner,
          state,
          supplyAccum,
          demandAccum,
          utilityByPlayer.get(owner.id)
        );
      } else {
        deferredProcessingPlots.push(plot);
      }
    }
  }

  // Faza II: Przetwórstwo (m.in. Rafinerie Ropy), nieruchomości, usługi, bezpieczeństwo i wpływy
  for (const plot of deferredProcessingPlots) {
    const owner = plot.ownerId ? state.players.find((p) => p.id === plot.ownerId) : undefined;
    if (!owner || !plot.building) continue;
    processBuildingTick(
      plot.building,
      plot,
      owner,
      state,
      supplyAccum,
      demandAccum,
      utilityByPlayer.get(owner.id)
    );
  }

  // Rozliczenie fizycznych kontraktów B2B i dostawy paliwa do elektrowni
  const b2bReceipts = processContractsTick(state);
  processPowerPlantFuelDeliveriesTick(state, allProducedLots, b2bReceipts);

  // Faza III: Elektrownie konwencjonalne i jądrowe spalają zgromadzony zapas paliwa
  for (const plot of deferredFuelPowerPlots) {
    const owner = plot.ownerId ? state.players.find((p) => p.id === plot.ownerId) : undefined;
    if (!owner || !plot.building) continue;
    processBuildingTick(
      plot.building,
      plot,
      owner,
      state,
      supplyAccum,
      demandAccum,
      utilityByPlayer.get(owner.id)
    );
  }
  // Automatyczny eksport nadwyżek ponad per-resource cap w otwartym SP
  processWarehouseOverflowExportTick(state);
  // Odśwież bilans mediów po pracy elektrowni paliwowych bez powtarzania BFS, jeśli topologia sieci się nie zmieniła
  const postClusters = (state.networkRevision ?? 0) === preNetworkRev ? preClusters : computeNetworkClusters(state);
  for (const player of state.players) {
    if (player.isEliminated) continue;
    const postUtil = computePlayerUtilityAndResourceBalance(state, player, postClusters);
    player.electricityBalance = postUtil.electricityNet;
    player.waterBalance = postUtil.waterNet;
    player.sewageBalance = postUtil.sewageNet;
    player.wasteBalance = postUtil.wasteNet;
  }

  processPatentsAndTendersTick(state);
  processNuclearProjectTick(state);
  processTollsAndLogisticsTick(state);

  for (const player of state.players) {
    if (player.isEliminated) continue;
    const loanPaid = processLoansTick(player);
    if (loanPaid > 0) {
      player.lastTickCostsByCategory['Raty Kredytowe'] =
        (player.lastTickCostsByCategory['Raty Kredytowe'] ?? 0) + loanPaid;
    }
    if ((player.sanctionsTicksRemaining ?? 0) > 0) {
      player.sanctionsTicksRemaining = (player.sanctionsTicksRemaining ?? 1) - 1;
      const sanctionFee = 12_000;
      player.cash -= sanctionFee;
      player.lastTickCostsByCategory['Utrzymanie i Kary'] =
        (player.lastTickCostsByCategory['Utrzymanie i Kary'] ?? 0) + sanctionFee;
    }
  }

  processStockDividendsAndBondsTick(state);
  updateMarketPrices(state, supplyAccum, demandAccum);
  processInsolvencyAndBailiffTick(state);

  for (const player of state.players) {
    if (player.isEliminated) continue;
    const totalRev = Object.values(player.lastTickRevenueByCategory).reduce((a, b) => a + b, 0);
    const totalCosts = Object.values(player.lastTickCostsByCategory).reduce((a, b) => a + b, 0) + player.lastTickTaxes.cit;
    const netTick = totalRev - totalCosts;

    player.incomePerMin = Math.round(totalRev * 60);
    player.expensesPerMin = Math.round(totalCosts * 60);
    player.cashFlowPerMin = Math.round(netTick * 60);
    player.netWorth = calculatePlayerNetWorth(player, state);
    player.ownedPlotCount = getPlayerOwnedPlotCount(state, player.id);
    player.dominantStrategy = detectDominantStrategy(state, player);

    const prevLevel = player.corporationLevel;
    const nextLevel = computeCorporationLevel(state, player);
    if (nextLevel > prevLevel) {
      player.corporationLevel = nextLevel;
      const msKey = `corp_${nextLevel}`;
      player.skillMilestonesEarned = player.skillMilestonesEarned ?? [];
      if (!player.skillMilestonesEarned.includes(msKey)) {
        player.skillMilestonesEarned.push(msKey);
        player.skillPoints += 2;
      }
      if (player.id === state.currentPlayerId) {
        const lang = getCurrentLanguage();
        const en = lang === 'en';
        const lvl = localizeCorpLevel(CORPORATION_LEVELS[nextLevel], lang);
        pushNotification(
          state,
          en ? `Corporation Promotion: Level ${nextLevel}!` : `Awans Korporacji: Poziom ${nextLevel}!`,
          en
            ? `Your company reached "${lvl.name}" status, earned +2 CEO Skill Pts, and unlocked new sectors!`
            : `Twoja firma osiągnęła status "${lvl.name}", zdobyła +2 pkt Prezesa i odblokowała nowe sektory!`,
          'success'
        );
      }
    }

    if (state.time.tick % 3 === 0) {
      player.financialHistory = [
        ...player.financialHistory.slice(-24),
        {
          tick: state.time.tick,
          label: formatGameDate(state.time),
          revenue: Math.round(totalRev),
          costs: Math.round(totalCosts),
          netIncome: Math.round(netTick),
          netWorth: player.netWorth,
        },
      ];
    }
  }

  let aiIdx = 0;
  for (const player of state.players) {
    if (player.isAI) {
      executeAITurn(state, player, aiIdx++);
    }
  }

  evaluateSecretGoalsTick(state);
  updatePlayerMatchStatsAccumTick(state);

  syncWorldNetworkOnTick(state);
  recordMatchStatsSample(state);

  checkVictoryConditions(state);
}

function detectDominantStrategy(state: GameState, player: Player): string {
  const blds = state.plots.filter((p) => p.ownerId === player.id && p.building).map((p) => p.building!);
  if (blds.length === 0) return 'Inwestor Gruntowy';
  const counts: Record<string, number> = {};
  for (const b of blds) {
    counts[b.category] = (counts[b.category] ?? 0) + 1;
  }
  const topCat = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  switch (topCat) {
    case 'mining':
    case 'processing':
      return 'Baron Surowcowo-Przemysłowy';
    case 'energy':
    case 'waste':
    case 'education':
      return 'Monopolista Energetyczno-Tech';
    case 'real_estate':
    case 'attractions':
    case 'finance':
      return 'Magnat Nieruchomości i Luksusu';
    case 'influence':
      return 'Szara Eminencja';
    case 'military':
      return 'Korporacyjny Kondotier';
    case 'logistics':
      return 'Architekt Łańcuchów B2B';
    default:
      return 'Konglomerat Dywersyfikowany';
  }
}

function checkVictoryConditions(state: GameState): void {
  const en = getCurrentLanguage() === 'en';
  if (state.winnerId || state.challengeCompleted) return;
  if (state.settings.weeklyChallengeId && state.settings.weeklyTargetNetWorth) {
    const human = state.players.find((p) => !p.isAI && !p.isEliminated);
    if (human && human.netWorth >= state.settings.weeklyTargetNetWorth) {
      state.winnerId = human.id;
      state.challengeCompleted = true;
      state.speed = 0;
      state.victoryReason = en
        ? `Completed Weekly Challenge (${state.settings.weeklyChallengeId}) reaching ${formatMoney(human.netWorth, 'en')} in ${state.time.tick} ticks!`
        : `Ukończono Wyzwanie Tygodnia (${state.settings.weeklyChallengeId}) osiągając ${formatMoney(human.netWorth, 'pl')} w ${state.time.tick} cykli!`;
      return;
    }
    if (state.time.year >= (state.settings.weeklyMaxYear ?? 2034)) {
      state.challengeCompleted = true;
      state.speed = 0;
      state.victoryReason = en
        ? `Weekly Challenge time (${state.settings.weeklyChallengeId}) expired before reaching the net-worth target.`
        : `Czas Wyzwania Tygodnia (${state.settings.weeklyChallengeId}) upłynął przed osiągnięciem celu wyceny.`;
      return;
    }
  }
  const activePlayers = state.players.filter((p) => !p.isEliminated);
  if (state.players.length > 1 && activePlayers.length === 1) {
    const survivor = activePlayers[0];
    state.winnerId = survivor.id;
    state.victoryReason = en
      ? `${survivor.companyName} outlasted the crisis and became the sole surviving corporation!`
      : `${survivor.companyName} przetrwała kryzys i została jedyną aktywną korporacją na rynku!`;
    if (state.settings.mode === 'mp_fast' || state.settings.mode === 'mp_long') {
      state.phase = 'GameOver';
    }
    return;
  }

  if (state.settings.victoryMode === 'billionaire') {
    const targetNetWorth = getCapitalRaceTarget(state);
    const contenders = activePlayers
      .filter((p) => p.netWorth >= targetNetWorth)
      .sort((a, b) => b.netWorth - a.netWorth);
    if (contenders.length > 0) {
      const winner = contenders[0];
      state.winningCoalitionId = null;
      state.winnerId = winner.id;
      state.challengeCompleted = true;
      state.speed = 0;
      const targetLabel = formatBillionaireTargetLabel(targetNetWorth, en ? 'en' : 'pl');
      state.victoryReason = en
        ? `${winner.companyName} was the first corporation to exceed ${targetLabel} net worth (${formatMoney(winner.netWorth, 'en')})!`
        : `${winner.companyName} jako pierwsza przekroczyła ${targetLabel} wyceny netto (${formatMoney(winner.netWorth, 'pl')})!`;
      if (state.settings.mode === 'mp_fast' || state.settings.mode === 'mp_long') {
        state.phase = 'GameOver';
      }
    }
    return;
  }

  const domThreshold = state.settings.dominationThreshold ?? state.monopolyThreshold ?? 75;

  if (state.time.tick >= 40 && canWinByMarketDomination(state)) {
    if (state.settings.victoryMode === 'coalition' && state.coalitions && state.coalitions.length > 0) {
      for (const col of state.coalitions) {
        const activeMembers = col.memberIds.filter((id) => state.players.some((p) => p.id === id && !p.isEliminated));
        if (activeMembers.length === 0) continue;
        const combinedNW = calculateCoalitionNetWorthSum(state, col.id);
        const combinedBuildings = state.plots.filter(
          (pl) => pl.ownerId && activeMembers.includes(pl.ownerId) && pl.building && !pl.building.destroyedRuins
        ).length;
        const coalitionDominance = getCoalitionDominanceScore(state, activeMembers);

        if (coalitionDominance >= domThreshold && combinedNW >= 16_000_000 && combinedBuildings >= 6) {
          state.winningCoalitionId = col.id;
          state.winnerId = col.leaderId;
          const pctVal = coalitionDominance;
          state.victoryReason = en
            ? `Coalition [${col.tag}] ${col.name} achieved combined market domination (${pctVal}% at ${domThreshold}% threshold) and won as an alliance!`
            : `Koalicja [${col.tag}] ${col.name} osiągnęła łączną dominację rynkową (${pctVal}% przy progu ${domThreshold}%) i zwyciężyła jako sojusz!`;
          if (state.settings.mode === 'mp_fast' || state.settings.mode === 'mp_long') {
            state.phase = 'GameOver';
          }
          return;
        }
      }
    }

    for (const p of activePlayers) {
      const dominance = getOverallDominanceScore(state, p.id);
      const ownedBuildings = state.plots.filter((pl) => pl.ownerId === p.id && pl.building && !pl.building.destroyedRuins).length;
      if (dominance >= domThreshold && ownedBuildings >= 5 && p.netWorth > 12_000_000) {
        const col = state.settings.victoryMode === 'coalition' ? getPlayerCoalition(state, p.id) : undefined;
        state.winningCoalitionId = col?.id ?? null;
        state.winnerId = p.id;
        state.victoryReason = col
          ? en
            ? `Coalition [${col.tag}] ${col.name} dominated the market behind ${p.companyName} (${dominance}% / target ${domThreshold}%)!`
            : `Koalicja [${col.tag}] ${col.name} zdominowała rynek dzięki potędze ${p.companyName} (${dominance}% / cel ${domThreshold}%)!`
          : en
            ? `${p.companyName} achieved monopolistic domination (${dominance}% at ${domThreshold}% threshold) and controls the market!`
            : `${p.companyName} osiągnęła monopolistyczną dominację (${dominance}% przy progu ${domThreshold}%) na mapie i kontroluje rynek!`;
        if (state.settings.mode === 'mp_fast' || state.settings.mode === 'mp_long') {
          state.phase = 'GameOver';
        }
        break;
      }
    }
  }
}

export function applyPlayerAction(state: GameState, action: PlayerAction): { ok: boolean; message?: string } {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const player = state.players.find((p) => p.id === action.playerId);
  if (!player) return { ok: false, message: en ? 'Unknown player.' : 'Nieznany gracz.' };

  if (isRanked1hMode(state.settings.mode)) {
    if (state.challengeCompleted) {
      return {
        ok: false,
        message: en
          ? 'Ranked 1h League session has finished.'
          : 'Sesja Ligi 1h została zakończona.',
      };
    }
    if (state.speed === 0 && action.type !== 'setSpeed') {
      return {
        ok: false,
        message: en
          ? 'Ranked 1h Pause: resume time (1×) to perform actions.'
          : 'Pauza w Lidze 1h: wznów czas (1×), aby wykonywać akcje.',
      };
    }
  }

  switch (action.type) {
    case 'buyPlot': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = buyPlotForPlayer(state, player, plot);
      return { ok: r.ok, message: r.error ?? (en ? 'Plot purchased.' : 'Kupiono działkę.') };
    }
    case 'sellPlot': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = sellPlotForPlayer(state, player, plot);
      return { ok: r.ok, message: r.error ?? (en ? 'Plot sold.' : 'Sprzedano działkę.') };
    }
    case 'buildPlayerRoad': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const roadClass = action.roadClass ?? 'local';
      const r = buildPlayerRoadOnPlot(state, player, plot, roadClass);
      if (r.ok) {
        computePlayerUtilityAndResourceBalance(state, player);
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      return {
        ok: r.ok,
        message:
          r.error ??
          (roadClass === 'bridge'
            ? en
              ? 'Built a Road Bridge linking the shores!'
              : 'Wybudowano Most Drogowy łączący brzegi!'
            : roadClass === 'highway'
              ? en
                ? 'Built a Toll Highway!'
                : 'Wybudowano Autostradę Płatną!'
              : en
                ? 'Built a Local Road!'
                : 'Wybudowano Drogę Zwykłą!'),
      };
    }
    case 'setRoadPolicy': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = setRoadPolicyForPlayer(
        player,
        plot,
        {
          tollRate: action.tollRate,
          roadBlocked: action.roadBlocked,
          toggleBlockedPlayerId: action.toggleBlockedPlayerId,
        },
        state
      );
      if (r.ok) {
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      return { ok: r.ok, message: r.message };
    }
    case 'surveyArea': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = surveyAreaForPlayer(state, player, plot);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `3×3 Georadar scanned ${r.scannedPlots} plots and detected ${r.foundCount} deposits!`
            : `Georadar 3×3 zbadał ${r.scannedPlots} działek i wykrył ${r.foundCount} złóż!`),
      };
    }
    case 'buyServiceVehicle': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Service station not found.' : 'Nie znaleziono budynku służby.' };
      const r = buyServiceVehicleForPlayer(b, player);
      if (r.ok) {
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      return {
        ok: r.ok,
        message: r.error ?? (en ? 'Added a new vehicle to the operational fleet!' : 'Dokupiono nowy pojazd do floty operacyjnej!'),
      };
    }
    case 'tradeStock': {
      return tradeCorporateStock(state, player, action.targetCompanyId, action.shareDeltaPercent);
    }
    case 'issueBond': {
      const r = issueCorporateBondForPlayer(state, player, action.amount);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Issued corporate bonds worth ${formatMoney(action.amount)}!`
            : `Wyemitowano obligacje korporacyjne na ${formatMoney(action.amount)}!`),
      };
    }
    case 'buyTreasuryBond': {
      const r = buyTreasuryBondForPlayer(state, player, action.amount);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Purchased ${formatMoney(action.amount)} Sovereign Treasury Bond (0.20%/tick for 30 ticks)!`
            : `Zakupiono Obligacje Skarbowe za ${formatMoney(action.amount)} (0,20%/cykl przez 30 tur)!`),
      };
    }
    case 'redeemTreasuryBond': {
      const r = redeemTreasuryBondForPlayer(player, action.bondId);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Redeemed Treasury Bond for ${formatMoney(r.payout ?? 0)}.`
            : `Wykupiono Obligację Skarbową za ${formatMoney(r.payout ?? 0)}.`),
      };
    }
    case 'greyMarketAction': {
      return executeGreyMarketActionForPlayer(state, player, action.actionId);
    }
    case 'proposePlotOffer': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = proposePlotOfferForPlayer(state, player, plot, action.offeredPrice, action.includeBuilding);
      if (r.offer?.status === 'accepted') syncVehiclesForWorld(state);
      return { ok: r.ok, message: r.message };
    }
    case 'respondPlotOffer': {
      const r = respondPlotOfferForPlayer(
        state,
        player,
        action.offerId,
        action.response,
        action.counterPrice
      );
      if (r.ok) syncVehiclesForWorld(state);
      return { ok: r.ok, message: r.message };
    }
    case 'surveyPlot': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = surveyPlotForPlayer(state, player, plot);
      return {
        ok: r.ok,
        message:
          r.error ??
          (r.foundCount > 0
            ? en
              ? `Discovered ${r.foundCount} new deposits!`
              : `Odkryto ${r.foundCount} nowych złóż!`
            : en
              ? 'No hidden mineral deposits under this plot.'
              : 'Brak ukrytych złóż pod tą działką.'),
      };
    }
    case 'buildOnPlot': {
      if (!isBuildingAllowedInScenario(action.buildingType, state.settings.scenarioId)) {
        return {
          ok: false,
          message: en
            ? 'Missile Silos and Anti-Missile Shields are restricted to the Missile Warfare scenario.'
            : 'Silosy Rakietowe i Tarcze Antyrakietowe są dostępne wyłącznie w scenariuszu Wojna Rakietowa.',
        };
      }
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = constructBuildingOnPlot(state, player, plot, action.buildingType);
      if (r.ok) {
        computePlayerUtilityAndResourceBalance(state, player);
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      return { ok: r.ok, message: r.error ?? (en ? 'Facility constructed!' : 'Obiekt wybudowany!') };
    }
    case 'demolishBuilding': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = demolishBuildingOnPlot(state, player, plot);
      if (r.ok) {
        computePlayerUtilityAndResourceBalance(state, player);
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      return { ok: r.ok, message: r.error ?? (en ? 'Facility demolished.' : 'Budynek wyburzony.') };
    }
    case 'rebuildRuins': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = rebuildBuildingFromRuins(state, player, plot);
      if (r.ok) {
        computePlayerUtilityAndResourceBalance(state, player);
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Facility rebuilt from ruins for ${formatMoney(r.cost ?? 0)}.`
            : `Obiekt odbudowany z ruin za ${formatMoney(r.cost ?? 0)}.`),
      };
    }
    case 'repairBuilding': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      const r = repairBuilding(b, player);
      return {
        ok: r.ok,
        message: r.error ?? (en ? 'Full overhaul completed (0% damage).' : 'Wykonano kapitalny remont (0% zniszczenia).'),
      };
    }
    case 'setAutoRepair': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      b.autoRepairEnabled = action.enabled;
      b.autoRepairThreshold = Math.max(5, Math.min(90, Math.round(action.threshold)));
      return { ok: true };
    }
    case 'applyAutoRepairTemplate': {
      const threshold = Math.max(5, Math.min(90, Math.round(action.threshold)));
      let count = 0;
      for (const plot of state.plots) {
        if (plot.ownerId === player.id && plot.building) {
          plot.building.autoRepairEnabled = action.enabled;
          plot.building.autoRepairThreshold = threshold;
          count++;
        }
      }
      if (action.setAsDefault) {
        player.defaultAutoRepair = { enabled: action.enabled, threshold };
      }
      return {
        ok: true,
        message: en
          ? `Auto-repair template (${action.enabled ? `ON @ ${threshold}%` : 'OFF'}) applied to ${count} facilities.`
          : `Szablon autonaprawy (${action.enabled ? `WŁ @ ${threshold}%` : 'WYŁ'}) zastosowany do ${count} obiektów.`,
      };
    }
    case 'toggleStockpile': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      b.stockpileOutput = !b.stockpileOutput;
      if (!b.stockpileOutput && b.storage) {
        for (const [rk, amt] of Object.entries(b.storage)) {
          const q = amt ?? 0;
          if (q > 0.001) {
            addPlotWarehouseStock(player, b.plotId, rk as ResourceType, q);
            delete b.storage[rk as ResourceType];
          }
        }
      }
      return {
        ok: true,
        message: b.stockpileOutput
          ? en
            ? 'Stockpile mode ON — 100% routed to company central storage (0% market sell).'
            : 'Magazynowanie WŁĄCZONE — 100% produkcji trafia do magazynu centralnego (0% na giełdę).'
          : en
            ? 'Spot market selling enabled.'
            : 'Tryb sprzedaży bieżącej włączony.',
      };
    }
    case 'setStockpileAllocation': {
      const hasWh = state.plots.some(
        (pl) => pl.ownerId === player.id && pl.building?.type === 'warehouse' && !pl.building.destroyedRuins
      );
      if (!player.stockpileAllocation) {
        player.stockpileAllocation = { globalPercent: hasWh && !player.isAI ? 30 : 0, byResource: {} };
      }
      if (action.globalPercent !== undefined) {
        player.stockpileAllocation.globalPercent = Math.max(0, Math.min(100, Math.round(action.globalPercent)));
      }
      if (action.resource) {
        if (action.resourcePercent === null || action.resourcePercent === undefined) {
          delete player.stockpileAllocation.byResource[action.resource];
        } else {
          player.stockpileAllocation.byResource[action.resource] = Math.max(
            0,
            Math.min(100, Math.round(action.resourcePercent))
          );
        }
      }
      return { ok: true };
    }
    case 'sellWarehouseStock': {
      if (!Number.isFinite(action.amount) || action.amount <= 0) {
        return { ok: false, message: en ? 'Invalid quantity.' : 'Nieprawidłowa ilość.' };
      }
      const lockTicks = player.actionCooldowns?.[`sell_lock_${action.resource}`] ?? 0;
      if (lockTicks > 0) {
        return {
          ok: false,
          message: en
            ? `Goods under customs quarantine after black-market acquisition (${lockTicks} ticks remaining).`
            : `Towar objęty kwarantanną celną po zakupie na czarnym rynku (pozostało ${lockTicks} tur).`,
        };
      }
      const stock = getPlayerUnifiedResourceStock(player, action.resource);
      const qty = Math.min(stock, action.amount);
      if (qty <= 0) return { ok: false, message: en ? 'No stock in warehouse.' : 'Brak towaru w magazynie.' };
      const revenue = Math.round(qty * getResourcePrice(state, action.resource));
      consumePlayerWarehouseStockAny(player, action.resource, qty);
      player.cash += revenue;
      return {
        ok: true,
        message: en
          ? `Sold ${qty.toFixed(1)} units for ${formatMoney(revenue)}.`
          : `Sprzedano ${qty.toFixed(1)} jedn. za ${formatMoney(revenue)}.`,
      };
    }
    case 'buyWarehouseStock': {
      if (isClosedEconomyMode(state.settings.mode)) {
        const isLeague = isRanked1hMode(state.settings.mode);
        return {
          ok: false,
          message: isLeague
            ? en
              ? '1h Hardcore League (self-sufficient): buying raw materials or intermediate goods on the global market is forbidden. Extract and refine everything yourself!'
              : 'Liga 1h Hardcore (własna produkcja): zakaz kupowania surowców i półproduktów na rynku globalnym. Wydobywaj i przetwarzaj wszystko we własnych zakładach!'
            : en
              ? 'Closed MP Economy: market imports are disabled. Produce your own goods or sign a B2B contract!'
              : 'Gospodarka zamknięta Multiplayer: nie można kupować towarów z zewnątrz. Produkuj własne lub zawrzyj kontrakt B2B z innym graczem!',
        };
      }
      const rdef = RESOURCE_DEFINITIONS[action.resource];
      if (!rdef || rdef.tradeable === false) {
        return {
          ok: false,
          message: en ? 'This utility cannot be bought on the exchange.' : 'Tego medium nie można kupić na giełdzie.',
        };
      }
      if (!Number.isFinite(action.amount) || action.amount <= 0) {
        return { ok: false, message: en ? 'Invalid quantity.' : 'Nieprawidłowa ilość.' };
      }
      const resCap = getPlayerResourceStockCap(state, player);
      const resUsed = getPlayerUnifiedResourceStock(player, action.resource);
      const resFree = Math.max(0, Number((resCap - resUsed).toFixed(2)));
      const unitLabel = localizeResourceUnit(rdef.unit, lang);
      const rName = localizeResourceName(action.resource, rdef.name, lang);
      if (resFree < action.amount - 0.001) {
        return {
          ok: false,
          message: en
            ? `Warehouse capacity limit for ${rName}: ${resUsed.toFixed(0)} / ${resCap} ${unitLabel} (free: ${resFree.toFixed(1)}). Build another Warehouse or buy a smaller batch.`
            : `Limit magazynu dla ${rdef.genitiveName}: ${resUsed.toFixed(0)} / ${resCap} ${unitLabel} (wolne: ${resFree.toFixed(1)}). Zbuduj kolejny Magazyn lub kup mniejszą partię.`,
        };
      }
      const unitPrice = getResourcePrice(state, action.resource);
      const totalCost = Math.round(action.amount * unitPrice);
      if (player.cash < totalCost) {
        return {
          ok: false,
          message: en
            ? `Insufficient cash for exchange purchase (${formatMoney(totalCost)}).`
            : `Brak środków na zakup na giełdzie (${formatMoney(totalCost)}).`,
        };
      }
      player.cash -= totalCost;
      addPlayerWarehouseStock(state, player, action.resource, action.amount);
      return {
        ok: true,
        message: en
          ? `Purchased ${action.amount} ${unitLabel} ${rName} into storage for ${formatMoney(totalCost)}.`
          : `Kupiono ${action.amount} ${rdef.unit} ${rdef.genitiveName} do magazynu za ${formatMoney(totalCost)}.`,
      };
    }
    case 'researchBuildingTech': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      const r = startBuildingTechResearch(b, player, action.nodeId, state);
      return { ok: r.ok, message: r.error ?? (en ? 'Module deployment started.' : 'Rozpoczęto wdrażanie modułu.') };
    }
    case 'hireWorkers': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      const r = hireWorkersForBuilding(b, player, action.count);
      return { ok: r.ok, message: r.error };
    }
    case 'fireWorkers': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      const r = fireWorkersFromBuilding(b, player, action.count);
      return { ok: r.ok, message: r.error };
    }
    case 'trainWorkers': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      const r = trainBuildingWorkers(b, player);
      return { ok: r.ok, message: r.error ?? (en ? 'Crew training complete!' : 'Załoga przeszkolona!') };
    }
    case 'trainWorkersMax': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      const r = trainBuildingWorkersToMax(b, player);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Crew trained to 100% (${formatMoney(r.totalCost ?? 0)})!`
            : `Załoga wyszkolona do 100% (${formatMoney(r.totalCost ?? 0)})!`),
      };
    }
    case 'trainAllCrewsMax': {
      const r = trainAllCrewsToMax(state, player);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Trained all ${r.trainedCount} facility crews to 100% (${formatMoney(r.totalCost ?? 0)})!`
            : `Wyszkolono załogi do 100% w ${r.trainedCount} obiektach (${formatMoney(r.totalCost ?? 0)})!`),
      };
    }
    case 'researchGlobalTech': {
      const rawDef = state.globalTechDefs.find((t) => t.id === action.nodeId);
      const gt = player.globalTech[action.nodeId];
      if (!rawDef || !gt || gt.status !== 'available') {
        return { ok: false, message: en ? 'Technology unavailable.' : 'Technologia niedostępna.' };
      }
      const def = localizeTechNode(rawDef, lang);
      const entMods = getPlayerEntrepreneurModifiers(state, player);
      const archPatentCostMult = getArchetypeDefinition(player.archetype).modifiers.labPatentCostMult;
      const doneTechs = Object.values(player.globalTech).filter((t) => t.status === 'done').length;
      const expScale = Math.pow(1.06, doneTechs);
      const rpCost = Math.round(rawDef.cost * expScale * archPatentCostMult);
      const moneyCost = Math.round(rawDef.moneyCost * (1 - entMods.researchDiscount) * archPatentCostMult);
      if (player.researchPoints < rpCost) {
        return {
          ok: false,
          message: en
            ? `Requires ${rpCost} research pts (have ${Math.floor(player.researchPoints)}).`
            : `Wymaga ${rpCost} pkt badań (masz ${Math.floor(player.researchPoints)}).`,
        };
      }
      if (player.cash < moneyCost) {
        return {
          ok: false,
          message: en ? `Requires ${formatMoney(moneyCost)}.` : `Wymaga ${formatMoney(moneyCost)}.`,
        };
      }
      player.researchPoints -= rpCost;
      player.cash -= moneyCost;
      gt.status = 'researching';
      gt.progress = 0;
      return { ok: true, message: en ? `Research started: ${def.name}` : `Rozpoczęto badania: ${def.name}` };
    }
    case 'unlockSkill': {
      const rawDef = state.entrepreneurSkillDefs.find((s) => s.id === action.nodeId);
      const cur = player.entrepreneurSkills[action.nodeId];
      if (!rawDef || cur !== 'available') {
        return { ok: false, message: en ? 'Skill unavailable.' : 'Umiejętność niedostępna.' };
      }
      const def = localizeSkillNode(rawDef, lang);
      if (rawDef.requiredCorpLevel && player.corporationLevel < rawDef.requiredCorpLevel) {
        return {
          ok: false,
          message: en
            ? `Requires Corporation Level ${rawDef.requiredCorpLevel} (current Lvl ${player.corporationLevel}).`
            : `Wymaga ${rawDef.requiredCorpLevel}. Poziomu Korporacji (masz Poz. ${player.corporationLevel}).`,
        };
      }
      if (rawDef.requiredInfluenceScore) {
        const totalInf =
          player.influence.financial + player.influence.military + player.influence.social;
        if (totalInf < rawDef.requiredInfluenceScore) {
          return {
            ok: false,
            message: en
              ? `Requires at least ${rawDef.requiredInfluenceScore} total influence pts (current ${Math.round(totalInf)}).`
              : `Wymaga min. ${rawDef.requiredInfluenceScore} pkt łącznych wpływów (masz ${Math.round(totalInf)}).`,
          };
        }
      }
      if (rawDef.requiredGlobalTechCount) {
        const doneTech = Object.values(player.globalTech).filter((t) => t.status === 'done').length;
        if (doneTech < rawDef.requiredGlobalTechCount) {
          return {
            ok: false,
            message: en
              ? `Requires at least ${rawDef.requiredGlobalTechCount} researched R&D technologies (current ${doneTech}).`
              : `Wymaga zbadania min. ${rawDef.requiredGlobalTechCount} technologii R&D (masz ${doneTech}).`,
          };
        }
      }
      if (player.skillPoints < rawDef.skillPointCost) {
        return {
          ok: false,
          message: en
            ? `Not enough CEO Skill Pts (${rawDef.skillPointCost} required).`
            : `Brak punktów rozwoju (${rawDef.skillPointCost} wymagane).`,
        };
      }
      if (player.cash < rawDef.cashCost) {
        return {
          ok: false,
          message: en ? `Insufficient funds (${formatMoney(rawDef.cashCost)}).` : `Brak środków (${formatMoney(rawDef.cashCost)}).`,
        };
      }
      player.skillPoints -= rawDef.skillPointCost;
      player.cash -= rawDef.cashCost;
      player.entrepreneurSkills[action.nodeId] = 'done';
      if (rawDef.modifiers.socialInfluenceStart) player.influence.social += rawDef.modifiers.socialInfluenceStart;
      if (rawDef.modifiers.militaryInfluenceBonus) player.militaryPower += rawDef.modifiers.militaryInfluenceBonus;

      for (const other of state.entrepreneurSkillDefs) {
        if (
          player.entrepreneurSkills[other.id] === 'locked' &&
          other.prerequisites.every((pid) => player.entrepreneurSkills[pid] === 'done')
        ) {
          player.entrepreneurSkills[other.id] = 'available';
        }
      }
      return { ok: true, message: en ? `Skill unlocked: ${def.name}` : `Odblokowano umiejętność: ${def.name}` };
    }
    case 'takeLoan': {
      const r = takeBankLoan(state, player, action.amount, action.months);
      return { ok: r.ok, message: r.error ?? (en ? 'Loan activated.' : 'Kredyt uruchomiony.') };
    }
    case 'repayLoan': {
      const r = repayBankLoan(player, action.loanId);
      return { ok: r.ok, message: r.error ?? (en ? 'Loan repaid.' : 'Kredyt spłacony.') };
    }
    case 'proposeContract': {
      const r = proposeB2BContract(
        state,
        player,
        action.partnerId,
        action.resource,
        action.quantityPerTick,
        action.pricePerUnit,
        action.durationTicks,
        action.isSelling,
        {
          kind: action.kind,
          barterResource: action.barterResource,
          barterQtyPerTick: action.barterQtyPerTick,
          openListing: action.openListing,
        }
      );
      const statusMsg =
        r.contract?.status === 'pending'
          ? en
            ? 'B2B offer sent — awaiting counterparty approval.'
            : 'Wysłano ofertę B2B — oczekuje na akceptację drugiej strony.'
          : r.contract?.status === 'cancelled'
            ? en
              ? 'Partner declined the proposed B2B deal.'
              : 'Partner odrzucił złożoną propozycję B2B.'
            : r.contract?.status === 'open_listing'
              ? en
                ? 'Offer posted to the B2B Exchange Board.'
                : 'Wystawiono ofertę na Tablicę B2B.'
              : en
                ? 'B2B contract active!'
                : 'Kontrakt B2B zawarty!';
      return { ok: r.ok, message: r.error ?? statusMsg };
    }
    case 'acceptContract': {
      const r = acceptB2BContract(state, player, action.contractId);
      return { ok: r.ok, message: r.error ?? (en ? 'B2B contract signed!' : 'Kontrakt B2B podpisany!') };
    }
    case 'rejectContract': {
      const r = rejectB2BContract(state, player, action.contractId);
      return { ok: r.ok, message: r.error ?? (en ? 'B2B offer rejected.' : 'Odrzucono ofertę kontraktu B2B.') };
    }
    case 'cancelContract': {
      const r = cancelB2BContract(state, player, action.contractId);
      return {
        ok: r.ok,
        message:
          r.error ??
          (r.wasStanding
            ? en
              ? 'Standing B2B order terminated (0 penalty).'
              : 'Stałe zlecenie B2B wypowiedziane (0 kary).'
            : en
              ? 'Contract cancelled.'
              : 'Kontrakt anulowany.'),
      };
    }
    case 'transferCashB2B': {
      const r = executeCashTransferB2B(
        state,
        player,
        action.recipientId,
        action.amount,
        action.note
      );
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Transferred ${formatMoney(r.record?.amount ?? 0)} to ${r.record?.toCompanyName}.`
            : `Przelano ${formatMoney(r.record?.amount ?? 0)} do ${r.record?.toCompanyName}.`),
      };
    }
    case 'executeInfluence': {
      const r = executeInfluenceAction(
        state,
        player,
        action.actionId,
        action.targetPlayerId,
        action.targetPlotId,
        action.targetBuildingId
      );
      return { ok: r.ok, message: r.message };
    }
    case 'launchTacticalMissile': {
      const r = executeTacticalMissileStrike(state, player, action.targetPlotId);
      return { ok: r.ok, message: r.message };
    }
    case 'launchSiloMissile': {
      if (state.settings.scenarioId !== 'missile_warfare') {
        return {
          ok: false,
          message: en
            ? 'Missile Silo strikes are exclusive to the Missile Warfare scenario.'
            : 'Salwy z Silosu Rakietowego są dostępne wyłącznie w scenariuszu Wojna Rakietowa.',
        };
      }
      const r = executeSiloMissileStrike(
        state,
        player,
        action.missileKind,
        action.targetPlotId,
        action.sourcePlotId
      );
      return { ok: r.ok, message: r.message };
    }
    case 'startNuclearProject': {
      const r = startSecretNuclearProject(state, player);
      return { ok: r.ok, message: r.message };
    }
    case 'launchNuclearStrike': {
      const r = executeNuclearStrike(state, player, action.targetPlotId);
      return { ok: r.ok, message: r.message };
    }
    case 'createCoalition': {
      const r = createCoalitionForPlayer(state, player, action.name, action.tag, action.color);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Founded coalition [${action.tag.toUpperCase()}]!`
            : `Założono koalicję [${action.tag.toUpperCase()}]!`),
      };
    }
    case 'inviteCoalition': {
      const r = inviteToCoalitionForPlayer(state, player, action.targetPlayerId);
      if (r.ok) refreshBuildingsRoadStatus(state);
      return {
        ok: r.ok,
        message: r.error ?? (en ? 'Coalition invite sent.' : 'Wysłano zaproszenie do koalicji.'),
      };
    }
    case 'respondCoalitionInvite': {
      const r = respondToCoalitionInvite(state, player, action.coalitionId, action.accept);
      if (r.ok) refreshBuildingsRoadStatus(state);
      return {
        ok: r.ok,
        message:
          r.error ??
          (action.accept
            ? en
              ? 'Joined coalition!'
              : 'Dołączono do koalicji!'
            : en
              ? 'Invitation declined.'
              : 'Odrzucono zaproszenie.'),
      };
    }
    case 'leaveCoalition': {
      const r = leaveCoalitionForPlayer(state, player);
      if (r.ok) refreshBuildingsRoadStatus(state);
      return { ok: r.ok, message: r.error ?? (en ? 'Left coalition.' : 'Opuszczono koalicję.') };
    }
    case 'toggleCoalitionGeology': {
      const r = toggleCoalitionGeology(state, player);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en ? 'Updated shared geology maps.' : 'Zaktualizowano współdzielenie map geologicznych.'),
      };
    }
    case 'proposeNAP': {
      const r = proposeNAPForPlayer(state, player, action.targetPlayerId);
      return {
        ok: r.ok,
        message: r.error ?? (en ? 'Non-Aggression Pact proposed.' : 'Wysłano propozycję Paktu o Nieagresji.'),
      };
    }
    case 'acceptNAP': {
      const r = acceptNAPForPlayer(state, player, action.napId);
      return {
        ok: r.ok,
        message: r.error ?? (en ? 'Non-Aggression Pact is now active!' : 'Pakt o Nieagresji wszedł w życie!'),
      };
    }
    case 'imposeEmbargo': {
      const r = imposeEmbargoForPlayer(state, player, action.targetPlayerId);
      if (r.ok) refreshBuildingsRoadStatus(state);
      return {
        ok: r.ok,
        message: r.error ?? (en ? 'Trade embargo & roadblocks imposed.' : 'Nałożono embargo handlowe i blokadę dróg.'),
      };
    }
    case 'submitTenderDelivery': {
      const r = submitTenderDelivery(state, player, action.tenderId);
      return {
        ok: r.ok,
        message:
          r.error ??
          (r.completed
            ? en
              ? 'Tender 100% fulfilled — reward granted!'
              : 'Przetarg zrealizowany w 100% — nagroda przyznana!'
            : en
              ? 'Delivered resource batch toward tender.'
              : 'Dostarczono partię surowców na przetarg.'),
      };
    }
    case 'sendChatMessage': {
      const moderatedText = action.text ? censorProfanity(action.text).slice(0, 240) : '';
      if (!moderatedText && !action.pingPlot) {
        return { ok: false, message: en ? 'Empty message.' : 'Pusta wiadomość.' };
      }
      state.chatMessages = state.chatMessages ?? [];
      state.chatMessages.push({
        id: `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        senderId: player.id,
        senderName: player.name,
        companyName: player.companyName,
        color: player.color,
        text:
          moderatedText ||
          (en
            ? `📍 Plot ping (${action.pingPlot?.gridX}, ${action.pingPlot?.gridY})`
            : `📍 Ping działki (${action.pingPlot?.gridX}, ${action.pingPlot?.gridY})`),
        tick: state.time.tick,
        timestamp: Date.now(),
        pingPlot: action.pingPlot,
      });
      if (state.chatMessages.length > 60) {
        state.chatMessages = state.chatMessages.slice(-60);
      }
      return { ok: true };
    }
    case 'setSpeed': {
      if (isRanked1hMode(state.settings.mode)) {
        if (action.speed !== 0 && action.speed !== 1) {
          return {
            ok: false,
            message: en
              ? 'Speed is locked to 1× in Ranked 1h League.'
              : 'W Lidze 1h prędkość jest zablokowana na 1×.',
          };
        }
        if (state.challengeCompleted && action.speed !== 0) {
          return {
            ok: false,
            message: en
              ? 'Ranked 1h League session has finished.'
              : 'Sesja Ligi 1h została zakończona.',
          };
        }
        state.speed = action.speed;
        state.lastSyncTimestamp = Date.now();
        return { ok: true };
      }
      const isMpMode = state.settings.mode === 'mp_fast' || state.settings.mode === 'mp_long';
      const hostPlayerId = state.players[0]?.id;
      if (isMpMode && hostPlayerId && player.id !== hostPlayerId) {
        return {
          ok: false,
          message: en
            ? 'Only the Host can change game speed directly — send a speed request or start a vote.'
            : 'Tylko Host może bezpośrednio zmieniać tempo gry — wyślij prośbę lub rozpocznij głosowanie.',
        };
      }
      if (![0, 0.5, 1, 2, 4, 5, 10].includes(action.speed)) {
        return { ok: false, message: en ? 'Invalid simulation speed.' : 'Nieprawidłowe tempo symulacji.' };
      }
      state.speed = action.speed;
      state.speedRequest = null;
      state.speedVote = null;
      state.lastSyncTimestamp = Date.now();
      return { ok: true };
    }
    case 'requestSpeedChange': {
      state.speedRequest = {
        playerId: player.id,
        playerName: player.name,
        requestedSpeed: action.speed,
        timestamp: Date.now(),
      };
      return {
        ok: true,
        message: en
          ? `Speed request (${action.speed === 0 ? 'Pause' : `${action.speed}×`}) sent to Host.`
          : `Wysłano prośbę o zmianę tempa (${action.speed === 0 ? 'Pauza' : `${action.speed}×`}) do Hosta.`,
      };
    }
    case 'dismissSpeedRequest': {
      const pendingReq = state.speedRequest;
      state.speedRequest = null;
      const eligibleIds = getEligibleSpeedVoterIds(state);
      const nowMs = Date.now();
      if (pendingReq && eligibleIds.length > 2 && !state.speedVote) {
        const lastVoteAt = state.lastSpeedVoteAtMs ?? 0;
        const cooldownLeft = Math.ceil((SPEED_VOTE_COOLDOWN_MS - (nowMs - lastVoteAt)) / 1000);
        if (lastVoteAt > 0 && cooldownLeft > 0) {
          return {
            ok: true,
            message: en
              ? `Request dismissed. Speed vote on cooldown (${cooldownLeft}s remaining).`
              : `Odrzucono prośbę. Głosowanie tempa w trakcie odnowienia (pozostało ${cooldownLeft} s).`,
          };
        }
        const initialVotes: Record<string, 'for' | 'against'> = {};
        if (eligibleIds.includes(pendingReq.playerId)) {
          initialVotes[pendingReq.playerId] = 'for';
        }
        if (eligibleIds.includes(player.id) && player.id !== pendingReq.playerId) {
          initialVotes[player.id] = 'against';
        }
        state.speedVote = {
          id: `svote_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
          proposerId: pendingReq.playerId,
          proposerName: pendingReq.playerName,
          requestedSpeed: pendingReq.requestedSpeed,
          votes: initialVotes,
          eligibleVoterIds: eligibleIds,
          startedAtMs: nowMs,
          expiresAtMs: nowMs + SPEED_VOTE_DURATION_MS,
          secondsRemaining: Math.ceil(SPEED_VOTE_DURATION_MS / 1000),
        };
        const speedLabel =
          pendingReq.requestedSpeed === 0 ? (en ? 'Pause' : 'Pauza') : `${pendingReq.requestedSpeed}×`;
        pushNotification(
          state,
          en ? '🗳️ Speed vote called' : '🗳️ Rozpoczęto głosowanie tempa',
          en
            ? `Vote (${Math.ceil(SPEED_VOTE_DURATION_MS / 1000)}s): set simulation speed to ${speedLabel}.`
            : `Głosowanie (${Math.ceil(SPEED_VOTE_DURATION_MS / 1000)} s): ustawić tempo symulacji na ${speedLabel}?`,
          'info'
        );
        resolveSpeedVoteIfReadyOrExpired(state, nowMs);
        return {
          ok: true,
          message: en
            ? `Rejected by Host — 15s majority vote started for ${speedLabel}.`
            : `Odrzucono przez Hosta — otwarto 15-sekundowe głosowanie większościowe (${speedLabel}).`,
        };
      }
      return { ok: true };
    }
    case 'startSpeedVote': {
      const eligibleIds = getEligibleSpeedVoterIds(state);
      if (eligibleIds.length <= 2) {
        return {
          ok: false,
          message: en
            ? 'Majority speed voting is only active with more than 2 human players.'
            : 'Głosowanie większościowe nad tempem wymaga więcej niż 2 żywych graczy.',
        };
      }
      if (state.speedVote) {
        return {
          ok: false,
          message: en ? 'A speed vote is already in progress.' : 'Głosowanie nad tempem już trwa.',
        };
      }
      const nowMs = Date.now();
      const lastVoteAt = state.lastSpeedVoteAtMs ?? 0;
      const cooldownLeft = Math.ceil((SPEED_VOTE_COOLDOWN_MS - (nowMs - lastVoteAt)) / 1000);
      if (lastVoteAt > 0 && cooldownLeft > 0) {
        return {
          ok: false,
          message: en
            ? `Speed voting is on cooldown (${cooldownLeft}s left).`
            : `Głosowanie nad tempem wymaga odczekania (${cooldownLeft} s).`,
        };
      }
      state.speedRequest = null;
      state.speedVote = {
        id: `svote_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
        proposerId: player.id,
        proposerName: player.name,
        requestedSpeed: action.speed,
        votes: { [player.id]: 'for' },
        eligibleVoterIds: eligibleIds,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + SPEED_VOTE_DURATION_MS,
        secondsRemaining: Math.ceil(SPEED_VOTE_DURATION_MS / 1000),
      };
      const speedLabel = action.speed === 0 ? (en ? 'Pause' : 'Pauza') : `${action.speed}×`;
      pushNotification(
        state,
        en ? '🗳️ Speed vote called' : '🗳️ Rozpoczęto głosowanie tempa',
        en
          ? `${player.name} proposes game speed ${speedLabel}. Cast your vote!`
          : `${player.name} proponuje tempo gry ${speedLabel}. Oddaj głos!`,
        'info'
      );
      resolveSpeedVoteIfReadyOrExpired(state, nowMs);
      return {
        ok: true,
        message: en ? `Speed vote started (${speedLabel}).` : `Rozpoczęto głosowanie tempa (${speedLabel}).`,
      };
    }
    case 'castSpeedVote': {
      const vote = state.speedVote;
      if (!vote || vote.id !== action.voteId) {
        return {
          ok: false,
          message: en ? 'This speed vote has already ended.' : 'To głosowanie już się zakończyło.',
        };
      }
      if (!vote.eligibleVoterIds.includes(player.id)) {
        return {
          ok: false,
          message: en ? 'You are not eligible to vote here.' : 'Nie możesz głosować w tym głosowaniu.',
        };
      }
      vote.votes[player.id] = action.vote;
      resolveSpeedVoteIfReadyOrExpired(state, Date.now());
      return {
        ok: true,
        message:
          action.vote === 'for'
            ? en
              ? 'Voted FOR speed change.'
              : 'Zagłosowano ZA zmianą tempa.'
            : en
              ? 'Voted AGAINST speed change.'
              : 'Zagłosowano PRZECIW zmianie tempa.',
      };
    }
    case 'batchBuyPlots': {
      const r = batchBuyPlotsForPlayer(state, player, action.plotIds);
      if (r.ok) {
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        recalculateSynergiesAndPassengerDemand(state);
      }
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Purchased ${r.boughtCount} plots in bulk for ${formatMoney(r.totalSpent)}.`
            : `Kupiono hurtem ${r.boughtCount} działek za ${formatMoney(r.totalSpent)}.`),
      };
    }
    case 'batchSurveyPlots': {
      const r = batchSurveyPlotsForPlayer(state, player, action.plotIds);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Surveyed ${r.scannedCount} plots (${r.foundCount} deposits found) for ${formatMoney(r.totalCost)}.`
            : `Zbadano ${r.scannedCount} działek (wykryto ${r.foundCount} złóż) za ${formatMoney(r.totalCost)}.`),
      };
    }
    case 'batchBuildRoad': {
      const r = batchBuildRoadForPlayer(state, player, action.plotIds, action.roadClass);
      if (r.ok) {
        computePlayerUtilityAndResourceBalance(state, player);
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Built ${r.builtCount} ${
                action.roadClass === 'bridge'
                  ? 'Bridge / Road'
                  : action.roadClass === 'highway'
                    ? 'Highway'
                    : 'Road'
              } segments (${formatMoney(r.totalCost)}).`
            : `Wybudowano ${r.builtCount} odc. ${
                action.roadClass === 'bridge'
                  ? 'Mostu / Drogi'
                  : action.roadClass === 'highway'
                    ? 'Autostrady'
                    : 'Drogi'
              } (${formatMoney(r.totalCost)}).`),
      };
    }
    case 'applyHighwayPolicyToAll': {
      const r = applyHighwayPolicyToAllForPlayer(state, player, action.tollRate, action.roadBlocked);
      if (r.ok) {
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      return { ok: r.ok, message: r.message };
    }
    case 'cloneBuilding': {
      const targetPlot = state.plots.find((p) => p.id === action.plotId);
      const sourceBuilding = state.plots.find((p) => p.building?.id === action.sourceBuildingId)?.building;
      if (!targetPlot || !sourceBuilding || sourceBuilding.ownerId !== player.id) {
        return {
          ok: false,
          message: en ? 'Target plot or source blueprint facility not found.' : 'Nie znaleziono docelowej działki lub wzorca budynku.',
        };
      }
      if (!isBuildingAllowedInScenario(sourceBuilding.type, state.settings.scenarioId)) {
        return {
          ok: false,
          message: en
            ? 'Missile structures can only be constructed in Missile Warfare.'
            : 'Obiekty rakietowe można budować wyłącznie w scenariuszu Wojna Rakietowa.',
        };
      }
      const r = cloneBuildingOnPlot(state, player, targetPlot, sourceBuilding, action.includeUpgrades);
      if (r.ok) {
        computeEmergencyResponseEtaGrid(state, state.currentPlayerId);
        syncVehiclesForWorld(state);
      }
      const srcName = en
        ? BUILDINGS_EN[sourceBuilding.type]?.name ?? sourceBuilding.name
        : sourceBuilding.name;
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Cloned "${srcName}" (${action.includeUpgrades ? '1:1 with upgrades' : 'base build'}) for ${formatMoney(r.blueprint?.totalCost ?? 0)}.`
            : `Sklonowano "${srcName}" (${action.includeUpgrades ? '1:1 z ulepszeniami' : 'wersja bazowa'}) za ${formatMoney(r.blueprint?.totalCost ?? 0)}.`),
      };
    }
    case 'toggleInsurance': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      const r = toggleBuildingInsurance(b);
      return { ok: r.ok, message: r.message };
    }
    case 'toggleEmergencyFuelImport': {
      const b = findPlayerBuilding(state, player.id, action.buildingId);
      if (!b) return { ok: false, message: en ? 'Facility not found.' : 'Nie znaleziono budynku.' };
      const r = toggleEmergencyFuelImport(b);
      return { ok: r.ok, message: r.message };
    }
    case 'placeAuctionBid': {
      return placeLiveAuctionBid(state, player, action.auctionId, action.bidAmount);
    }
    case 'lobbyElection': {
      return lobbyGovernmentElection(state, player, action.govKind, action.useInfluence);
    }
    case 'revealFogPlot': {
      const plot = state.plots.find((p) => p.id === action.plotId);
      if (!plot) return { ok: false, message: en ? 'Plot not found.' : 'Nie znaleziono działki.' };
      const r = revealFogPlotForPlayer(state, player, plot);
      return {
        ok: r.ok,
        message:
          r.error ??
          (en
            ? `Intelligence report revealed sector (${plot.gridX}, ${plot.gridY}) and surrounding tiles.`
            : `Raport wywiadu ujawnił sektor (${plot.gridX}, ${plot.gridY}) i sąsiednie pola.`),
      };
    }
  }
}

const SPEED_VOTE_DURATION_MS = 15_000;
const SPEED_VOTE_COOLDOWN_MS = 30_000;

export function getEligibleSpeedVoterIds(state: GameState): string[] {
  return state.players
    .filter(
      (p) =>
        !p.isAI &&
        !p.isEliminated &&
        p.connectionStatus !== 'ai_takeover' &&
        p.connectionStatus !== 'disconnected'
    )
    .map((p) => p.id);
}

export function resolveSpeedVoteIfReadyOrExpired(state: GameState, nowMs = Date.now()): boolean {
  const vote = state.speedVote;
  if (!vote) return false;
  const currentEligible = new Set(getEligibleSpeedVoterIds(state));
  const eligibleIds = vote.eligibleVoterIds.filter((id) => currentEligible.has(id));
  if (eligibleIds.length <= 2) {
    state.speedVote = null;
    return true;
  }
  vote.eligibleVoterIds = eligibleIds;
  let forCount = 0;
  let againstCount = 0;
  for (const id of eligibleIds) {
    if (vote.votes[id] === 'for') forCount++;
    else if (vote.votes[id] === 'against') againstCount++;
  }
  const needed = Math.floor(eligibleIds.length / 2) + 1;
  const maxPossibleFor = eligibleIds.length - againstCount;
  const nextSeconds = Math.max(0, Math.ceil((vote.expiresAtMs - nowMs) / 1000));
  const secondsChanged = vote.secondsRemaining !== nextSeconds;
  vote.secondsRemaining = nextSeconds;

  const en = getCurrentLanguage() === 'en';
  const speedLabel = vote.requestedSpeed === 0 ? (en ? 'Pause' : 'Pauza') : `${vote.requestedSpeed}×`;

  if (forCount >= needed) {
    state.speed = vote.requestedSpeed;
    state.speedVote = null;
    state.speedRequest = null;
    state.lastSpeedVoteAtMs = nowMs;
    state.lastSyncTimestamp = nowMs;
    pushNotification(
      state,
      en ? '🗳️ Speed vote passed' : '🗳️ Głosowanie tempa przyjęte',
      en
        ? `Majority (${forCount}/${eligibleIds.length}) approved speed ${speedLabel}.`
        : `Większość (${forCount}/${eligibleIds.length}) zatwierdziła tempo ${speedLabel}.`,
      'success'
    );
    return true;
  }

  if (maxPossibleFor < needed || nowMs >= vote.expiresAtMs) {
    state.speedVote = null;
    state.lastSpeedVoteAtMs = nowMs;
    state.lastSyncTimestamp = nowMs;
    pushNotification(
      state,
      en ? '🗳️ Speed vote rejected' : '🗳️ Głosowanie tempa odrzucone',
      en
        ? `Proposal for ${speedLabel} failed to reach >50% majority (${forCount}/${eligibleIds.length}).`
        : `Propozycja tempa ${speedLabel} nie uzyskała większości >50% (${forCount}/${eligibleIds.length}).`,
      'info'
    );
    return true;
  }

  return secondsChanged;
}

function findPlayerBuilding(state: GameState, playerId: string, buildingId: string) {
  return state.plots.find((p) => p.ownerId === playerId && p.building?.id === buildingId)?.building ?? null;
}

export function pushNotification(
  state: GameState,
  title: string,
  message: string,
  severity: 'info' | 'success' | 'warning' | 'danger'
): void {
  state.notifications = [
    {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      message,
      severity,
      tick: state.time.tick,
    },
    ...state.notifications,
  ].slice(0, 6);
}

// ─── Wieloslotowy System Zapisu i Autozapisu ──────────────────────────────────

const SAVE_SLOT_PREFIX = 'market_dominion_slot_';
const SAVE_META_KEY = 'market_dominion_saves_meta_v2';
const MP_LAST_SESSION_KEY = 'market_dominion_last_mp_session_v1';

const SLOT_LABELS: Record<SaveSlotId, string> = {
  autosave: 'Autozapis',
  slot1: 'Slot 1',
  slot2: 'Slot 2',
  slot3: 'Slot 3',
  ranked_ironman: 'Liga 1h (Ironman)',
  mp_host_autosave: 'MP Host Autozapis',
};

export function clearSaveSlot(slotId: SaveSlotId): void {
  try {
    localStorage.removeItem(`${SAVE_SLOT_PREFIX}${slotId}`);
    const pruned = listSaveSlots(true).filter((m) => m.slotId !== slotId);
    localStorage.setItem(SAVE_META_KEY, JSON.stringify(pruned));
  } catch {
    // ignore storage errors
  }
}

export function prepareStateForSave(state: GameState): Record<string, unknown> {
  const slimPlots = state.plots.map((p) => {
    if (!p.building) return p;
    const bCopy = { ...p.building };
    stripTechTreeFromBuilding(bCopy);
    return { ...p, building: bCopy };
  });
  const liveContracts = state.contracts.filter(
    (c) => c.status === 'active' || c.status === 'pending' || c.status === 'open_listing'
  );
  const archivedContracts = state.contracts
    .filter((c) => c.status !== 'active' && c.status !== 'pending' && c.status !== 'open_listing')
    .slice(-15);
  return {
    ...state,
    saveSchemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
    plots: slimPlots,
    globalTechDefs: [],
    entrepreneurSkillDefs: [],
    news: state.news.slice(0, 30),
    contracts: [...liveContracts, ...archivedContracts],
    vehicles: [],
    transportLines: [],
    matchStatsHistory: (state.matchStatsHistory ?? []).slice(-60),
    resourcePrices: state.resourcePrices.map((rp) => ({
      ...rp,
      history: rp.history.slice(-24),
      candles: rp.candles.slice(-20),
    })),
    players: state.players.map((pl) => ({
      ...pl,
      financialHistory: pl.financialHistory.slice(-30),
    })),
  };
}

export function saveGameToSlot(slotId: SaveSlotId, state: GameState): boolean {
  const me = state.players.find((p) => p.id === state.currentPlayerId) ?? state.players[0];
  const serialized = JSON.stringify(prepareStateForSave(state));

  const writeMeta = () => {
    const meta: SaveSlotMeta = {
      slotId,
      label: SLOT_LABELS[slotId],
      companyName: me.companyName,
      mode: state.settings.mode,
      gameDateLabel: formatGameDate(state.time),
      gameTime: { ...state.time },
      challengeTimeRemaining: state.challengeTimeRemaining,
      netWorth: me.netWorth,
      savedAt: Date.now(),
      isRankedIronman: slotId === 'ranked_ironman' || isRanked1hMode(state.settings.mode),
      rankedWeekKey: state.rankedWeekKey ?? state.settings.rankedWeekKey,
      saveSchemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
    };
    const allMeta = listSaveSlots(true).filter((m) => m.slotId !== slotId);
    allMeta.push(meta);
    localStorage.setItem(SAVE_META_KEY, JSON.stringify(allMeta));
  };

  try {
    localStorage.setItem(`${SAVE_SLOT_PREFIX}${slotId}`, serialized);
    writeMeta();
    return true;
  } catch (err) {
    // Obsługa QuotaExceededError: zwolnij stary autozapis lub najstarszy slot inny niż docelowy i spróbuj ponownie raz
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
    if (!isQuota) return false;
    try {
      const existingSlots = listSaveSlots(true)
        .filter((m) => m.slotId !== slotId && m.slotId !== 'ranked_ironman')
        .sort((a, b) => {
          if (a.slotId === 'autosave' && b.slotId !== 'autosave') return -1;
          if (b.slotId === 'autosave' && a.slotId !== 'autosave') return 1;
          return a.savedAt - b.savedAt;
        });
      for (const victim of existingSlots) {
        localStorage.removeItem(`${SAVE_SLOT_PREFIX}${victim.slotId}`);
        const prunedMeta = listSaveSlots(true).filter((m) => m.slotId !== victim.slotId);
        localStorage.setItem(SAVE_META_KEY, JSON.stringify(prunedMeta));
        try {
          localStorage.setItem(`${SAVE_SLOT_PREFIX}${slotId}`, serialized);
          writeMeta();
          return true;
        } catch {
          // Spróbuj zwolnić kolejny stary slot
        }
      }
    } catch {
      return false;
    }
    return false;
  }
}

export function loadGameFromSlot(slotId: SaveSlotId): GameState | null {
  try {
    const raw = localStorage.getItem(`${SAVE_SLOT_PREFIX}${slotId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (!parsed || !Array.isArray(parsed.plots) || !Array.isArray(parsed.players)) return null;
    migrateGameStateInPlace(parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function migrateGameStateInPlace(state: GameState): void {
  const prevSchema = state.saveSchemaVersion ?? 1;
  state.saveSchemaVersion = CURRENT_SAVE_SCHEMA_VERSION;
  state.rankedWeekKey = state.rankedWeekKey ?? state.settings?.rankedWeekKey;
  if (prevSchema < 2) {
    // Migracja v1 -> v2 (v1.5 Open Beta): domyślna stawka CIT, bezpieczne pole runId
    state.baseTaxRate = state.baseTaxRate ?? GAME_CONFIG.baseTaxRateCIT;
  }
  state.elapsedSeconds = state.elapsedSeconds ?? 0;
  state.lastSyncTimestamp = state.lastSyncTimestamp ?? Date.now();
  state.speedRequest = state.speedRequest ?? null;
  state.plotOffers = state.plotOffers ?? [];
  state.transportLines = state.transportLines ?? [];
  state.dispatches = state.dispatches ?? [];
  state.stocks = state.stocks ?? [];
  state.coalitions = state.coalitions ?? [];
  state.naps = state.naps ?? [];
  state.embargoes = state.embargoes ?? [];
  state.patents = state.patents ?? [];
  state.tenders = state.tenders ?? [];
  state.marketCycles = state.marketCycles && state.marketCycles.length > 0 ? state.marketCycles : createInitialMarketCycles();
  state.blastEffects = state.blastEffects ?? [];
  state.chatMessages = state.chatMessages ?? [];
  state.networkRevision = state.networkRevision ?? 1;
  state.baseTaxRate = state.baseTaxRate ?? GAME_CONFIG.baseTaxRateCIT;
  state.settings.disastersEnabled = state.settings.disastersEnabled ?? false;
  state.settings.victoryMode = state.settings.victoryMode ?? 'solo';
  state.settings.dominationThreshold = state.settings.dominationThreshold ?? 75;
  state.settings.netWorthTarget = state.settings.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET;
  state.monopolyThreshold = state.settings.dominationThreshold;
  state.settings.difficultyPreset = state.settings.difficultyPreset ?? 'standard';
  state.settings.scenarioId = state.settings.scenarioId ?? 'sandbox';
  state.settings.mutators = {
    ...DEFAULT_MUTATORS,
    ...(state.settings.mutators ?? {}),
  };
  state.government = state.government ?? {
    currentGov: 'free_market',
    nextElectionTick: state.time.tick + 72,
    lastElectionTick: state.time.tick,
    lobbyVotes: { free_market: 2, ecological: 1, interventionist: 2 },
  };
  state.liveAuction = state.liveAuction ?? null;
  state.matchStatsHistory = state.matchStatsHistory ?? [];
  state.greenTransitionEntered = state.greenTransitionEntered ?? false;
  state.carbonTaxActive = state.carbonTaxActive ?? false;
  state.matchId = state.matchId ?? `migrated_${state.time.tick}`;
  state.activeBreakthrough = state.activeBreakthrough ?? null;

  // Zaktualizuj definicje drzewek globalnych i prezesa dla starszych zapisów
  state.globalTechDefs = DEFAULT_GLOBAL_TECH_TREE.map((t) => ({ ...t }));
  state.entrepreneurSkillDefs = DEFAULT_ENTREPRENEUR_SKILLS.map((s) => ({ ...s }));

  // Uzupełnij brakujące surowce (np. diamenty, lit, baterie) w notowaniach ze starszych zapisów
  const freshPrices = createInitialResourcePrices();
  for (const fp of freshPrices) {
    if (!state.resourcePrices.some((rp) => rp.type === fp.type)) {
      state.resourcePrices.push(fp);
    }
  }
  state.resourcePrices = state.resourcePrices.filter((rp) => RESOURCE_DEFINITIONS[rp.type]?.tradeable !== false);

  for (const p of state.players) {
    p.defaultAutoRepair = p.defaultAutoRepair ?? { enabled: true, threshold: 40 };
    p.corporationLevel = p.corporationLevel ?? 1;
    p.electricityBalance = p.electricityBalance ?? 0;
    p.waterBalance = p.waterBalance ?? 0;
    p.sewageBalance = p.sewageBalance ?? 0;
    p.wasteBalance = p.wasteBalance ?? 0;
    p.bonds = p.bonds ?? [];
    p.inspectionRisk = p.inspectionRisk ?? 0;
    p.insolvencyGraceTicks = p.insolvencyGraceTicks ?? 0;
    p.coalitionId = p.coalitionId ?? null;
    p.leftCoalitionCooldown = p.leftCoalitionCooldown ?? 0;
    p.secretNuclearRevealed = p.secretNuclearRevealed ?? false;
    p.nuclearProjectActive = p.nuclearProjectActive ?? false;
    p.nuclearProjectProgress = p.nuclearProjectProgress ?? 0;
    p.nuclearWarheadsReady = p.nuclearWarheadsReady ?? 0;
    p.nuclearDetectedByPlayers = p.nuclearDetectedByPlayers ?? [];
    p.pinnedResources = p.pinnedResources ?? ['coal', 'steel', 'oil', 'gold'];
    p.archetype = p.archetype ?? 'standard';
    p.hqVariant = p.hqVariant ?? 'classic';
    p.secretGoals = p.secretGoals ?? [];
    p.secretGoalDominanceBonus = p.secretGoalDominanceBonus ?? 0;
    p.revealedFogPlots = p.revealedFogPlots ?? {};
    p.skillMilestonesEarned = p.skillMilestonesEarned ?? [];
    p.statsAccum = p.statsAccum ?? {
      maxDebt: 0,
      tollEarned: 0,
      peakMarketTradeProfit: 0,
      totalPollution: 0,
      greenScore: 0,
      bailiffSeizures: 0,
      stockDividendsAndTrades: 0,
      patentsOwnedCount: 0,
      highApprovalTicks: 0,
      ownedPlotsPeak: 0,
    };

    for (const tDef of state.globalTechDefs) {
      if (!p.globalTech[tDef.id]) {
        const prereqMet = tDef.prerequisites.every((pid) => p.globalTech[pid]?.status === 'done');
        p.globalTech[tDef.id] = { status: prereqMet ? 'available' : 'locked', progress: 0 };
      }
    }
    for (const sDef of state.entrepreneurSkillDefs) {
      if (!p.entrepreneurSkills[sDef.id]) {
        const prereqMet = sDef.prerequisites.every((pid) => p.entrepreneurSkills[pid] === 'done');
        p.entrepreneurSkills[sDef.id] = prereqMet ? 'available' : 'locked';
      }
    }
  }

  for (const pl of state.plots) {
    pl.attractionBonus = pl.attractionBonus ?? 0;
    pl.surveyedBy = pl.surveyedBy ?? {};
    if (pl.surveyed && !pl.surveyedBy[state.currentPlayerId]) {
      pl.surveyedBy[state.currentPlayerId] = true;
    }
    pl.roadType = pl.roadType ?? (pl.hasRoad ? 'local' : 'none');
    pl.tollRate = pl.tollRate ?? 'free';
    pl.roadBlocked = pl.roadBlocked ?? false;
    pl.blockedPlayers = pl.blockedPlayers ?? [];
    pl.tollRevenueTotal = pl.tollRevenueTotal ?? 0;
    pl.crimeScore = pl.crimeScore ?? 5;
    pl.irradiatedTicks = pl.irradiatedTicks ?? 0;
    pl.disasterDamagedTicks = pl.disasterDamagedTicks ?? 0;

    if (pl.building) {
      // Migracja usuniętego Węzła Drogowego do Autostrady Płatnej
      if ((pl.building.type as string) === 'roadHub') {
        pl.building = null;
        pl.hasRoad = true;
        pl.roadType = 'highway';
        pl.isPlayerRoad = true;
        continue;
      }
      pl.building.damagePercent =
        pl.building.damagePercent ?? Math.max(0, 100 - (pl.building.condition ?? 100));
      pl.building.destroyedRuins = pl.building.destroyedRuins ?? false;
      pl.building.autoRepairEnabled = pl.building.autoRepairEnabled ?? true;
      pl.building.autoRepairThreshold = pl.building.autoRepairThreshold ?? 40;
      pl.building.activeHazard = pl.building.activeHazard ?? null;
      pl.building.hasRoadConnection = pl.building.hasRoadConnection ?? true;
      pl.building.logisticsMode = pl.building.logisticsMode ?? 'road';
      pl.building.visualTier = pl.building.visualTier ?? 0;
      pl.building.upgradeFlashTicks = pl.building.upgradeFlashTicks ?? 0;
      pl.building.insured = pl.building.insured ?? false;
      pl.building.insuranceClaimsCount = pl.building.insuranceClaimsCount ?? 0;
      pl.building.strikeTicks = pl.building.strikeTicks ?? 0;
      pl.building.status.onFire = pl.building.status.onFire ?? false;
      pl.building.status.hazmatIncident = pl.building.status.hazmatIncident ?? false;
      pl.building.status.noRoadLink = pl.building.status.noRoadLink ?? false;
      pl.building.status.robberyActive = pl.building.status.robberyActive ?? false;
      pl.building.status.missingInputs = pl.building.status.missingInputs ?? false;
      pl.building.status.sewageCrisis = pl.building.status.sewageCrisis ?? false;
      pl.building.status.wasteCrisis = pl.building.status.wasteCrisis ?? false;
      pl.building.status.disasterStruck = pl.building.status.disasterStruck ?? false;
      pl.building.status.onStrike = pl.building.status.onStrike ?? false;
      pl.building.status.noFuel = pl.building.status.noFuel ?? false;
      const fuelSpec = getPowerPlantFuelSpec(pl.building.type);
      if (fuelSpec) {
        pl.building.fuelResource = pl.building.fuelResource ?? fuelSpec.primaryResource;
        pl.building.fuelMax = pl.building.fuelMax ?? fuelSpec.maxStock;
        pl.building.fuelStored =
          pl.building.fuelStored ?? Number((pl.building.fuelMax * 0.5).toFixed(2));
        pl.building.fuelLevel =
          pl.building.fuelLevel ??
          Math.round((pl.building.fuelStored / pl.building.fuelMax) * 100);
        pl.building.fuelSourceMode = pl.building.fuelSourceMode ?? 'none';
      }
      if (getPhysicalInputSpecsForBuilding(pl.building.type).length > 0) {
        pl.building.emergencyMarketImport = pl.building.emergencyMarketImport ?? false;
      }
      pl.building.missingInputResources = pl.building.missingInputResources ?? [];
      if (
        prevSchema < 3 &&
        (pl.building.type === 'recyclingPlant' || pl.building.type === 'plasmaGasificationPlant')
      ) {
        pl.building.stockpileOutput = true;
      }
      stripTechTreeFromBuilding(pl.building);
      ensureBuildingInputBuffers(pl.building);
    }
    pl.synergyPercent = pl.synergyPercent ?? 0;
    pl.passengerDemandPercent = pl.passengerDemandPercent ?? 100;
    pl.activeSynergies = (pl.activeSynergies ?? []).filter((s) => (s.kind as string) !== 'sse_zone');
    // Wyczyść przestarzałe pola usuniętej mechaniki SSE z dawnych zapisów
    const rawPlot = pl as unknown as Record<string, unknown>;
    if ('isSseZone' in rawPlot) delete rawPlot.isSseZone;
    if ('sseExpiresTick' in rawPlot) delete rawPlot.sseExpiresTick;
  }
  state.fuelDeliveries = state.fuelDeliveries ?? [];
  state.b2bRoutes = state.b2bRoutes ?? [];
  state.cashTransfers = state.cashTransfers ?? [];
  const validPlotIds = new Set<string>();
  for (const pl of state.plots) validPlotIds.add(pl.id);

  for (const p of state.players) {
    p.ownedPlotCount = getPlayerOwnedPlotCount(state, p.id);
    // Uzupełnij nowe węzły technologiczne w starych zapisach
    if (!state.globalTechDefs || state.globalTechDefs.length < DEFAULT_GLOBAL_TECH_TREE.length) {
      state.globalTechDefs = DEFAULT_GLOBAL_TECH_TREE.map((t) => ({ ...t }));
    }
    for (const defNode of state.globalTechDefs) {
      if (!p.globalTech[defNode.id]) {
        const prereqsDone = defNode.prerequisites.every((pid) => p.globalTech[pid]?.status === 'done');
        p.globalTech[defNode.id] = { status: prereqsDone ? 'available' : 'locked', progress: 0 };
      }
    }
    if (!p.stockpileAllocation) {
      const hasWh = state.plots.some(
        (pl) => pl.ownerId === p.id && pl.building?.type === 'warehouse' && !pl.building.destroyedRuins
      );
      p.stockpileAllocation = { globalPercent: hasWh && !p.isAI ? 30 : 0, byResource: {} };
    }
    const anchor = resolvePlayerDeliveryPlot(state, p);
    reconcilePlayerWarehouseStock(p, validPlotIds, anchor?.id);
  }
  state.news = (state.news ?? []).filter((n) => !String(n.id).startsWith('sse_'));
  assignSecretGoalsForPlayers(state);
  syncCorporateStocks(state);
  for (const st of state.stocks ?? []) {
    st.buybackReserve = st.buybackReserve ?? 0;
  }
  recalculateSpatialNetwork(state.plots);
  refreshBuildingsRoadStatus(state);
  recalculateSynergiesAndPassengerDemand(state);
}

export function listSaveSlots(includeSpecial = false): SaveSlotMeta[] {
  try {
    const raw = localStorage.getItem(SAVE_META_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as SaveSlotMeta[];
    if (!Array.isArray(list)) return [];
    const filtered = includeSpecial
      ? list
      : list.filter((m) => m.slotId !== 'ranked_ironman' && m.slotId !== 'mp_host_autosave');
    return filtered.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export function getRankedIronmanSaveMeta(): SaveSlotMeta | null {
  return listSaveSlots(true).find((m) => m.slotId === 'ranked_ironman') ?? null;
}

export function getMpHostAutosaveMeta(): SaveSlotMeta | null {
  return listSaveSlots(true).find((m) => m.slotId === 'mp_host_autosave') ?? null;
}

export function getLatestSaveMeta(): SaveSlotMeta | null {
  const list = listSaveSlots();
  return list[0] ?? null;
}

export function saveGameToLocalStorage(state: GameState): boolean {
  return saveGameToSlot('slot1', state);
}

export function loadGameFromLocalStorage(): GameState | null {
  const latest = getLatestSaveMeta();
  if (latest) {
    const loaded = loadGameFromSlot(latest.slotId);
    if (loaded) return loaded;
  }
  return loadGameFromSlot('autosave') ?? loadGameFromSlot('slot1');
}

export function hasSavedGame(): boolean {
  return listSaveSlots().length > 0;
}

export function saveLastMpSession(session: LastMpSession): void {
  try {
    localStorage.setItem(MP_LAST_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function loadLastMpSession(): LastMpSession | null {
  try {
    const raw = localStorage.getItem(MP_LAST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastMpSession;
    // Ważne przez 6 godzin
    if (Date.now() - parsed.updatedAt > 6 * 3600 * 1000) return null;
    return parsed;
  } catch {
    return null;
  }
}
