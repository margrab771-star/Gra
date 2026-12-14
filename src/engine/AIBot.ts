import { GAME_CONFIG } from '../config/gameConfig';
import { ARCHETYPES } from '../data/archetypes';
import { BUILDING_DEFINITIONS } from '../data/buildings';
import { RESOURCE_DEFINITIONS } from '../data/resources';
import { computePlayerUtilityAndResourceBalance } from './BalanceSystem';
import {
  checkBuildingRequirements,
  constructBuildingOnPlot,
  demolishBuildingOnPlot,
  getBuildingConstructionCost,
  getBuildingTechTree,
  getPowerPlantFuelSpec,
  repairBuilding,
  startBuildingTechResearch,
  toggleBuildingInsurance,
} from './BuildingSystem';
import { arePlayersAllied } from './CoalitionSystem';
import { acceptB2BContract, proposeB2BContract } from './ContractSystem';
import {
  estimateBuildingTickEconomics,
  getPlayerEntrepreneurModifiers,
  getPlayerMonopolyAnalysis,
  getResourcePrice,
  getTrackedMonopolyResources,
  repayBankLoan,
  takeBankLoan,
  type PlayerMonopolyAnalysis,
} from './EconomyEngine';
import { lobbyGovernmentElection, placeLiveAuctionBid, submitTenderDelivery } from './EventSystem';
import { buyServiceVehicleForPlayer } from './HazardSystem';
import { hireWorkersForBuilding, trainBuildingWorkers } from './HRSystem';
import { executeInfluenceAction } from './InfluenceSystem';
import {
  buildPlayerRoadOnPlot,
  buyPlotForPlayer,
  getPlotPurchasePrice,
  getRoadBuildCostForPlot,
  getSuggestedPlotBuyoutValuation,
  hasPlayerDiscoveredPlot,
  hasPlayerSurveyedPlot,
  respondPlotOfferForPlayer,
  sellPlotForPlayer,
  surveyAreaForPlayer,
  surveyPlotForPlayer,
} from './PlotSystem';
import { evaluateNonFinancialRequirements } from './RequirementsSystem';
import { tradeCorporateStock } from './StockMarketSystem';
import { evaluateSynergyForPlotAndType } from './SynergySystem';
import {
  addPlotWarehouseStock,
  canTransportGoodsBetweenPlots,
  computeNetworkClusters,
  consumePlayerWarehouseStockAny,
  hasExternalMarketAccess,
  hasRoadAccess,
  isRoadExemptBuilding,
  isRoadPassableFor,
  type NetworkClusterMap,
} from './TransportSystem';
import type {
  AIStrategy,
  Building,
  BuildingTechNode,
  BuildingType,
  GameState,
  GovernmentKind,
  Player,
  Plot,
  ResourceType,
  UtilityBalanceReport,
} from './types';

// ─── Difficulty Profiles (1: Easy, 2: Normal, 3: Hard, 4-5: Business Shark) ───

interface AIDifficultyProfile {
  tier: 1 | 2 | 3 | 4;
  cadence: number;
  maxBuildsPerTurn: number;
  maxUpgradesPerTurn: number;
  maxPlotsBase: number;
  maxBuildingsSoftCap: number;
  targetSectorDiversity: number;
  maxSameBuilding: number;
  utilitySafetyPct: number;
  minReserveFloor: number;
  reservePerBuilding: number;
  maxReserve: number;
  synergyWeight: number;
  monopolyWeight: number;
  geologyChance: number;
  allowGeoradar: boolean;
  prospectAdjacent: boolean;
  maxUpgradeTier: number;
  maxGlobalTechs: number;
  targetSkill: number;
  repairThreshold: number;
  techMoneyMarginRatio: number;
  allowsSkills: boolean;
  allowsAuctions: boolean;
  allowsStocks: boolean;
  allowsExpansionLoans: boolean;
  allowsCounterMonopoly: boolean;
  allowsPoliticsAndOps: boolean;
}

function getDifficultyProfile(rawDifficulty: number, mapSize: number): AIDifficultyProfile {
  const mapScale = mapSize >= 40 ? 2.1 : mapSize >= 32 ? 1.65 : mapSize >= 24 ? 1.25 : 1.0;
  const mapBonus = mapSize >= 40 ? 12 : mapSize >= 32 ? 7 : mapSize >= 24 ? 3 : 0;
  if (rawDifficulty <= 1) {
    return {
      tier: 1,
      cadence: 12,
      maxBuildsPerTurn: 1,
      maxUpgradesPerTurn: 1,
      maxPlotsBase: Math.round((11 + mapBonus * 0.6) * mapScale),
      maxBuildingsSoftCap: Math.round(10 * mapScale),
      targetSectorDiversity: 2,
      maxSameBuilding: 2,
      utilitySafetyPct: 0.08,
      minReserveFloor: 380_000,
      reservePerBuilding: 45_000,
      maxReserve: 750_000,
      synergyWeight: 0,
      monopolyWeight: 0,
      geologyChance: 0.25,
      allowGeoradar: false,
      prospectAdjacent: false,
      maxUpgradeTier: 1,
      maxGlobalTechs: 1,
      targetSkill: 40,
      repairThreshold: 36,
      techMoneyMarginRatio: 2.2,
      allowsSkills: false,
      allowsAuctions: false,
      allowsStocks: false,
      allowsExpansionLoans: false,
      allowsCounterMonopoly: false,
      allowsPoliticsAndOps: false,
    };
  }
  if (rawDifficulty === 2) {
    return {
      tier: 2,
      cadence: 6,
      maxBuildsPerTurn: 1,
      maxUpgradesPerTurn: 1,
      maxPlotsBase: Math.round((16 + mapBonus) * mapScale),
      maxBuildingsSoftCap: Math.round(16 * mapScale),
      targetSectorDiversity: 3,
      maxSameBuilding: 3,
      utilitySafetyPct: 0.08,
      minReserveFloor: 170_000,
      reservePerBuilding: 18_000,
      maxReserve: 520_000,
      synergyWeight: 0.85,
      monopolyWeight: 0.45,
      geologyChance: 0.7,
      allowGeoradar: true,
      prospectAdjacent: true,
      maxUpgradeTier: 2,
      maxGlobalTechs: 4,
      targetSkill: 60,
      repairThreshold: 26,
      techMoneyMarginRatio: 1.0,
      allowsSkills: true,
      allowsAuctions: true,
      allowsStocks: false,
      allowsExpansionLoans: false,
      allowsCounterMonopoly: false,
      allowsPoliticsAndOps: false,
    };
  }
  if (rawDifficulty === 3) {
    return {
      tier: 3,
      cadence: 3,
      maxBuildsPerTurn: 2,
      maxUpgradesPerTurn: 1,
      maxPlotsBase: Math.round((24 + mapBonus) * mapScale),
      maxBuildingsSoftCap: Math.round(25 * mapScale),
      targetSectorDiversity: 5,
      maxSameBuilding: 3,
      utilitySafetyPct: 0.08,
      minReserveFloor: 130_000,
      reservePerBuilding: 14_000,
      maxReserve: 480_000,
      synergyWeight: 1.65,
      monopolyWeight: 1.1,
      geologyChance: 1.0,
      allowGeoradar: true,
      prospectAdjacent: true,
      maxUpgradeTier: 3,
      maxGlobalTechs: 8,
      targetSkill: 76,
      repairThreshold: 20,
      techMoneyMarginRatio: 0.65,
      allowsSkills: true,
      allowsAuctions: true,
      allowsStocks: true,
      allowsExpansionLoans: false,
      allowsCounterMonopoly: true,
      allowsPoliticsAndOps: true,
    };
  }
  const extraShark = rawDifficulty >= 5 ? 6 : 0;
  return {
    tier: 4,
    cadence: 2,
    maxBuildsPerTurn: rawDifficulty >= 5 ? 3 : 2,
    maxUpgradesPerTurn: 2,
    maxPlotsBase: Math.round((30 + mapBonus + extraShark) * mapScale),
    maxBuildingsSoftCap: Math.round((34 + extraShark) * mapScale),
    targetSectorDiversity: 8,
    maxSameBuilding: 4,
    utilitySafetyPct: 0.08,
    minReserveFloor: 100_000,
    reservePerBuilding: 11_000,
    maxReserve: 380_000,
    synergyWeight: 2.35,
    monopolyWeight: rawDifficulty >= 5 ? 1.95 : 1.75,
    geologyChance: 1.0,
    allowGeoradar: true,
    prospectAdjacent: true,
    maxUpgradeTier: 4,
    maxGlobalTechs: 99,
    targetSkill: rawDifficulty >= 5 ? 92 : 88,
    repairThreshold: 14,
    techMoneyMarginRatio: 0.45,
    allowsSkills: true,
    allowsAuctions: true,
    allowsStocks: true,
    allowsExpansionLoans: true,
    allowsCounterMonopoly: true,
    allowsPoliticsAndOps: true,
  };
}

// ─── Constants & Supply Chain Graph ──────────────────────────────────────────

const STRATEGY_PRIORITIES: Record<AIStrategy, BuildingType[]> = {
  industrialist: [
    'corporateHQ',
    'shoppingMall',
    'coalMine',
    'ironMine',
    'steelMill',
    'oilWell',
    'oilRefinery',
    'copperMine',
    'copperCablePlant',
    'lithiumMine',
    'batteryFactory',
    'goldMine',
    'jewelryWorkshop',
    'compositeShipyard',
  ],
  energyMagnate: [
    'corporateHQ',
    'shoppingMall',
    'oilWell',
    'oilRefinery',
    'coalMine',
    'lithiumMine',
    'copperMine',
    'copperCablePlant',
    'highSchool',
    'university',
    'batteryFactory',
    'dataCenter',
    'uraniumMine',
    'uraniumEnrichment',
  ],
  realEstate: [
    'corporateHQ',
    'shoppingMall',
    'hotel',
    'officeTower',
    'apartmentComplex',
    'gastronomyBoulevard',
    'busDepot',
    'amusementPark',
    'cityPark',
    'resort',
    'culturalCenter',
    'metroStation',
    'arenaStadium',
    'conventionCenter',
    'casino',
    'investmentBank',
  ],
  shadowBroker: [
    'corporateHQ',
    'officeTower',
    'shoppingMall',
    'hotel',
    'prAgency',
    'lawFirm',
    'mediaAgency',
    'lobbyOffice',
    'churchFoundation',
    'casino',
    'investmentBank',
    'jewelryWorkshop',
  ],
  military: [
    'corporateHQ',
    'shoppingMall',
    'coalMine',
    'ironMine',
    'steelMill',
    'oilWell',
    'oilRefinery',
    'copperMine',
    'semiconductorFab',
    'electronicsFactory',
    'weaponsComplex',
    'militaryBase',
    'intelligenceCenter',
  ],
  supplyChain: [
    'corporateHQ',
    'shoppingMall',
    'warehouse',
    'oilWell',
    'oilRefinery',
    'copperMine',
    'ironMine',
    'coalMine',
    'steelMill',
    'lithiumMine',
    'goldMine',
    'jewelryWorkshop',
    'chemicalPlant',
    'semiconductorFab',
    'electronicsFactory',
    'batteryFactory',
    'verticalFarm',
    'biotechLab',
  ],
};

const DEPOSIT_TO_MINE: Partial<Record<ResourceType, BuildingType>> = {
  coal: 'coalMine',
  ironOre: 'ironMine',
  copper: 'copperMine',
  gold: 'goldMine',
  rareMetals: 'rareMetalsMine',
  uranium: 'uraniumMine',
  oil: 'oilWell',
  lithium: 'lithiumMine',
  diamonds: 'diamondMine',
};

const PRODUCERS_BY_RESOURCE: Partial<Record<ResourceType, BuildingType[]>> = {
  coal: ['coalMine'],
  ironOre: ['ironMine'],
  copper: ['copperMine', 'recyclingPlant', 'plasmaGasificationPlant'],
  gold: ['goldMine'],
  rareMetals: ['rareMetalsMine', 'recyclingPlant', 'plasmaGasificationPlant'],
  uranium: ['uraniumMine', 'uraniumEnrichment'],
  oil: ['oilWell'],
  lithium: ['lithiumMine', 'recyclingPlant'],
  diamonds: ['diamondMine'],
  gravel: ['quarry'],
  steel: ['steelMill', 'recyclingPlant', 'plasmaGasificationPlant', 'copperCablePlant'],
  prefabs: ['prefabFactory', 'compositeShipyard'],
  fuel: ['oilRefinery'],
  chemicals: ['oilRefinery', 'chemicalPlant'],
  semiconductors: ['semiconductorFab'],
  electronics: ['electronicsFactory', 'compositeShipyard'],
  batteries: ['batteryFactory'],
  jewelry: ['jewelryWorkshop', 'jewelryLuxury'],
  weapons: ['weaponsComplex'],
};

const SMOG_EMITTING_TYPES = new Set<BuildingType>([
  'coalMine',
  'ironMine',
  'copperMine',
  'uraniumMine',
  'quarry',
  'steelMill',
  'oilRefinery',
  'chemicalPlant',
  'coalPowerPlant',
  'gasPowerPlant',
  'wasteIncinerator',
  'wasteLandfill',
  'uraniumEnrichment',
  'batteryFactory',
  'compositeShipyard',
]);

const RESIDENTIAL_OR_TOURISM_TYPES = new Set<BuildingType>([
  'hotel',
  'resort',
  'apartmentComplex',
  'shoppingMall',
  'gastronomyBoulevard',
  'cityPark',
  'jewelryLuxury',
]);

const PASSENGER_RECIPIENT_TYPES = new Set<BuildingType>([
  'shoppingMall',
  'gastronomyBoulevard',
  'hotel',
  'resort',
  'apartmentComplex',
  'officeTower',
  'casino',
  'arenaStadium',
  'conventionCenter',
  'jewelryLuxury',
]);

const HIGH_VAL_MINERALS = new Set<ResourceType>(['gold', 'diamonds', 'uranium', 'lithium', 'rareMetals']);

const ROAD_DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

const UTILITY_BUILDING_TYPES = new Set<BuildingType>([
  'coalPowerPlant',
  'hydroPowerPlant',
  'renewableFarm',
  'nuclearPowerPlant',
  'windFarm',
  'solarFarm',
  'gasPowerPlant',
  'geothermalPlant',
  'fusionReactor',
  'waterPlant',
  'waterTreatmentPlant',
  'desalinationPlant',
  'sewagePlant',
  'bioSewagePlant',
  'closedLoopSewagePlant',
  'wasteLandfill',
  'wasteIncinerator',
  'recyclingPlant',
  'plasmaGasificationPlant',
]);

function isUtilityBuilding(bType: BuildingType): boolean {
  return UTILITY_BUILDING_TYPES.has(bType);
}

// ─── Shared Turn Context (Pre-indexed O(N) once per AI turn for 60 FPS) ──────

interface OwnedBuildingEntry {
  plot: Plot;
  building: Building;
}

interface AITurnContext {
  state: GameState;
  ai: Player;
  profile: AIDifficultyProfile;
  strategy: AIStrategy;
  isClosedMp: boolean;
  plotsById: Map<string, Plot>;
  plotsByCoord: Map<string, Plot>;
  clusters: NetworkClusterMap;
  ownedPlots: Plot[];
  ownedBuildings: OwnedBuildingEntry[];
  emptyOwned: Plot[];
  sensitiveCoords: { x: number; y: number }[];
  openSellListingsByRes: Set<ResourceType>;
  starvedInputs: Set<ResourceType>;
  producedRes: Map<ResourceType, number>;
  consumedRes: Map<ResourceType, number>;
  util: UtilityBalanceReport;
  monopoly: PlayerMonopolyAnalysis | null;
  cashReserve: number;
}

function buildAITurnContext(state: GameState, ai: Player, rawDifficulty: number): AITurnContext {
  const baseProfile = getDifficultyProfile(rawDifficulty, state.settings.mapSize);
  const scenarioId = state.settings.scenarioId ?? 'sandbox';
  const profile: AIDifficultyProfile =
    scenarioId === 'cold_war'
      ? {
          ...baseProfile,
          cadence: Math.max(2, baseProfile.cadence - 2),
          allowsAuctions: true,
          allowsStocks: true,
          allowsPoliticsAndOps: true,
          allowsCounterMonopoly: true,
          monopolyWeight: Math.max(1.2, baseProfile.monopolyWeight),
        }
      : scenarioId === 'gold_rush'
        ? {
            ...baseProfile,
            geologyChance: 1.0,
            allowGeoradar: true,
            prospectAdjacent: true,
          }
        : baseProfile;
  const strategy: AIStrategy = ai.aiStrategy ?? 'industrialist';
  const isClosedMp = state.settings.mode === 'mp_fast' || state.settings.mode === 'mp_long';

  const plotsById = new Map<string, Plot>();
  const plotsByCoord = new Map<string, Plot>();
  const ownedPlots: Plot[] = [];
  const ownedBuildings: OwnedBuildingEntry[] = [];
  const emptyOwned: Plot[] = [];
  const sensitiveCoords: { x: number; y: number }[] = [];

  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    plotsById.set(p.id, p);
    plotsByCoord.set(`${p.gridX}_${p.gridY}`, p);

    if (p.building && !p.building.destroyedRuins && RESIDENTIAL_OR_TOURISM_TYPES.has(p.building.type)) {
      sensitiveCoords.push({ x: p.gridX, y: p.gridY });
    }
    if (p.ownerId === ai.id) {
      ownedPlots.push(p);
      if (p.building && !p.building.destroyedRuins) {
        ownedBuildings.push({ plot: p, building: p.building });
      } else if (p.building === null && !p.hasRoad && p.terrain !== 'water' && (p.irradiatedTicks ?? 0) <= 0) {
        emptyOwned.push(p);
      }
    }
  }

  const openSellListingsByRes = new Set<ResourceType>();
  for (const c of state.contracts) {
    if (c.status === 'open_listing' && c.listingSide === 'sell' && c.sellerId !== ai.id) {
      openSellListingsByRes.add(c.resource);
    }
  }

  const clusters = computeNetworkClusters(state);
  const util = computePlayerUtilityAndResourceBalance(state, ai, clusters);
  const producedRes = new Map<ResourceType, number>();
  const consumedRes = new Map<ResourceType, number>();
  for (const rb of util.resourceBalances) {
    if (rb.produced + rb.b2bImport > 0) producedRes.set(rb.resource, rb.produced + rb.b2bImport);
    if (rb.consumed > 0) consumedRes.set(rb.resource, rb.consumed);
  }

  const monopoly = profile.tier >= 2 ? getPlayerMonopolyAnalysis(state, ai.id) : null;
  const cashReserve = computeCashReserve(ai, profile, ownedBuildings.length);

  return {
    state,
    ai,
    profile,
    strategy,
    isClosedMp,
    plotsById,
    plotsByCoord,
    clusters,
    ownedPlots,
    ownedBuildings,
    emptyOwned,
    sensitiveCoords,
    openSellListingsByRes,
    starvedInputs: new Set<ResourceType>(),
    producedRes,
    consumedRes,
    util,
    monopoly,
    cashReserve,
  };
}

function getMinOwnedDistance(ctx: AITurnContext, p: Plot): number {
  if (ctx.ownedPlots.length === 0) return 0;
  let best = 999;
  for (let i = 0; i < ctx.ownedPlots.length; i++) {
    const op = ctx.ownedPlots[i];
    const d = Math.abs(op.gridX - p.gridX) + Math.abs(op.gridY - p.gridY);
    if (d < best) best = d;
  }
  return best;
}

function getOwnedClusterIds(ctx: AITurnContext): Set<number> {
  const cids = new Set<number>();
  for (const op of ctx.ownedPlots) {
    const cid = ctx.clusters.clusterByPlotId.get(op.id) ?? 0;
    if (cid > 0) cids.add(cid);
  }
  return cids;
}

function refreshOwnedSlice(ctx: AITurnContext, recomputeUtil = false): void {
  const { state, ai, profile } = ctx;
  ctx.ownedPlots = [];
  ctx.ownedBuildings = [];
  ctx.emptyOwned = [];

  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (p.ownerId !== ai.id) continue;
    ctx.ownedPlots.push(p);
    if (p.building && !p.building.destroyedRuins) {
      ctx.ownedBuildings.push({ plot: p, building: p.building });
    } else if (p.building === null && !p.hasRoad && p.terrain !== 'water' && (p.irradiatedTicks ?? 0) <= 0) {
      ctx.emptyOwned.push(p);
    }
  }

  ctx.clusters = computeNetworkClusters(state);
  if (recomputeUtil) {
    ctx.util = computePlayerUtilityAndResourceBalance(state, ai, ctx.clusters);
    ctx.producedRes.clear();
    ctx.consumedRes.clear();
    for (const rb of ctx.util.resourceBalances) {
      if (rb.produced + rb.b2bImport > 0) ctx.producedRes.set(rb.resource, rb.produced + rb.b2bImport);
      if (rb.consumed > 0) ctx.consumedRes.set(rb.resource, rb.consumed);
    }
  }
  ctx.cashReserve = computeCashReserve(ai, profile, ctx.ownedBuildings.length);
}

function computeCashReserve(ai: Player, profile: AIDifficultyProfile, buildingCount: number): number {
  if (buildingCount === 0) return 35_000;
  if (buildingCount <= 2) return profile.tier >= 3 ? 115_000 : 140_000;
  const upkeepBuffer = profile.minReserveFloor + buildingCount * profile.reservePerBuilding;
  const debtBuffer = ai.loans.length > 0 ? 100_000 : 0;
  const raw = Math.min(profile.maxReserve, upkeepBuffer + debtBuffer);
  if (profile.tier >= 3 && ai.cashFlowPerMin > 320_000) {
    return Math.max(155_000, Math.round(raw * 0.58));
  }
  return raw;
}

function hasNearbySensitiveCoord(sensitiveCoords: { x: number; y: number }[], p: Plot): boolean {
  for (let i = 0; i < sensitiveCoords.length; i++) {
    const c = sensitiveCoords[i];
    if (Math.hypot(c.x - p.gridX, c.y - p.gridY) <= 2.45) return true;
  }
  return false;
}

// ─── Main AI Entry Point ──────────────────────────────────────────────────────

export function executeAITurn(state: GameState, ai: Player, slotOffset = 0): void {
  if (!ai.isAI || ai.isEliminated) return;
  const rawDifficulty = Math.max(1, Math.min(5, ai.aiDifficulty ?? state.settings.aiDifficulty ?? 2));
  const preliminaryProfile = getDifficultyProfile(rawDifficulty, state.settings.mapSize);

  // Staggered cadence + kontrolowany rozruch w pierwszych 18 tickach zależny od poziomu trudności
  const effectiveCadence =
    state.time.tick <= 18
      ? rawDifficulty <= 1
        ? 5
        : rawDifficulty === 2
          ? 3
          : 2
      : preliminaryProfile.cadence;
  if (state.time.tick > 2 && (state.time.tick + slotOffset) % effectiveCadence !== 0) {
    return;
  }

  const ctx = buildAITurnContext(state, ai, rawDifficulty);

  // 1. Porządki, płynność, spłata rat, sprzedaż zbędnych pustych gruntów
  manageFinancialSafetyAndCleanup(ctx);

  // 2. Zabezpieczenie wsadu fabryk i fizycznego paliwa elektrowni
  securePhysicalSupplyAndFuel(ctx);

  // 3. Ciągłość sieci drogowej & mostów (priorytet dla odciętych budynków)
  ensureRoadAndBridgeConnectivity(ctx, true);

  // 4. Obsługa kryzysów mediów (TYLKO gdy ma już dochodowy rdzeń albo ma realny paraliż sieci!)
  const profitGenCount = ctx.ownedBuildings.filter(
    (e) => !isUtilityBuilding(e.building.type) && e.building.type !== 'corporateHQ' && e.building.type !== 'warehouse'
  ).length;

  let utilityBlocked = false;
  if (profitGenCount > 0 || ctx.ownedBuildings.length >= 2) {
    utilityBlocked = ensureUtilitiesWithoutSpam(ctx);
    if (utilityBlocked) {
      refreshOwnedSlice(ctx, true);
      ensureRoadAndBridgeConnectivity(ctx, true);
      tryBridgeSeparatedClusters(ctx, true);
    }
  }

  // 5a. Naprawy awaryjne i obsada pracowników (przed ekspansją — zero wydatków na ulepszenia!)
  maintainRepairsAndWorkers(ctx);

  const postUtil = utilityBlocked ? ctx.util : computePlayerUtilityAndResourceBalance(state, ai, ctx.clusters);
  ctx.util = postUtil;
  const criticalUtilCrisis =
    postUtil.electricityNet < -6 ||
    postUtil.waterNet < -4 ||
    postUtil.sewageNet < -16 ||
    postUtil.wasteNet < -16 ||
    (postUtil.clusters ?? []).some(
      (c) => c.electricityNet < -6 || c.waterNet < -4 || c.sewageNet < -16 || c.wasteNet < -16
    );

  // Pozwól rozbudowie wyjść z fazy startowej dopóki firma nie zbuduje pierwszego źródła przychodu!
  const allowGrowth = !criticalUtilCrisis || profitGenCount === 0;

  if (allowGrowth) {
    // 6. Autostrady i połączenia mostowe
    ensureRoadAndBridgeConnectivity(ctx, false);

    // 7. Najpierw zabuduj posiadane puste działki dochodowymi strukturami / edukacją / kopalniami
    if (ctx.emptyOwned.length > 0 && ai.cash > ctx.cashReserve + 60_000) {
      constructStrategicStructures(ctx);
      refreshOwnedSlice(ctx, true);
    }

    // 8. Georadar 3×3 / badania geologiczne i celowy zakup nowej działki wyłącznie gdy brakuje miejsca lub potrzebny awans
    const prevEmptyCount = ctx.emptyOwned.length;
    runGeologyAndTerritoryExpansion(ctx);
    if (ctx.emptyOwned.length > prevEmptyCount && ai.cash > ctx.cashReserve + 60_000) {
      constructStrategicStructures(ctx);
      refreshOwnedSlice(ctx, true);
    }
  }

  // 5b. Ulepszenia (T1–T4), globalne R&D, Umiejętności Prezesa oraz logistyka magazynu z nadwyżki kapitału
  maintainUpgradeAndResearch(ctx, !criticalUtilCrisis);

  // 9. Kredyty inwestycyjne, Giełda, B2B, Licytacje, Przetargi i Polityka
  handleDiplomacyMarketAndFinance(ctx);
}

// ─── Step 1: Cleanup, Offers & Bailiff Rescue ─────────────────────────────────

function manageFinancialSafetyAndCleanup(ctx: AITurnContext): void {
  const { state, ai, profile } = ctx;
  let mutated = false;

  for (const p of ctx.ownedPlots) {
    if (p.building?.destroyedRuins && ai.cash > 35_000) {
      if (demolishBuildingOnPlot(state, ai, p).ok) mutated = true;
    }
  }

  for (const offer of state.plotOffers) {
    if (offer.toPlayerId !== ai.id || (offer.status !== 'pending' && offer.status !== 'countered')) continue;
    const plot = ctx.plotsById.get(offer.plotId);
    if (!plot) continue;
    const minRatio = profile.tier >= 3 ? 1.32 : 1.12;
    const fairVal = getSuggestedPlotBuyoutValuation(plot, offer.includeBuilding);
    const isCritical =
      plot.building?.type === 'corporateHQ' ||
      plot.building?.category === 'energy' ||
      plot.building?.category === 'waste' ||
      (plot.hasRoad && ctx.ownedPlots.length >= 2);
    if (!isCritical && offer.offeredPrice >= fairVal * minRatio) {
      if (respondPlotOfferForPlayer(state, ai, offer.id, 'accept').ok) mutated = true;
    } else if (offer.offeredPrice < fairVal * 0.95) {
      respondPlotOfferForPlayer(state, ai, offer.id, 'reject');
    }
  }

  if (ai.loans.length > 0) {
    const sorted = [...ai.loans].sort((a, b) => a.remainingAmount - b.remainingAmount);
    const loan = sorted[0];
    const safetyAfterPay = ctx.cashReserve + (profile.tier >= 3 ? 220_000 : 160_000);
    if (ai.cash >= loan.remainingAmount + safetyAfterPay) {
      repayBankLoan(ai, loan.id);
    }
  }

  // Ratunek przy ujemnym saldzie lub małej gotówce po kryzysie (żeby komornik NIE zabrał głównej fabryki!)
  if ((ai.insolvencyGraceTicks ?? 0) > 0 || ai.cash < 35_000) {
    for (const [rKey, qty] of Object.entries(ai.warehouseStockpile)) {
      if (ai.cash >= 90_000) break;
      const amt = qty ?? 0;
      if (amt < 0.8) continue;
      const r = rKey as ResourceType;
      sellStockFromAIWarehouse(ai, r, Number(amt.toFixed(1)), getResourcePrice(state, r));
    }

    const sellCandidates = ctx.ownedPlots
      .filter((p) => !p.building && !p.hasRoad && p.deposits.length === 0)
      .sort((a, b) => b.price - a.price);
    for (const ep of sellCandidates) {
      if (ai.cash >= 110_000) break;
      if (sellPlotForPlayer(state, ai, ep).ok) mutated = true;
    }

    if (ai.cash < 15_000 && state.stocks) {
      for (const st of state.stocks) {
        if (ai.cash >= 110_000) break;
        if (st.companyId !== ai.id && (st.holdings[ai.id] ?? 0) >= 5) {
          tradeCorporateStock(state, ai, st.companyId, -Math.min(25, st.holdings[ai.id] ?? 0));
        }
      }
    }

    const revGenCount = ctx.ownedBuildings.filter(
      ({ building }) =>
        !isUtilityBuilding(building.type) &&
        building.type !== 'corporateHQ' &&
        building.type !== 'warehouse'
    ).length;

    // Wyprzedaj wyłącznie trwale martwe/głodujące obiekty — nigdy mediów ani jedynego źródła przychodu
    if (ai.cash < -25_000 && revGenCount > 1) {
      const bleeding = ctx.ownedPlots
        .filter(
          (p) =>
            p.building &&
            !p.building.destroyedRuins &&
            p.building.type !== 'corporateHQ' &&
            !isUtilityBuilding(p.building.type) &&
            (p.building.status.missingInputs || p.building.status.noFuel) &&
            p.building.netProfit < -900
        )
        .sort((a, b) => a.building!.netProfit - b.building!.netProfit);
      if (bleeding[0] && demolishBuildingOnPlot(state, ai, bleeding[0]).ok) {
        mutated = true;
      }
    }

    const profitGensAlive = ctx.ownedBuildings.some(
      ({ building }) =>
        !isUtilityBuilding(building.type) &&
        building.type !== 'corporateHQ' &&
        (building.netProfit > 400 || BUILDING_DEFINITIONS[building.type].baseRevenue >= 6_000)
    );
    if (
      ai.cash < -5_000 &&
      !state.settings.mutators?.noLoans &&
      ai.loans.length < 2 &&
      profitGensAlive &&
      ai.netWorth > 600_000
    ) {
      takeBankLoan(state, ai, 250_000, 12);
    }
  } else if (ctx.emptyOwned.length >= 2 && ctx.ownedPlots.length >= 4) {
    // Sprzedaj zbędne stare/jałowe lub odcięte od sieci działki by obniżać progresywny mnożnik ceny (1.075^n)
    const spare = ctx.emptyOwned
      .filter((p) => {
        const stranded = !hasRoadAccess(state, p, ai.id) && !getRoadConnectionPlan(ctx, p, 3).reachable;
        return stranded || (p.deposits.length === 0 && (p.terrain !== 'urban' || getMinOwnedDistance(ctx, p) >= 2));
      })
      .sort((a, b) => Number(a.terrain === 'urban') - Number(b.terrain === 'urban') || getMinOwnedDistance(ctx, b) - getMinOwnedDistance(ctx, a) || a.price - b.price)[0];
    if (spare && (getMinOwnedDistance(ctx, spare) >= 2 || hasPlayerSurveyedPlot(spare, ai.id) || !hasRoadAccess(state, spare, ai.id)) && sellPlotForPlayer(state, ai, spare).ok) {
      mutated = true;
    }
  }

  if (profile.tier >= 3 && ai.cash > ctx.cashReserve + 420_000) {
    const uninsured = ctx.ownedBuildings.find(
      ({ building }) =>
        !building.insured &&
        !isUtilityBuilding(building.type) &&
        (building.netProfit >= 3_000 || (building.visualTier ?? 0) >= 2) &&
        BUILDING_DEFINITIONS[building.type].baseCost >= 320_000
    );
    if (uninsured) toggleBuildingInsurance(uninsured.building);
  }

  if (mutated) refreshOwnedSlice(ctx, true);
}

function sellStockFromAIWarehouse(player: Player, res: ResourceType, qty: number, unitPrice: number): void {
  if (qty <= 0 || unitPrice <= 0) return;
  const sold = consumePlayerWarehouseStockAny(player, res, qty);
  if (sold > 0) {
    player.cash += Math.round(sold * unitPrice);
  }
}

// ─── Step 2: Physical Feedstocks & Power Plant Fuel (Zero Downtime) ──────────

function securePhysicalSupplyAndFuel(ctx: AITurnContext): void {
  const { state, ai, isClosedMp } = ctx;

  const supplierPlotsByRes = new Map<ResourceType, Plot[]>();
  for (const { plot, building } of ctx.ownedBuildings) {
    if (!building.isActive) continue;
    const outs = BUILDING_DEFINITIONS[building.type].outputs;
    for (const rKey of Object.keys(outs)) {
      const r = rKey as ResourceType;
      if ((outs[r] ?? 0) <= 0 && (building.productionPerTick[r] ?? 0) <= 0) continue;
      let list = supplierPlotsByRes.get(r);
      if (!list) {
        list = [];
        supplierPlotsByRes.set(r, list);
      }
      list.push(plot);
    }
  }

  for (const { plot, building } of ctx.ownedBuildings) {
    if (!building.isActive) continue;
    const def = BUILDING_DEFINITIONS[building.type];
    const fuelSpec = getPowerPlantFuelSpec(building.type);

    if (fuelSpec) {
      const hasReachableMine = fuelSpec.acceptedResources.some((res) =>
        (supplierPlotsByRes.get(res) ?? []).some(
          (mp) => mp.id !== plot.id && canTransportGoodsBetweenPlots(state, mp, plot, ai.id).reachable
        )
      );

      const fuelLvl = building.fuelLevel ?? 50;
      if (hasReachableMine && fuelLvl >= 70 && building.emergencyMarketImport) {
        building.emergencyMarketImport = false;
      }

      if (!hasReachableMine && (fuelLvl < 45 || building.status.noFuel)) {
        ctx.starvedInputs.add(fuelSpec.primaryResource);
        tryAcquireInputViaB2B(ctx, fuelSpec.primaryResource, fuelSpec.consumptionPerTick, fuelSpec.acceptedResources);
        if (!building.emergencyMarketImport && !isClosedMp && hasExternalMarketAccess(state, plot, ai.id) && ai.cash > 45_000) {
          building.emergencyMarketImport = true;
        }
      }
      continue;
    }

    const inputEntries = Object.entries(def.inputs);
    if (inputEntries.length === 0) continue;

    let allInputsCovered = true;
    for (const [rKey, rawQty] of inputEntries) {
      const res = rKey as ResourceType;
      if (res === 'water' || res === 'electricity') continue;
      const qty = rawQty ?? 0;
      if (qty <= 0) continue;

      const buf = building.inputBuffers?.[res];
      const bufStored = buf?.stored ?? 0;
      const lowBuffer = Boolean(building.status.missingInputs) || bufStored < qty * 1.4;
      const hasReachableSupplier = (supplierPlotsByRes.get(res) ?? []).some(
        (sp) => sp.id !== plot.id && canTransportGoodsBetweenPlots(state, sp, plot, ai.id).reachable
      );

      if (lowBuffer || !hasReachableSupplier) {
        allInputsCovered = false;
        if (!hasReachableSupplier) ctx.starvedInputs.add(res);
        if (lowBuffer) {
          const boughtB2B = tryAcquireInputViaB2B(ctx, res, qty, [res]);
          if (!boughtB2B && !isClosedMp && building.status.missingInputs && ai.cash > ctx.cashReserve + 35_000) {
            buyMarketTopupIntoWarehouse(ctx, plot, res, Math.max(8, Math.ceil(qty * 4)));
          }
        }
      }
    }

    if (allInputsCovered && building.emergencyMarketImport) {
      building.emergencyMarketImport = false;
    } else if (
      !allInputsCovered &&
      !isClosedMp &&
      building.status.missingInputs &&
      !building.emergencyMarketImport &&
      hasExternalMarketAccess(state, plot, ai.id) &&
      ai.cash > ctx.cashReserve + 55_000
    ) {
      building.emergencyMarketImport = true;
    }
  }
}

function tryAcquireInputViaB2B(
  ctx: AITurnContext,
  primaryRes: ResourceType,
  qtyPerTick: number,
  accepted: ResourceType[]
): boolean {
  const { state, ai } = ctx;
  const alreadyContracted = state.contracts.some(
    (c) =>
      c.status === 'active' &&
      c.buyerId === ai.id &&
      accepted.includes(c.resource) &&
      c.transportMode !== 'blocked'
  );
  if (alreadyContracted) return true;

  const openSell = state.contracts.find(
    (c) =>
      c.status === 'open_listing' &&
      c.listingSide === 'sell' &&
      c.sellerId !== ai.id &&
      accepted.includes(c.resource) &&
      ai.cash >= c.pricePerUnit * c.quantityPerTick * 2 &&
      c.pricePerUnit <= getResourcePrice(state, c.resource) * 1.15
  );
  if (openSell && acceptB2BContract(state, ai, openSell.id).ok) {
    return true;
  }

  if (ctx.profile.tier >= 2 && state.contracts.length < 18 && ai.cash > ctx.cashReserve + 75_000) {
    for (const p of state.players) {
      if (p.id === ai.id || p.isEliminated) continue;
      if ((p.warehouseStockpile[primaryRes] ?? 0) >= qtyPerTick * 6) {
        const mkt = getResourcePrice(state, primaryRes);
        const res = proposeB2BContract(
          state,
          ai,
          p.id,
          primaryRes,
          Math.max(1, Number((qtyPerTick * 1.1).toFixed(1))),
          Math.round(mkt * 1.02),
          24,
          false
        );
        if (res.ok && res.contract?.status === 'active') return true;
      }
    }
  }
  return false;
}

function buyMarketTopupIntoWarehouse(ctx: AITurnContext, consumerPlot: Plot, res: ResourceType, qty: number): boolean {
  const { state, ai } = ctx;
  const def = RESOURCE_DEFINITIONS[res];
  if (!def || def.tradeable === false || qty <= 0) return false;
  const totalCost = Math.round(qty * getResourcePrice(state, res));
  if (ai.cash - totalCost < ctx.cashReserve) return false;

  const deliveryPlot =
    ctx.ownedBuildings.find(
      ({ building, plot }) =>
        (building.type === 'warehouse' || building.type === 'corporateHQ') &&
        canTransportGoodsBetweenPlots(state, plot, consumerPlot, ai.id).reachable
    )?.plot ?? consumerPlot;

  ai.cash -= totalCost;
  addPlotWarehouseStock(ai, deliveryPlot.id, res, qty);
  return true;
}

// ─── Step 3: Coherent Roads & Bridges (MinHeap Pathfinder) ───────────────────

interface PathHeapNode {
  plot: Plot;
  cost: number;
  waterSteps: number;
}

class MinPathHeap {
  private items: PathHeapNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: PathHeapNode): void {
    this.items.push(node);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      if (this.items[parentIdx].cost <= this.items[idx].cost) break;
      const tmp = this.items[parentIdx];
      this.items[parentIdx] = this.items[idx];
      this.items[idx] = tmp;
      idx = parentIdx;
    }
  }

  pop(): PathHeapNode | undefined {
    const n = this.items.length;
    if (n === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (n > 1) {
      this.items[0] = last;
      let idx = 0;
      const len = this.items.length;
      while (true) {
        let smallest = idx;
        const l = (idx << 1) + 1;
        const r = l + 1;
        if (l < len && this.items[l].cost < this.items[smallest].cost) smallest = l;
        if (r < len && this.items[r].cost < this.items[smallest].cost) smallest = r;
        if (smallest === idx) break;
        const tmp = this.items[idx];
        this.items[idx] = this.items[smallest];
        this.items[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

function findOptimalRoadPathFast(
  ctx: AITurnContext,
  targetPlot: Plot,
  allowWaterBridges: boolean,
  ownRoadsOnly = true
): Plot[] | null {
  const { state, ai, plotsByCoord } = ctx;
  const aiId = ai.id;

  const isAnchor = (p: Plot | undefined): boolean => {
    if (!p || (p.irradiatedTicks ?? 0) > 0) return false;
    const isHub = Boolean(
      p.building &&
        !p.building.destroyedRuins &&
        (p.building.type === 'corporateHQ' ||
          p.building.type === 'cargoPort' ||
          p.building.type === 'cargoAirport') &&
        (p.ownerId === aiId || (!ownRoadsOnly && p.ownerId && arePlayersAllied(state, p.ownerId, aiId)))
    );
    if (isHub) return true;
    if (!p.hasRoad) return false;
    if (ownRoadsOnly && p.ownerId && p.ownerId !== aiId) return false;
    if (!ownRoadsOnly && !isRoadPassableFor(p, aiId, state)) return false;
    return hasRoadAccess(state, p, aiId);
  };

  let anyAnchor = false;
  for (const p of ctx.ownedPlots) {
    if (isAnchor(p)) {
      anyAnchor = true;
      break;
    }
  }
  if (!anyAnchor) {
    for (const p of state.plots) {
      if (isAnchor(p)) {
        anyAnchor = true;
        break;
      }
    }
  }

  if (!anyAnchor) {
    return null;
  }

  const dist = new Map<string, number>();
  const parent = new Map<string, string | null>();
  const heap = new MinPathHeap();

  for (const [dx, dy] of ROAD_DIRS) {
    const nb = plotsByCoord.get(`${targetPlot.gridX + dx}_${targetPlot.gridY + dy}`);
    if (!nb || (nb.irradiatedTicks ?? 0) > 0) continue;
    const isWater = nb.terrain === 'water';
    if (isWater && (!allowWaterBridges || nb.hasRoad)) continue;
    if (isAnchor(nb)) {
      return [];
    }
    if (nb.building) continue;
    if (!isWater && nb.ownerId !== aiId && (nb.ownerId !== null || !nb.purchasable)) continue;
    const stepCost = isWater
      ? 5.0 + GAME_CONFIG.bridgeCost / 45_000
      : nb.ownerId === aiId
        ? 1.0
        : 2.2 + nb.price / 55_000;
    dist.set(nb.id, stepCost);
    parent.set(nb.id, null);
    heap.push({ plot: nb, cost: stepCost, waterSteps: isWater ? 1 : 0 });
  }

  let bestAnchorId: string | null = null;
  let bestAnchorCost = Infinity;

  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (cur.cost >= bestAnchorCost) break;
    if (cur.cost > (dist.get(cur.plot.id) ?? Infinity)) continue;

    for (const [dx, dy] of ROAD_DIRS) {
      const nb = plotsByCoord.get(`${cur.plot.gridX + dx}_${cur.plot.gridY + dy}`);
      if (!nb || (nb.irradiatedTicks ?? 0) > 0) continue;

      if (isAnchor(nb)) {
        if (cur.cost < bestAnchorCost) {
          bestAnchorCost = cur.cost;
          bestAnchorId = cur.plot.id;
        }
        continue;
      }

      const isWater = nb.terrain === 'water';
      const nextWaterSteps = cur.waterSteps + (isWater ? 1 : 0);
      if (isWater && (!allowWaterBridges || nb.hasRoad || nextWaterSteps > 3)) continue;
      if (nb.building) continue;
      if (!isWater && nb.ownerId !== aiId && (nb.ownerId !== null || !nb.purchasable)) continue;

      const stepCost = isWater
        ? 5.0 + GAME_CONFIG.bridgeCost / 45_000
        : nb.ownerId === aiId
          ? 1.0
          : 2.2 + nb.price / 55_000;
      const nextCost = cur.cost + stepCost;
      if (nextCost > 40) continue;
      if (nextCost < (dist.get(nb.id) ?? Infinity)) {
        dist.set(nb.id, nextCost);
        parent.set(nb.id, cur.plot.id);
        heap.push({ plot: nb, cost: nextCost, waterSteps: nextWaterSteps });
      }
    }
  }

  if (bestAnchorId) {
    const chain: Plot[] = [];
    let curId: string | null = bestAnchorId;
    while (curId !== null) {
      const p = ctx.plotsById.get(curId);
      if (p) chain.unshift(p);
      curId = parent.get(curId) ?? null;
    }
    return chain;
  }

  return null;
}

function getRoadConnectionPlan(
  ctx: AITurnContext,
  targetPlot: Plot,
  maxNewSegments = 3
): { reachable: boolean; chain: Plot[]; estimatedCost: number } {
  if (hasSelfRoadAccess(ctx, targetPlot)) {
    return { reachable: true, chain: [], estimatedCost: 0 };
  }
  const chain =
    findOptimalRoadPathFast(ctx, targetPlot, false, true) ??
    findOptimalRoadPathFast(ctx, targetPlot, false, false);
  if (chain === null || chain.length > maxNewSegments) {
    return { reachable: false, chain: [], estimatedCost: Infinity };
  }
  let ownedCount = ctx.ownedPlots.length;
  let estimatedCost = 0;
  for (const sp of chain) {
    if (sp.hasRoad) continue;
    estimatedCost += getRoadBuildCostForPlot(ctx.state, ctx.ai, sp, 'local');
    if (sp.ownerId === null) {
      estimatedCost += getPlotPurchasePrice(sp, ownedCount);
      ownedCount++;
    }
  }
  return { reachable: true, chain, estimatedCost };
}

function tryBridgeSeparatedClusters(ctx: AITurnContext, allowDeficitRescue: boolean): boolean {
  const { state, ai, plotsByCoord, clusters } = ctx;
  const minCashForOneBridge = allowDeficitRescue
    ? GAME_CONFIG.bridgeCost + 25_000
    : ctx.cashReserve + GAME_CONFIG.bridgeCost + 55_000;
  if (ai.cash < minCashForOneBridge) return false;

  const ownedCids = new Set<number>();
  for (const op of ctx.ownedPlots) {
    const cid = clusters.clusterByPlotId.get(op.id) ?? 0;
    if (cid > 0) ownedCids.add(cid);
  }
  if (!allowDeficitRescue && ownedCids.size < 2) return false;

  for (const requireOwnedTarget of [true, false]) {
    if (!requireOwnedTarget && !allowDeficitRescue) break;
    for (const op of ctx.ownedPlots) {
      const c1 = clusters.clusterByPlotId.get(op.id) ?? 0;
      if (c1 === 0) continue;
      for (const [dx, dy] of ROAD_DIRS) {
        const w1 = plotsByCoord.get(`${op.gridX + dx}_${op.gridY + dy}`);
        if (!w1 || w1.hasRoad || (w1.irradiatedTicks ?? 0) > 0) continue;
        const b1 = plotsByCoord.get(`${op.gridX + dx * 2}_${op.gridY + dy * 2}`);
        if (w1.terrain === 'water') {
          if (b1 && b1.terrain !== 'water') {
            const c2 = clusters.clusterByPlotId.get(b1.id) ?? 0;
            const valid = c2 > 0 && c2 !== c1 && (requireOwnedTarget ? ownedCids.has(c2) : ownedCids.has(c2) || b1.terrain === 'urban');
            if (valid && buildPlayerRoadOnPlot(state, ai, w1, 'bridge').ok) {
              refreshOwnedSlice(ctx, true);
              return true;
            }
          } else if (b1 && b1.terrain === 'water' && !b1.hasRoad && (b1.irradiatedTicks ?? 0) <= 0) {
            const b2 = plotsByCoord.get(`${op.gridX + dx * 3}_${op.gridY + dy * 3}`);
            const c2 = b2 ? clusters.clusterByPlotId.get(b2.id) ?? 0 : 0;
            const valid = c2 > 0 && c2 !== c1 && (requireOwnedTarget ? ownedCids.has(c2) : ownedCids.has(c2) || b2?.terrain === 'urban');
            const minCashTwo = allowDeficitRescue
              ? GAME_CONFIG.bridgeCost * 2 + 25_000
              : ctx.cashReserve + GAME_CONFIG.bridgeCost * 2 + 55_000;
            if (valid && ai.cash >= minCashTwo && buildPlayerRoadOnPlot(state, ai, w1, 'bridge').ok) {
              buildPlayerRoadOnPlot(state, ai, b1, 'bridge');
              refreshOwnedSlice(ctx, true);
              return true;
            }
          }
        } else if (ownedCids.size >= 2 && !w1.building && (w1.ownerId === ai.id || (w1.ownerId === null && w1.purchasable)) && b1 && b1.terrain !== 'water') {
          const c2 = clusters.clusterByPlotId.get(b1.id) ?? 0;
          if (c2 > 0 && c2 !== c1 && ownedCids.has(c2)) {
            const rCost = getRoadBuildCostForPlot(state, ai, w1, 'local');
            const pCost = w1.ownerId === null ? getPlotPurchasePrice(w1, ctx.ownedPlots.length) : 0;
            if (ai.cash >= rCost + pCost + (allowDeficitRescue ? 25_000 : ctx.cashReserve + 40_000)) {
              if (w1.ownerId === null) buyPlotForPlayer(state, ai, w1);
              if (w1.ownerId === ai.id && buildPlayerRoadOnPlot(state, ai, w1, 'local').ok) {
                refreshOwnedSlice(ctx, true);
                return true;
              }
            }
          }
        }
      }
    }
  }
  return false;
}

function ensureRoadAndBridgeConnectivity(ctx: AITurnContext, isPriorityPass: boolean): void {
  const { state, ai, profile } = ctx;
  const disconnected = ctx.ownedBuildings
    .filter(({ plot, building }) => !isRoadExemptBuilding(building.type) && !hasRoadAccess(state, plot, ai.id))
    .map((e) => e.plot);

  if (disconnected.length > 0) {
    disconnected.sort((a, b) => {
      const uA = isUtilityBuilding(a.building!.type) ? 2 : a.building!.category === 'mining' ? 1 : 0;
      const uB = isUtilityBuilding(b.building!.type) ? 2 : b.building!.category === 'mining' ? 1 : 0;
      return uB - uA;
    });

    let segmentsBuilt = 0;
    let unownedPlotsBought = 0;
    const allowWaterBridges = ai.cash > (isPriorityPass ? 95_000 : ctx.cashReserve + 280_000);
    const roadReserve = isPriorityPass ? 12_000 : ctx.ownedBuildings.length <= 3 ? 140_000 : ctx.cashReserve * 0.55;

    for (const target of disconnected.slice(0, 2)) {
      if (segmentsBuilt >= 5) break;
      let path = findOptimalRoadPathFast(ctx, target, allowWaterBridges, true);
      if (!path || path.length === 0) {
        path = findOptimalRoadPathFast(ctx, target, allowWaterBridges, false);
      }
      if (!path || path.length === 0) continue;

      let simOwned = ctx.ownedPlots.length;
      let unownedInPath = 0;
      let estCost = 0;
      for (const sp of path) {
        if (sp.hasRoad) continue;
        const isBr = sp.terrain === 'water';
        estCost += getRoadBuildCostForPlot(state, ai, sp, isBr ? 'bridge' : 'local');
        if (!isBr && sp.ownerId === null) {
          estCost += getPlotPurchasePrice(sp, simOwned);
          simOwned++;
          unownedInPath++;
        }
      }
      if (unownedInPath > 5 || unownedPlotsBought + unownedInPath > 5) continue;
      if (ai.cash - estCost < roadReserve) continue;

      // Buduj w kolejności od spójnej kotwicy ku celowi (odwróć ścieżkę), aby nigdy nie zostawić izolowanego kawałka na końcu!
      const orderedPath = [...path].reverse();
      for (const stepPlot of orderedPath) {
        if (segmentsBuilt >= 5) break;
        if (stepPlot.hasRoad) continue;
        const isBridgeStep = stepPlot.terrain === 'water';
        const roadClass: 'local' | 'highway' | 'bridge' = isBridgeStep ? 'bridge' : 'local';
        const roadCost = getRoadBuildCostForPlot(state, ai, stepPlot, roadClass);
        const buyCost = !isBridgeStep && stepPlot.ownerId === null ? getPlotPurchasePrice(stepPlot, ctx.ownedPlots.length) : 0;
        if (ai.cash - (roadCost + buyCost) < roadReserve) break;

        if (!isBridgeStep && stepPlot.ownerId === null) {
          if (!buyPlotForPlayer(state, ai, stepPlot).ok) break;
          unownedPlotsBought++;
        }
        const built = buildPlayerRoadOnPlot(state, ai, stepPlot, roadClass);
        if (!built.ok) break;
        segmentsBuilt++;
      }
    }
    if (segmentsBuilt > 0) {
      refreshOwnedSlice(ctx, true);
      return;
    }
  }

  if (isPriorityPass) return;

  if (tryBridgeSeparatedClusters(ctx, false)) return;

  const profitGenCount = ctx.ownedBuildings.filter(
    (e) => !isUtilityBuilding(e.building.type) && e.building.type !== 'corporateHQ' && e.building.type !== 'warehouse'
  ).length;
  if (profitGenCount >= 2 && profile.tier >= 3 && ai.cash > ctx.cashReserve + 550_000) {
    const upgradeRoad = ctx.ownedPlots.find(
      (p) =>
        p.hasRoad &&
        p.roadType === 'local' &&
        hasRoadAccess(state, p, ai.id) &&
        ctx.ownedBuildings.some(
          ({ plot: bPlot, building }) =>
            (building.category === 'mining' || building.category === 'processing') &&
            Math.hypot(bPlot.gridX - p.gridX, bPlot.gridY - p.gridY) <= 2.5
        )
    );
    if (upgradeRoad && buildPlayerRoadOnPlot(state, ai, upgradeRoad, 'highway').ok) {
      upgradeRoad.tollRate = profile.tier >= 4 ? 'high' : 'standard';
    }
  }
}

// ─── Step 4: Anti-Spam Utilities (Demand-Driven, Cheap Land Only!) ───────────

function hasActiveUtilityDeficit(util: UtilityBalanceReport): boolean {
  const clusters = util.clusters ?? [];
  return (
    util.electricityNet < -1 ||
    util.waterNet < -1 ||
    util.sewageNet < -8 ||
    util.wasteNet < -8 ||
    clusters.some(
      (c) => c.electricityNet < 0 || c.waterNet < 0 || c.sewageNet < -8 || c.wasteNet < -8
    )
  );
}

function hasSelfRoadAccess(ctx: AITurnContext, p: Plot): boolean {
  if ((p.irradiatedTicks ?? 0) > 0) return false;
  if (!hasRoadAccess(ctx.state, p, ctx.ai.id)) return false;
  if (p.hasRoad && (!p.ownerId || p.ownerId === ctx.ai.id)) return true;
  for (const [dx, dy] of ROAD_DIRS) {
    const nb = ctx.plotsByCoord.get(`${p.gridX + dx}_${p.gridY + dy}`);
    if (!nb || (nb.irradiatedTicks ?? 0) > 0) continue;
    if (nb.hasRoad && hasRoadAccess(ctx.state, nb, ctx.ai.id) && (!nb.ownerId || nb.ownerId === ctx.ai.id || arePlayersAllied(ctx.state, nb.ownerId, ctx.ai.id))) {
      return true;
    }
    if (nb.building && !nb.building.destroyedRuins && nb.building.type === 'corporateHQ' && nb.ownerId === ctx.ai.id) {
      return true;
    }
  }
  return false;
}

function plotTouchesClusterSet(ctx: AITurnContext, p: Plot, set: Set<number>): boolean {
  if (set.size === 0) return false;
  const dCid = ctx.clusters.clusterByPlotId.get(p.id) ?? 0;
  if (dCid > 0 && set.has(dCid)) return true;
  for (const [dx, dy] of ROAD_DIRS) {
    const nb = ctx.plotsByCoord.get(`${p.gridX + dx}_${p.gridY + dy}`);
    if (nb && set.has(ctx.clusters.clusterByPlotId.get(nb.id) ?? 0)) return true;
  }
  return false;
}

function connectPlotWithRoadPath(ctx: AITurnContext, plot: Plot, maxReserveFloor: number): void {
  if (hasSelfRoadAccess(ctx, plot)) return;
  const rPath =
    findOptimalRoadPathFast(ctx, plot, false, true) ??
    findOptimalRoadPathFast(ctx, plot, false, false);
  if (!rPath || rPath.length === 0) return;
  // Buduj od strony istniejącej spójnej sieci ku nowej działce
  const ordered = [...rPath].reverse().slice(0, 6);
  for (const stepPlot of ordered) {
    if (stepPlot.hasRoad || stepPlot.terrain === 'water') continue;
    const roadCost = getRoadBuildCostForPlot(ctx.state, ctx.ai, stepPlot, 'local');
    const buyCost = stepPlot.ownerId === null ? getPlotPurchasePrice(stepPlot, ctx.ownedPlots.length) : 0;
    if (ctx.ai.cash - (roadCost + buyCost) < maxReserveFloor) break;
    if (stepPlot.ownerId === null && !buyPlotForPlayer(ctx.state, ctx.ai, stepPlot).ok) break;
    buildPlayerRoadOnPlot(ctx.state, ctx.ai, stepPlot, 'local');
    refreshOwnedSlice(ctx, false);
  }
}

function tryBuildSingleUtilityForKind(
  ctx: AITurnContext,
  kind: 'elec' | 'water' | 'sewage' | 'waste',
  targetClusters: Set<number>,
  reserveCash: number,
  expectedNeedMW = 30
): boolean {
  const { state, ai, profile, util } = ctx;
  const isEco = ai.archetype === 'eco_innovator' || state.government?.currentGov === 'ecological';
  const hasOwnCoal = (ctx.producedRes.get('coal') ?? 0) >= 6 || (ai.warehouseStockpile.coal ?? 0) >= 24;
  const hasOwnOilFuel =
    (ctx.producedRes.get('oil') ?? 0) >= 4 ||
    (ctx.producedRes.get('fuel') ?? 0) >= 3.5 ||
    (ai.warehouseStockpile.fuel ?? 0) >= 16;
  const hasOwnUranium = (ctx.producedRes.get('uranium') ?? 0) >= 2.2;

  const windCount = ctx.ownedBuildings.filter((e) => e.building.type === 'windFarm').length;
  const solarCount = ctx.ownedBuildings.filter((e) => e.building.type === 'solarFarm').length;
  const renewableCount = ctx.ownedBuildings.filter((e) => e.building.type === 'renewableFarm').length;
  const smallRenewablesTotal = windCount + solarCount + renewableCount;
  const waterPlantCount = ctx.ownedBuildings.filter((e) => e.building.type === 'waterPlant').length;
  const waterTreatCount = ctx.ownedBuildings.filter((e) => e.building.type === 'waterTreatmentPlant').length;
  const profitGenCount = ctx.ownedBuildings.filter(
    (e) => !isUtilityBuilding(e.building.type) && e.building.type !== 'corporateHQ' && e.building.type !== 'warehouse'
  ).length;

  const allowSmallRenewable =
    smallRenewablesTotal < (ai.corporationLevel >= 2 ? 2 : 3);

  const isGreenScenario = state.settings.scenarioId === 'green_transition';
  const elecCandidates: BuildingType[] = [];
  if (expectedNeedMW >= 45 || !allowSmallRenewable) {
    if (profile.tier >= 4 && hasOwnUranium && util.waterNet > 45) elecCandidates.push('nuclearPowerPlant');
    if (hasOwnCoal && !isEco && !isGreenScenario && !state.greenTransitionEntered) elecCandidates.push('coalPowerPlant');
    if (hasOwnOilFuel && !isGreenScenario) elecCandidates.push('gasPowerPlant');
    elecCandidates.push('geothermalPlant', 'hydroPowerPlant');
  } else {
    if (hasOwnCoal && !isEco && !isGreenScenario && !state.greenTransitionEntered) elecCandidates.push('coalPowerPlant');
    if (hasOwnOilFuel && !isGreenScenario) elecCandidates.push('gasPowerPlant');
  }
  if (allowSmallRenewable || isGreenScenario || elecCandidates.length === 0) {
    elecCandidates.push(...(windCount <= solarCount ? (['windFarm', 'solarFarm'] as BuildingType[]) : (['solarFarm', 'windFarm'] as BuildingType[])));
  }
  if (expectedNeedMW < 45) elecCandidates.push('geothermalPlant');
  if (!isEco && !isGreenScenario && !state.greenTransitionEntered && util.wasteNet < -10 && profitGenCount >= 2 && ai.cashFlowPerMin > 160_000) {
    elecCandidates.push('wasteIncinerator');
  }
  if (allowSmallRenewable || isGreenScenario) elecCandidates.push('renewableFarm');
  elecCandidates.push('hydroPowerPlant');

  const elecHeadroomMW = util.electricityProduced - util.electricityConsumed;
  const waterCandidates: BuildingType[] = [];
  if (
    ai.corporationLevel >= 5 &&
    ai.globalTech['mod_desalination']?.status === 'done' &&
    elecHeadroomMW >= 180
  ) {
    waterCandidates.push('desalinationPlant');
  }
  if (
    ai.corporationLevel >= 3 &&
    ai.globalTech['mod_water_works']?.status === 'done' &&
    elecHeadroomMW >= 55
  ) {
    waterCandidates.push('waterTreatmentPlant');
  }
  if (util.sewageNet < -4 && ai.corporationLevel >= 4) waterCandidates.push('closedLoopSewagePlant');
  if (waterPlantCount < (ai.corporationLevel >= 3 ? 2 : 3) || waterTreatCount === 0) {
    waterCandidates.push('waterPlant');
  }
  waterCandidates.push('bioSewagePlant');
  if (!waterCandidates.includes('waterPlant')) waterCandidates.push('waterPlant');

  const sewageCandidates: BuildingType[] = [];
  if (ai.corporationLevel >= 4) sewageCandidates.push('closedLoopSewagePlant');
  if (ai.corporationLevel >= 2) sewageCandidates.push('bioSewagePlant');
  sewageCandidates.push('sewagePlant');

  const wasteCandidates: BuildingType[] = [];
  if (ai.corporationLevel >= 4) wasteCandidates.push('plasmaGasificationPlant');
  if (ai.corporationLevel >= 3 || isGreenScenario) wasteCandidates.push('recyclingPlant');
  wasteCandidates.push('wasteLandfill');
  if (!isEco && !isGreenScenario && !state.greenTransitionEntered && profitGenCount >= 2 && ai.cashFlowPerMin > 160_000) {
    wasteCandidates.push('wasteIncinerator');
  }

  const candidateMap: Record<'elec' | 'water' | 'sewage' | 'waste', BuildingType[]> = {
    elec: elecCandidates,
    water: waterCandidates,
    sewage: sewageCandidates,
    waste: wasteCandidates,
  };

  const ownedClusterIds = targetClusters.size > 0 ? targetClusters : getOwnedClusterIds(ctx);

  const rankUtilityPlot = (p: Plot, bType: BuildingType): number => {
    let s = 0;
    const def = BUILDING_DEFINITIONS[bType];
    if (plotTouchesClusterSet(ctx, p, ownedClusterIds)) s += 420;
    const minDist = getMinOwnedDistance(ctx, p);
    s -= minDist * 60;
    if (hasSelfRoadAccess(ctx, p)) s += 160;
    else if (hasRoadAccess(state, p, ai.id)) s += 30;
    else if (p.distanceToRoad <= 1) s += 40;
    else s -= 180;
    // Nigdy nie marnuj drogich miejskich działek (urban) pod elektrownie/oczyszczalnie/wysypiska!
    if (p.terrain === 'urban') s -= 280;
    else if (p.terrain === 'grass' || p.terrain === 'desert' || p.terrain === 'forest') s += 45;
    if (
      (bType === 'waterPlant' || bType === 'waterTreatmentPlant' || bType === 'desalinationPlant') &&
      (p.terrain === 'coastal' || p.hasWater)
    ) {
      s += bType === 'desalinationPlant' ? 85 : 55;
    }
    if ((bType === 'wasteLandfill' || bType === 'wasteIncinerator') && hasNearbySensitiveCoord(ctx.sensitiveCoords, p)) s -= 180;
    if (def.requiredTerrain.includes(p.terrain)) s += 10;
    return s;
  };

  for (const pass of [0, 1, 2] as const) {
    for (const bType of candidateMap[kind]) {
      const def = BUILDING_DEFINITIONS[bType];
      if (!def || def.requiredCorpLevel > ai.corporationLevel) continue;
      if (state.settings.weeklyBannedBuildings?.includes(bType)) continue;
      if (state.settings.scenarioId === 'green_transition' && state.greenTransitionEntered && bType === 'wasteIncinerator') continue;

      const buildCost = getBuildingConstructionCost(bType, state, ai);
      if (ai.cash - buildCost < reserveCash) continue;

      const rankedEmpty = [...ctx.emptyOwned]
        .filter((p) => {
          const roadOk = hasSelfRoadAccess(ctx, p);
          if (pass === 0) {
            if (!roadOk) return false;
            if (targetClusters.size > 0) return plotTouchesClusterSet(ctx, p, targetClusters);
            return ownedClusterIds.size === 0 || plotTouchesClusterSet(ctx, p, ownedClusterIds) || getMinOwnedDistance(ctx, p) <= 2;
          }
          if (pass === 1) {
            if (getMinOwnedDistance(ctx, p) > 4) return false;
            return getRoadConnectionPlan(ctx, p, 2).reachable;
          }
          return roadOk ? getMinOwnedDistance(ctx, p) <= 7 : getMinOwnedDistance(ctx, p) <= 5 && getRoadConnectionPlan(ctx, p, 3).reachable;
        })
        .sort((a, b) => rankUtilityPlot(b, bType) - rankUtilityPlot(a, bType));
      for (const plot of rankedEmpty) {
        if (def.requirements?.requiredGlobalTech && ai.globalTech[def.requirements.requiredGlobalTech]?.status !== 'done') {
          break;
        }
        if (
          def.requirements?.requiresAdjacentWaterTile &&
          plot.terrain !== 'coastal' &&
          !ROAD_DIRS.some(([dx, dy]) => ctx.plotsByCoord.get(`${plot.gridX + dx}_${plot.gridY + dy}`)?.terrain === 'water')
        ) {
          continue;
        }
        if (!isRoadExemptBuilding(bType) && !hasSelfRoadAccess(ctx, plot)) {
          connectPlotWithRoadPath(ctx, plot, 0);
        }
        if (!checkBuildingRequirements(ai, plot, bType, state).ok) continue;
        if ((isRoadExemptBuilding(bType) || hasSelfRoadAccess(ctx, plot)) && constructBuildingOnPlot(state, ai, plot, bType).ok) {
          refreshOwnedSlice(ctx, true);
          return true;
        }
      }

      const maxUtilityPlotsCap = reserveCash <= 30_000 ? profile.maxPlotsBase + 6 : profile.maxPlotsBase + 3;
      if (ctx.ownedPlots.length < maxUtilityPlotsCap) {
        const ownedCount = ctx.ownedPlots.length;
        const maxBuyDist = pass === 0 ? 4 : pass === 1 ? 4 : 6;
        const buyPool = state.plots
          .filter((p) => {
            if (!p.purchasable || p.ownerId !== null || p.terrain === 'water' || (p.irradiatedTicks ?? 0) > 0) return false;
            if (!def.requiredTerrain.includes(p.terrain)) return false;
            if (
              def.requirements?.requiresAdjacentWaterTile &&
              p.terrain !== 'coastal' &&
              !ROAD_DIRS.some(([dx, dy]) => ctx.plotsByCoord.get(`${p.gridX + dx}_${p.gridY + dy}`)?.terrain === 'water')
            ) {
              return false;
            }
            const d = getMinOwnedDistance(ctx, p);
            if (ctx.ownedPlots.length > 0 && d > maxBuyDist) return false;
            const roadOk = hasSelfRoadAccess(ctx, p);
            if (pass === 0) {
              if (!roadOk) return false;
              if (targetClusters.size > 0 && !plotTouchesClusterSet(ctx, p, targetClusters)) return false;
              if (ownedClusterIds.size > 0 && !plotTouchesClusterSet(ctx, p, ownedClusterIds) && d > 2) return false;
            } else if (pass === 1) {
              if (targetClusters.size > 0 && !plotTouchesClusterSet(ctx, p, targetClusters) && d > 3) return false;
            }
            const approxRoadExtra = roadOk ? 0 : Math.min(2, p.distanceToRoad) * 90_000;
            return ai.cash >= getPlotPurchasePrice(p, ownedCount) + buildCost + approxRoadExtra + reserveCash;
          })
          .sort(
            (a, b) =>
              rankUtilityPlot(b, bType) -
              (getPlotPurchasePrice(b, ownedCount) + (hasSelfRoadAccess(ctx, b) ? 0 : Math.min(2, b.distanceToRoad) * 95_000)) / 2_000 -
              (rankUtilityPlot(a, bType) -
                (getPlotPurchasePrice(a, ownedCount) + (hasSelfRoadAccess(ctx, a) ? 0 : Math.min(2, a.distanceToRoad) * 95_000)) / 2_000)
          );

        for (const buyCand of buyPool.slice(0, 12)) {
          const plan = getRoadConnectionPlan(ctx, buyCand, pass === 0 ? 0 : pass === 1 ? 2 : 3);
          if (!plan.reachable) continue;
          const totalBuyAndRoad = getPlotPurchasePrice(buyCand, ownedCount) + buildCost + plan.estimatedCost;
          if (ai.cash < totalBuyAndRoad + reserveCash) continue;
          if (buyPlotForPlayer(state, ai, buyCand).ok) {
            if (!isRoadExemptBuilding(bType) && !hasSelfRoadAccess(ctx, buyCand)) {
              connectPlotWithRoadPath(ctx, buyCand, 0);
            }
            if (
              checkBuildingRequirements(ai, buyCand, bType, state).ok &&
              (isRoadExemptBuilding(bType) || hasSelfRoadAccess(ctx, buyCand)) &&
              constructBuildingOnPlot(state, ai, buyCand, bType).ok
            ) {
              refreshOwnedSlice(ctx, true);
              return true;
            }
            refreshOwnedSlice(ctx, false);
          }
        }

        // Fallback awaryjny: buduj przy drodze spójnej (wyłącznie gdy roadStep bezpośrednio styka się ze spójną siecią drogową lub HQ!)
        if (pass === 2 && ownedClusterIds.size > 0) {
          for (const utilPlot of buyPool.slice(0, 12)) {
            let roadStep: Plot | null = null;
            for (const [dx, dy] of ROAD_DIRS) {
              const nb = ctx.plotsByCoord.get(`${utilPlot.gridX + dx}_${utilPlot.gridY + dy}`);
              if (!nb || nb.building || nb.terrain === 'water' || (nb.irradiatedTicks ?? 0) > 0) continue;
              const isOwnedValid = nb.ownerId === ai.id && !nb.building;
              const isFreeValid = nb.ownerId === null && nb.purchasable;
              if (!isOwnedValid && !isFreeValid) continue;
              if (hasSelfRoadAccess(ctx, nb)) {
                roadStep = nb;
                break;
              }
            }
            if (!roadStep) continue;
            const pUtil = getPlotPurchasePrice(utilPlot, ctx.ownedPlots.length);
            const pRoad = roadStep.ownerId === null ? getPlotPurchasePrice(roadStep, ctx.ownedPlots.length + 1) : 0;
            const rCost = roadStep.hasRoad ? 0 : getRoadBuildCostForPlot(state, ai, roadStep, 'local');
            if (ai.cash < pUtil + pRoad + rCost + buildCost + reserveCash) continue;
            if (roadStep.ownerId === null && !buyPlotForPlayer(state, ai, roadStep).ok) continue;
            if (!roadStep.hasRoad && !buildPlayerRoadOnPlot(state, ai, roadStep, 'local').ok) continue;
            if (!hasSelfRoadAccess(ctx, utilPlot)) continue;
            if (buyPlotForPlayer(state, ai, utilPlot).ok) {
              if (
                checkBuildingRequirements(ai, utilPlot, bType, state).ok &&
                constructBuildingOnPlot(state, ai, utilPlot, bType).ok
              ) {
                refreshOwnedSlice(ctx, true);
                return true;
              }
            }
            refreshOwnedSlice(ctx, true);
          }
        }
      }
    }
  }

  return false;
}

function ensureUtilitiesWithoutSpam(ctx: AITurnContext): boolean {
  const { state, ai, profile, util } = ctx;
  const clusterSummaries = util.clusters ?? [];

  for (const { building } of ctx.ownedBuildings) {
    if (!isUtilityBuilding(building.type)) continue;
    if (building.damagePercent > 10 && ai.cash > 18_000) {
      repairBuilding(building, ai);
    }
    if (building.workers < building.maxWorkers && ai.cash > 15_000) {
      hireWorkersForBuilding(building, ai, Math.min(6, building.maxWorkers - building.workers));
    }
  }

  if (
    util.electricityConsumed === 0 &&
    util.waterConsumed === 0 &&
    util.sewageProduced === 0 &&
    util.wasteProduced === 0
  ) {
    return false;
  }

  const elecDeficitClusters = new Set(clusterSummaries.filter((c) => c.clusterId > 0 && c.electricityNet < 0).map((c) => c.clusterId));
  const waterDeficitClusters = new Set(clusterSummaries.filter((c) => c.clusterId > 0 && c.waterNet < 0 && c.electricityCoverageRatio >= 0.4).map((c) => c.clusterId));
  const sewageDeficitClusters = new Set(clusterSummaries.filter((c) => c.clusterId > 0 && c.sewageNet < -8).map((c) => c.clusterId));
  const wasteDeficitClusters = new Set(clusterSummaries.filter((c) => c.clusterId > 0 && c.wasteNet < -8).map((c) => c.clusterId));

  // Zapas bezpieczeństwa TYLKO w pobliżu zera lub na minusie — bez sztucznego pompowania przy starcie!
  const profitGenCount = ctx.ownedBuildings.filter(
    (e) => !isUtilityBuilding(e.building.type) && e.building.type !== 'corporateHQ' && e.building.type !== 'warehouse'
  ).length;
  const elecBuffer = profitGenCount >= 1 && util.electricityConsumed > 0 ? Math.min(14, Math.max(2, Math.round(util.electricityConsumed * profile.utilitySafetyPct))) : 0;
  const waterBuffer = profitGenCount >= 1 && util.waterConsumed > 0 ? Math.min(8, Math.max(1, Math.round(util.waterConsumed * profile.utilitySafetyPct))) : 0;
  const sewageTrigger = profitGenCount >= 1 ? -8 : -14;
  const wasteTrigger = profitGenCount >= 1 ? -8 : -14;

  const waterCount = ctx.ownedBuildings.filter(
    (e) =>
      e.building.type === 'waterPlant' ||
      e.building.type === 'waterTreatmentPlant' ||
      e.building.type === 'desalinationPlant' ||
      e.building.type === 'closedLoopSewagePlant'
  ).length;
  const sewageCount = ctx.ownedBuildings.filter(
    (e) => e.building.type === 'sewagePlant' || e.building.type === 'bioSewagePlant' || e.building.type === 'closedLoopSewagePlant'
  ).length;
  const wasteCount = ctx.ownedBuildings.filter(
    (e) => e.building.type === 'wasteLandfill' || e.building.type === 'wasteIncinerator' || e.building.type === 'recyclingPlant' || e.building.type === 'plasmaGasificationPlant'
  ).length;

  // Zlicz realną moc nominalną i braki kadr/dróg w obiektach mediów
  let powerCount = 0;
  let hasUnstaffedPowerPlant = false;
  let waterNameplate = 0;
  let hasUnstaffedWaterPlant = false;
  let sewageNameplate = 0;
  let hasUnstaffedSewagePlant = false;
  let wasteNameplate = 0;
  let hasUnstaffedWastePlant = false;
  for (const { building } of ctx.ownedBuildings) {
    const def = BUILDING_DEFINITIONS[building.type];
    if (def.electricityUsage < 0) {
      powerCount++;
      if (building.workers < building.maxWorkers || building.status.noRoadLink || building.status.noFuel) {
        hasUnstaffedPowerPlant = true;
      }
    }
    if (def.waterUsage < 0) {
      waterNameplate += Math.abs(def.waterUsage);
      if (building.efficiency < 80 || building.workers < building.maxWorkers || building.status.noRoadLink) {
        hasUnstaffedWaterPlant = true;
      }
    }
    if ((def.sewageUsage ?? 0) < 0) {
      sewageNameplate += Math.abs(def.sewageUsage ?? 0);
      if (building.efficiency < 75 || building.workers < building.maxWorkers || building.status.noRoadLink) {
        hasUnstaffedSewagePlant = true;
      }
    }
    if ((def.wasteUsage ?? 0) < 0) {
      wasteNameplate += Math.abs(def.wasteUsage ?? 0);
      if (building.efficiency < 75 || building.workers < building.maxWorkers || building.status.noRoadLink) {
        hasUnstaffedWastePlant = true;
      }
    }
  }
  const hasCompletelyUnpoweredCluster = clusterSummaries.some((c) => c.clusterId > 0 && c.electricityProduced === 0 && c.electricityConsumed > 0);
  const hasUnderpoweredPower =
    powerCount >= 1 &&
    !hasCompletelyUnpoweredCluster &&
    util.electricityCoverageRatio >= 0.72 &&
    hasUnstaffedPowerPlant;
  const hasUnwateredCluster = clusterSummaries.some((c) => c.clusterId > 0 && c.waterProduced === 0 && c.waterConsumed > 0);
  const hasUnsewagedCluster = clusterSummaries.some((c) => c.clusterId > 0 && c.sewageTreated === 0 && c.sewageProduced > 0);
  const hasUnwastedCluster = clusterSummaries.some((c) => c.clusterId > 0 && c.wasteProcessed === 0 && c.wasteProduced > 0);
  const hasUnderpoweredWater =
    waterCount > 0 &&
    !hasUnwateredCluster &&
    (waterNameplate >= util.waterConsumed + 6 || hasUnstaffedWaterPlant);
  const hasUnderpoweredSewage =
    sewageCount > 0 &&
    !hasUnsewagedCluster &&
    (sewageNameplate >= util.sewageProduced + 8 || hasUnstaffedSewagePlant);
  const hasUnderpoweredWaste =
    wasteCount > 0 &&
    !hasUnwastedCluster &&
    (wasteNameplate >= util.wasteProduced + 8 || hasUnstaffedWastePlant);

  const needElec = hasCompletelyUnpoweredCluster || (!hasUnderpoweredPower && (elecDeficitClusters.size > 0 || (util.electricityConsumed > 0 && util.electricityNet <= elecBuffer)));
  const needWater = !hasUnderpoweredWater && (waterCount === 0 || util.electricityCoverageRatio >= 0.5) &&
    (waterDeficitClusters.size > 0 || (util.waterConsumed > 0 && util.waterNet <= waterBuffer));
  const needSewage = !hasUnderpoweredSewage &&
    (sewageDeficitClusters.size > 0 || (util.sewageProduced > 0 && util.sewageNet <= sewageTrigger));
  const needWaste = !hasUnderpoweredWaste &&
    (wasteDeficitClusters.size > 0 || (util.wasteProduced > 0 && util.wasteNet <= wasteTrigger));

  if (!needElec && !needWater && !needSewage && !needWaste) {
    return false;
  }

  const hasNegativeDeficit = hasActiveUtilityDeficit(util);

  const utilityKindsNeeded: ('elec' | 'water' | 'waste' | 'sewage')[] = [];
  if (needElec && (util.electricityCoverageRatio < 0.78 || util.electricityNet < -10)) utilityKindsNeeded.push('elec');
  if (needWater && (util.waterCoverageRatio < 0.85 || util.waterNet < -1)) utilityKindsNeeded.push('water');
  if (needElec && !utilityKindsNeeded.includes('elec')) utilityKindsNeeded.push('elec');
  if (needWater && !utilityKindsNeeded.includes('water')) utilityKindsNeeded.push('water');
  if (needSewage) utilityKindsNeeded.push('sewage');
  if (needWaste) utilityKindsNeeded.push('waste');

  // Najpierw sprawdź ulepszenia obecnych stacji mediów (zamiast spamowania nowych wiatraków/małych pomp!)
  let upgradedUtility = false;
  if (profitGenCount >= 1) {
    const utilUpgFloor = Math.max(65_000, Math.min(ctx.cashReserve * 0.5, 145_000));
    for (const kind of utilityKindsNeeded) {
      if (upgradedUtility) break;
      for (const { building, plot } of ctx.ownedBuildings) {
        if (building.activeResearchId) continue;
        for (const n of getBuildingTechTree(building)) {
          if (n.status !== 'available' || ai.cash < n.cost + utilUpgFloor) continue;
          const isWaterStation =
            building.type === 'waterPlant' ||
            building.type === 'waterTreatmentPlant' ||
            building.type === 'desalinationPlant';
          const matches =
            (kind === 'elec' && BUILDING_DEFINITIONS[building.type].electricityUsage < 0 && (n.effects.productionBonus ?? 0) > 0) ||
            (kind === 'water' && isWaterStation && (n.effects.productionBonus ?? 0) > 0) ||
            (kind === 'sewage' && (n.effects.sewageTreatmentBonus ?? 0) > 0) ||
            (kind === 'waste' && (n.effects.wasteProcessingBonus ?? 0) > 0);
          if (matches && startBuildingTechResearch(building, ai, n.id, state, plot).ok) {
            upgradedUtility = true;
            break;
          }
        }
        if (upgradedUtility) break;
      }
    }
  }
  const hasSevereShortage =
    util.electricityNet < -18 || util.waterNet < -12 || util.sewageNet < -16 || util.wasteNet < -16;
  if (upgradedUtility && !hasSevereShortage) {
    return hasNegativeDeficit;
  }

  if (tryBridgeSeparatedClusters(ctx, true)) {
    return hasActiveUtilityDeficit(ctx.util);
  }

  const deficitClustersMap: Record<'elec' | 'water' | 'sewage' | 'waste', Set<number>> = {
    elec: elecDeficitClusters,
    water: waterDeficitClusters,
    sewage: sewageDeficitClusters,
    waste: wasteDeficitClusters,
  };
  const reserveCash = hasNegativeDeficit ? 20_000 : Math.min(ctx.cashReserve * 0.5, 140_000);
  const needMW = Math.max(25, Math.abs(Math.min(0, util.electricityNet)) + 16);

  let builtUtilCount = 0;
  const maxUtilsPerTurn = hasSevereShortage && ai.cash > reserveCash + 460_000 ? 2 : 1;
  for (const kind of utilityKindsNeeded) {
    if (builtUtilCount >= maxUtilsPerTurn) break;
    if (kind === 'water' && waterCount > 0 && util.electricityCoverageRatio < 0.5 && ctx.ownedBuildings.length >= 2) {
      continue;
    }
    if (tryBuildSingleUtilityForKind(ctx, kind, deficitClustersMap[kind], reserveCash, needMW)) {
      builtUtilCount++;
    }
  }

  return builtUtilCount > 0 ? hasActiveUtilityDeficit(ctx.util) : hasNegativeDeficit;
}

// ─── Step 5: Staffing, Repairs, Training, Building Upgrades & R&D ────────────

function maintainRepairsAndWorkers(ctx: AITurnContext): void {
  const { ai, profile } = ctx;
  for (const { building } of ctx.ownedBuildings) {
    if (!building.autoRepairEnabled || (building.autoRepairThreshold ?? 40) > profile.repairThreshold + 6) {
      building.autoRepairEnabled = true;
      building.autoRepairThreshold = profile.repairThreshold + 4;
    }
    if (building.damagePercent > profile.repairThreshold && ai.cash > 25_000) {
      repairBuilding(building, ai);
    }

    if (building.workers < building.maxWorkers && ai.cash > 16_000) {
      hireWorkersForBuilding(building, ai, Math.min(6, building.maxWorkers - building.workers));
    }
  }
}

function maintainUpgradeAndResearch(ctx: AITurnContext, allowDiscretionary: boolean): void {
  const { state, ai, profile, strategy } = ctx;

  const upgradeCandidates: {
    building: Building;
    plot: Plot;
    node: BuildingTechNode;
    score: number;
    spotExtra: number;
    missingRes: { resource: ResourceType; missingAmount: number; spotCost: number }[];
  }[] = [];

  for (const { plot, building } of ctx.ownedBuildings) {
    if (!allowDiscretionary) continue;

    if (
      profile.tier >= 2 &&
      (building.type === 'fireStation' || building.type === 'hazmatBase' || building.type === 'policeStation' || building.type === 'hospital') &&
      (building.fleetSize ?? 2) < 4 &&
      ai.cash > ctx.cashReserve + 220_000
    ) {
      buyServiceVehicleForPlayer(building, ai);
    }

    if (building.activeResearchId) continue;

    const profitGensNow = ctx.ownedBuildings.filter(
      (e) => !isUtilityBuilding(e.building.type) && e.building.type !== 'corporateHQ' && e.building.type !== 'warehouse'
    ).length;

    const isCoreProfit =
      (building.netProfit > 1_200 || building.category === 'mining' || building.category === 'processing' || building.category === 'real_estate' || building.category === 'finance' || building.category === 'attractions') &&
      building.type !== 'cityPark';
    const isEdu = building.category === 'education';
    const isRichUtilOrSupport =
      profitGensNow >= 5 &&
      ai.cash > ctx.cashReserve + 1_100_000 &&
      (building.category === 'safety' || building.type === 'corporateHQ' || isUtilityBuilding(building.type));
    if (!isCoreProfit && !isEdu && !isRichUtilOrSupport) continue;
    if (profitGensNow < 5 && isUtilityBuilding(building.type)) continue;
    if (building.type === 'corporateHQ' && profitGensNow < 3) continue;

    let wantsTraining = false;
    for (const node of getBuildingTechTree(building)) {
      if (node.status !== 'available' || node.tier > profile.maxUpgradeTier) continue;
      const minSkill = node.requirements?.minWorkerSkill ?? 0;
      if (building.workerSkill < Math.min(profile.targetSkill, minSkill) && ai.cash > ctx.cashReserve + node.cost * 0.7) {
        wantsTraining = true;
      }

      const isHighReturnCore = isCoreProfit && building.netProfit >= 4_500 && profitGensNow >= 2 && profile.tier >= 2;
      const upgradeFloorBuffer =
        !isHighReturnCore && profitGensNow < (profile.tier >= 4 ? 5 : profile.tier === 3 ? 4 : 2) && node.cost > 150_000
          ? 450_000
          : isHighReturnCore
            ? 120_000
            : 40_000;
      if (ai.cash - node.cost < ctx.cashReserve + upgradeFloorBuffer) continue;
      const reqs = evaluateNonFinancialRequirements(node.requirements, ai, state, building, plot);
      let spotExtra = 0;
      const missingRes: { resource: ResourceType; missingAmount: number; spotCost: number }[] = [];
      if (!reqs.allMet) {
        if (ctx.isClosedMp || profile.tier < 2) continue;
        let canFixWithSpot = true;
        for (const item of reqs.items) {
          if (item.met) continue;
          if (!item.missingResource) {
            canFixWithSpot = false;
            break;
          }
          spotExtra += item.missingResource.spotCost;
          missingRes.push(item.missingResource);
        }
        if (!canFixWithSpot || ai.cash - (node.cost + spotExtra) < ctx.cashReserve + Math.max(140_000, upgradeFloorBuffer)) continue;
      }

      let score = isHighReturnCore ? 55 : 0;
      if (node.effects.productionBonus) score += node.effects.productionBonus * (105 + Math.min(80, Math.max(0, building.netProfit / 180)));
      if (node.effects.costReduction) score += node.effects.costReduction * 75;
      if (node.effects.cleanFilter && SMOG_EMITTING_TYPES.has(building.type)) score += 48;
      if (node.effects.helicopterDispatch) score += 45;
      if (node.effects.researchBonus) score += node.effects.researchBonus * 80;
      if (node.effects.influenceBonus) score += node.effects.influenceBonus * 1.4;
      if (node.effects.sewageTreatmentBonus) score += node.effects.sewageTreatmentBonus * 40;
      if (node.effects.wasteProcessingBonus) score += node.effects.wasteProcessingBonus * 40;
      if (node.tier === 4 || node.isFlagship) score += profile.tier >= 3 ? 38 : 10;
      score += Math.min(45, Math.max(0, building.netProfit / 320));
      score -= (node.cost + spotExtra) / 60_000;

      if (score > 12) {
        upgradeCandidates.push({ building, plot, node, score, spotExtra, missingRes });
      }
    }

    if ((wantsTraining || (profile.tier >= 3 && building.workerSkill < profile.targetSkill && building.netProfit > 3_000)) && ai.cash > ctx.cashReserve + 45_000) {
      trainBuildingWorkers(building, ai);
    }
  }

  if (allowDiscretionary && upgradeCandidates.length > 0) {
    upgradeCandidates.sort((a, b) => b.score - a.score);
    let started = 0;
    const upgradedBuildingIds = new Set<string>();
    for (const cand of upgradeCandidates) {
      if (started >= profile.maxUpgradesPerTurn) break;
      if (upgradedBuildingIds.has(cand.building.id)) continue;
      if (ai.cash - (cand.node.cost + cand.spotExtra) < ctx.cashReserve + 140_000) continue;
      if (cand.missingRes.length > 0) {
        for (const mr of cand.missingRes) {
          buyMarketTopupIntoWarehouse(ctx, cand.plot, mr.resource, mr.missingAmount);
        }
      }
      if (startBuildingTechResearch(cand.building, ai, cand.node.id, state, cand.plot).ok) {
        upgradedBuildingIds.add(cand.building.id);
        started++;
      }
    }
  }

  // Globalne badania R&D z dokładną skalą (1.06^doneCount)
  const activeGlobal = Object.values(ai.globalTech).some((g) => g.status === 'researching');
  const doneTechsNow = Object.values(ai.globalTech).filter((t) => t.status === 'done').length;
  if (!activeGlobal && doneTechsNow < profile.maxGlobalTechs) {
    const entMods = getPlayerEntrepreneurModifiers(state, ai);
    const archCostMult = ARCHETYPES[ai.archetype ?? 'standard'].modifiers.labPatentCostMult;
    const doneTechs = doneTechsNow;
    const expScale = Math.pow(1.06, doneTechs);
    const profitCountForTech = ctx.ownedBuildings.filter(
      (e) => !isUtilityBuilding(e.building.type) && e.building.type !== 'corporateHQ' && e.building.type !== 'warehouse'
    ).length;

    const bestTech = state.globalTechDefs
      .map((def) => {
        if (ai.globalTech[def.id]?.status !== 'available') return null;
        const rpCost = Math.round(def.cost * expScale * archCostMult);
        const moneyCost = Math.round(def.moneyCost * (1 - entMods.researchDiscount) * archCostMult);
        if (ai.researchPoints < rpCost) return null;
        const needProfitCore = profile.tier >= 3 ? 3 : 2;
        const techReserve = ctx.cashReserve * Math.max(0.75, profile.techMoneyMarginRatio) + (profitCountForTech < needProfitCore ? 480_000 : 0);
        if (ai.cash - moneyCost < techReserve) return null;

        let score = 15;
        if (def.id === 'ind_geology') score += profile.tier >= 2 ? 95 : 25;
        if (def.id === 'ind_metallurgy') score += 48;
        if (def.id === 'ind_gold_jewelry') score += 65;
        if (def.id === 'ind_automation') score += 58;
        if (def.id === 'ind_mega_extraction') score += 72;
        if (def.id === 'mod_semiconductors' || def.id === 'mod_ai_erp') score += 60;
        if (def.id === 'mod_hydro_shield') score += 30;
        if (def.id === 'mod_water_works') score += ai.corporationLevel >= 2 ? 42 : 18;
        if (def.id === 'mod_desalination') score += ai.corporationLevel >= 4 ? 46 : 15;
        if (def.id === 'ind_recycling') score += ai.archetype === 'eco_innovator' ? 60 : 38;
        if (def.id === 'saf_fire_prevention' || def.id === 'saf_hazmat') score += 32;
        if (def.id === 'log_maritime' || def.id === 'log_air_cargo') score += ctx.clusters.clusterCount > 1 ? 45 : 14;
        if (strategy === 'industrialist' && def.branch === 'industrial') score += 22;
        if (strategy === 'energyMagnate' && def.branch === 'modern') score += 22;
        if (strategy === 'military' && def.branch === 'military') score += 22;
        score -= rpCost * 0.04;
        return { def, rpCost, moneyCost, score };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.score - a.score)[0];

    if (bestTech) {
      ai.researchPoints -= bestTech.rpCost;
      ai.cash -= bestTech.moneyCost;
      ai.globalTech[bestTech.def.id] = { status: 'researching', progress: 0 };
    }
  }

  // Umiejętności Prezesa
  if (profile.allowsSkills && ai.skillPoints > 0) {
    const totalInf = ai.influence.financial + ai.influence.military + ai.influence.social;
    const doneTechCount = Object.values(ai.globalTech).filter((t) => t.status === 'done').length;
    const picked = state.entrepreneurSkillDefs
      .filter((sk) => {
        if (ai.entrepreneurSkills[sk.id] !== 'available') return false;
        if (ai.skillPoints < sk.skillPointCost) return false;
        if (ai.cash - sk.cashCost < ctx.cashReserve) return false;
        if (sk.requiredCorpLevel && ai.corporationLevel < sk.requiredCorpLevel) return false;
        if (sk.requiredInfluenceScore && totalInf < sk.requiredInfluenceScore) return false;
        if (sk.requiredGlobalTechCount && doneTechCount < sk.requiredGlobalTechCount) return false;
        return true;
      })
      .map((sk) => {
        let score = 20;
        if (sk.modifiers.profitBonus) score += sk.modifiers.profitBonus * 165;
        if (sk.modifiers.sellPriceBonus) score += sk.modifiers.sellPriceBonus * 150;
        if (sk.modifiers.taxReduction) score += sk.modifiers.taxReduction * 155;
        if (sk.modifiers.buyPriceDiscount) score += sk.modifiers.buyPriceDiscount * 120;
        if (sk.modifiers.researchSpeedBonus) score += sk.modifiers.researchSpeedBonus * 100;
        if (sk.modifiers.researchDiscount) score += sk.modifiers.researchDiscount * 90;
        if (sk.modifiers.warehouseDiscount) score += sk.modifiers.warehouseDiscount * 75;
        return { sk, score };
      })
      .sort((a, b) => b.score - a.score)[0]?.sk;

    if (picked) {
      ai.skillPoints -= picked.skillPointCost;
      ai.cash -= picked.cashCost;
      ai.entrepreneurSkills[picked.id] = 'done';
      if (picked.modifiers.socialInfluenceStart) ai.influence.social += picked.modifiers.socialInfluenceStart;
      if (picked.modifiers.militaryInfluenceBonus) ai.militaryPower += picked.modifiers.militaryInfluenceBonus;
      for (const other of state.entrepreneurSkillDefs) {
        if (
          ai.entrepreneurSkills[other.id] === 'locked' &&
          other.prerequisites.every((pid) => ai.entrepreneurSkills[pid] === 'done')
        ) {
          ai.entrepreneurSkills[other.id] = 'available';
        }
      }
    }
  }

  // Magazyn Surowców: gromadź 25% wyłącznie na wsady własne, a nadwyżki/bańki spieniężaj
  if (ctx.ownedBuildings.some((e) => e.building.type === 'warehouse')) {
    const byRes: Partial<Record<ResourceType, number>> = {};
    for (const [res, need] of ctx.consumedRes.entries()) {
      if (res === 'electricity' || res === 'water') continue;
      if (need > 0 && (ai.warehouseStockpile[res] ?? 0) < need * 8) {
        byRes[res] = 25;
      }
    }
    ai.stockpileAllocation = { globalPercent: 0, byResource: byRes };

    if (profile.tier >= 3 && ctx.monopoly) {
      for (const [rKey, qty] of Object.entries(ai.warehouseStockpile)) {
        const res = rKey as ResourceType;
        const stockAmt = qty ?? 0;
        if (stockAmt < 6) continue;
        const need = ctx.consumedRes.get(res) ?? 0;
        const phase = ctx.monopoly.cyclePhaseByRes[res];
        if ((need <= 0.1 && stockAmt >= 8) || (phase === 'banka' && stockAmt > need * 4 + 5)) {
          const sellAmt = Number((stockAmt - need * 3).toFixed(1));
          if (sellAmt >= 4) {
            sellStockFromAIWarehouse(ai, res, sellAmt, getResourcePrice(state, res));
          }
        }
      }
    }
  }
}

// ─── Step 6: Geology (3x3 Georadar) & Coherent Cluster Expansion ──────────────

function runGeologyAndTerritoryExpansion(ctx: AITurnContext): void {
  const { state, ai, profile } = ctx;

  if (profile.allowGeoradar && ai.globalTech['ind_geology']?.status === 'done' && ai.cash > ctx.cashReserve + 25_000) {
    let bestCenter: Plot | null = null;
    let bestScore = 0;

    for (const p of ctx.ownedPlots) {
      if (p.terrain === 'water' || p.hasRoad) continue;
      const scanVal = countUnsurveyedInRadar(ctx, p);
      if (scanVal > bestScore) {
        bestScore = scanVal;
        bestCenter = p;
      }
    }
    if (!bestCenter && profile.tier >= 3) {
      for (let i = 0; i < state.plots.length; i++) {
        const p = state.plots[i];
        if (p.terrain !== 'mountain' && p.terrain !== 'desert') continue;
        if (!p.purchasable || p.ownerId !== null) continue;
        const scanVal = countUnsurveyedInRadar(ctx, p);
        if (scanVal >= 6 && scanVal > bestScore) {
          bestScore = scanVal;
          bestCenter = p;
        }
      }
    }
    if (bestCenter && bestScore >= 3) {
      surveyAreaForPlayer(state, ai, bestCenter);
    }
  }

  const maxOwnSurveys = profile.tier >= 3 ? 2 : 1;
  let surveyedCount = 0;
  for (const p of ctx.ownedPlots) {
    if (surveyedCount >= maxOwnSurveys) break;
    if (!p.building && !p.hasRoad && p.terrain !== 'water' && p.terrain !== 'urban' && !hasPlayerSurveyedPlot(p, ai.id) && ai.cash > ctx.cashReserve + 15_000) {
      if (surveyPlotForPlayer(state, ai, p).ok) surveyedCount++;
    }
  }

  if (Math.random() <= profile.geologyChance) {
    if (surveyedCount === 0 && profile.prospectAdjacent && ai.cash > ctx.cashReserve + 55_000) {
      const prospect = state.plots.find(
        (p) =>
          p.purchasable &&
          p.ownerId === null &&
          (p.irradiatedTicks ?? 0) <= 0 &&
          !hasPlayerSurveyedPlot(p, ai.id) &&
          (p.terrain === 'mountain' || p.terrain === 'desert' || p.terrain === 'coastal') &&
          ctx.ownedPlots.some((op) => Math.abs(op.gridX - p.gridX) + Math.abs(op.gridY - p.gridY) <= 4)
      );
      if (prospect) surveyPlotForPlayer(state, ai, prospect);
    }
  }

  // Kup działkę TYLKO gdy brakuje użytecznych działek (urban/grass lub złoże) przy własnej drodze, lub potrzebny slot pod edukację/awans L3-L5!
  const hasUnbuiltDeposit = ctx.emptyOwned.some(
    (p) => hasPlayerDiscoveredPlot(p, ai.id, ai, state) && p.deposits.some((d) => d.amount > 0)
  );
  const usableBuildableEmpty = ctx.emptyOwned.filter(
    (p) =>
      (hasSelfRoadAccess(ctx, p) || getRoadConnectionPlan(ctx, p, p.deposits.length > 0 ? 4 : 3).reachable) &&
      (p.terrain === 'urban' ||
        p.terrain === 'grass' ||
        (hasPlayerDiscoveredPlot(p, ai.id, ai, state) && p.deposits.some((d) => d.amount > 0)))
  ).length;
  const hasUrbanOrGrassReady = ctx.emptyOwned.some(
    (p) =>
      (p.terrain === 'urban' || p.terrain === 'grass') &&
      (hasSelfRoadAccess(ctx, p) || getRoadConnectionPlan(ctx, p, 3).reachable)
  );
  const wantsEducationSlot =
    !hasUrbanOrGrassReady &&
    profile.tier >= 2 &&
    ((ai.netWorth >= 5_500_000 && !ctx.ownedBuildings.some((e) => e.building.type === 'highSchool' || e.building.type === 'university')) ||
      (ai.corporationLevel >= 2 && ai.netWorth >= 9_000_000 && !ctx.ownedBuildings.some((e) => e.building.type === 'university')) ||
      (ai.corporationLevel >= 3 && ai.netWorth >= 13_500_000 && !ctx.ownedBuildings.some((e) => e.building.type === 'rdLab')));
  const isResourceHeavyStrat =
    ctx.strategy === 'industrialist' ||
    ctx.strategy === 'energyMagnate' ||
    ctx.strategy === 'supplyChain' ||
    ctx.strategy === 'military';
  const wantsDepositSite =
    !hasUnbuiltDeposit &&
    ctx.emptyOwned.length < (isResourceHeavyStrat ? 4 : 2) &&
    ctx.ownedBuildings.length >= 2 &&
    ai.cash > ctx.cashReserve + 260_000 &&
    (ctx.starvedInputs.size > 0 || isResourceHeavyStrat || profile.tier >= 3);
  const needPlot =
    ctx.ownedBuildings.length === 0 ||
    (usableBuildableEmpty === 0 && ctx.emptyOwned.length < 7) ||
    wantsEducationSlot ||
    wantsDepositSite;

  const canAffordNextBuild =
    ctx.ownedBuildings.length < 2 ||
    ai.cash > ctx.cashReserve + (wantsEducationSlot ? 140_000 : profile.tier >= 3 && usableBuildableEmpty === 0 ? 85_000 : 200_000);
  if (
    ctx.ownedPlots.length < profile.maxPlotsBase + (wantsEducationSlot ? 3 : 0) &&
    ctx.ownedBuildings.length < profile.maxBuildingsSoftCap &&
    needPlot &&
    canAffordNextBuild
  ) {
    const cand = pickBestPlotFast(ctx, wantsEducationSlot);
    if (cand && buyPlotForPlayer(state, ai, cand).ok) {
      refreshOwnedSlice(ctx, false);
      if (!hasPlayerSurveyedPlot(cand, ai.id) && ai.cash > 25_000 && cand.terrain !== 'urban') {
        surveyPlotForPlayer(state, ai, cand);
      }
    } else if (!cand && ctx.emptyOwned.length === 0 && ai.cash > ctx.cashReserve + 280_000) {
      // Wyprowadź spójny odcinek drogi wyłącznie z istniejącej spójnej sieci (bez izolowanych kikutów 1-kafelkowych!)
      const ownedNow = ctx.ownedPlots.length;
      let bestPair: { anchor: Plot; site: Plot; score: number } | null = null;
      for (const p of state.plots) {
        if (!p.purchasable || p.ownerId !== null || p.terrain === 'water' || (p.irradiatedTicks ?? 0) > 0) continue;
        if (!hasSelfRoadAccess(ctx, p)) continue;
        for (const [dx, dy] of ROAD_DIRS) {
          const site = ctx.plotsByCoord.get(`${p.gridX + dx}_${p.gridY + dy}`);
          if (!site || !site.purchasable || site.ownerId !== null || site.terrain === 'water' || (site.irradiatedTicks ?? 0) > 0) continue;
          const sitePrice = getPlotPurchasePrice(site, ownedNow + 1);
          const anchorPrice = getPlotPurchasePrice(p, ownedNow);
          const roadCost = getRoadBuildCostForPlot(state, ai, p, 'local');
          if (ai.cash < anchorPrice + roadCost + sitePrice + ctx.cashReserve + 120_000) continue;
          const isGoodTer = site.terrain === 'urban' || site.terrain === 'grass' || (hasPlayerDiscoveredPlot(site, ai.id, ai, state) && site.deposits.some((d) => d.amount > 0));
          const s = (isGoodTer ? 220 : 45) + (site.terrain === 'urban' ? 70 : site.terrain === 'grass' ? 50 : 0) - (anchorPrice + sitePrice) / 25_000;
          if (!bestPair || s > bestPair.score) {
            bestPair = { anchor: p, site, score: s };
          }
        }
      }
      if (bestPair && buyPlotForPlayer(state, ai, bestPair.anchor).ok) {
        buildPlayerRoadOnPlot(state, ai, bestPair.anchor, 'local');
        if (buyPlotForPlayer(state, ai, bestPair.site).ok) {
          if (!hasPlayerSurveyedPlot(bestPair.site, ai.id) && ai.cash > 25_000 && bestPair.site.terrain !== 'urban') {
            surveyPlotForPlayer(state, ai, bestPair.site);
          }
        }
        refreshOwnedSlice(ctx, false);
      }
    }
  }
}

function countUnsurveyedInRadar(ctx: AITurnContext, center: Plot): number {
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const n = ctx.plotsByCoord.get(`${center.gridX + dx}_${center.gridY + dy}`);
      if (!n || n.terrain === 'water') continue;
      if ((n.ownerId === null || n.ownerId === ctx.ai.id) && !hasPlayerSurveyedPlot(n, ctx.ai.id)) {
        count += n.terrain === 'mountain' || n.terrain === 'desert' ? 1.5 : 1;
      }
    }
  }
  return count;
}

function pickBestPlotFast(ctx: AITurnContext, preferUrbanOrGrass = false): Plot | null {
  const { state, ai, profile, strategy } = ctx;
  const ownedCount = ctx.ownedPlots.length;
  const reserveBase =
    ctx.ownedBuildings.length === 0
      ? 45_000
      : ctx.emptyOwned.length === 0 && ai.cash < 550_000 && profile.tier >= 3
        ? profile.minReserveFloor
        : ctx.cashReserve;
  const maxSpend = Math.max(0, ai.cash - reserveBase);

  const shortlist: { plot: Plot; score: number; hasDep: boolean }[] = [];

  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (!p.purchasable || p.ownerId !== null || p.terrain === 'water' || (p.irradiatedTicks ?? 0) > 0) continue;

    const minOwnedDist = getMinOwnedDistance(ctx, p);
    const discovered = hasPlayerDiscoveredPlot(p, ai.id, ai, state);
    const hasActiveDeposit = discovered && p.deposits.some((d) => d.amount > 0);
    const hasHighValDeposit = discovered && p.deposits.some((d) => d.amount > 0 && HIGH_VAL_MINERALS.has(d.type));
    const maxDist = hasHighValDeposit ? 8 : hasActiveDeposit ? 6 : 4;
    if (ownedCount > 0 && minOwnedDist > maxDist) continue;

    const price = getPlotPurchasePrice(p, ownedCount);
    if (price > maxSpend * (ctx.emptyOwned.length === 0 ? 0.92 : 0.76)) continue;

    let score = 0;
    const roadReady = hasSelfRoadAccess(ctx, p);
    if (!roadReady && !hasActiveDeposit && p.terrain !== 'urban' && ownedCount >= 1 && p.distanceToRoad > 2) continue;
    if (roadReady) score += 155;
    else if (p.distanceToRoad <= 1) score += 48;
    else if (p.distanceToRoad <= 2) score += 8;
    else score -= 45;

    if (p.hasElectricity) score += 12;
    if (p.hasWater) score += 10;

    if (minOwnedDist === 1) score += 64;
    else if (minOwnedDist === 2) score += 36;
    else if (minOwnedDist === 3) score += 12;
    else if (ownedCount > 0) score -= (minOwnedDist - 3) * 20;

    if (hasActiveDeposit) {
      let depBonus = 75;
      for (const d of p.deposits) {
        if (d.amount <= 0) continue;
        if (ctx.starvedInputs.has(d.type)) depBonus += 105;
        if (HIGH_VAL_MINERALS.has(d.type)) depBonus += profile.tier >= 3 ? 78 : 35;
        else depBonus += 32;
      }
      score += depBonus;
    } else if (p.terrain === 'urban' || p.terrain === 'grass') {
      score += (p.terrain === 'urban' ? 42 : 30) + (preferUrbanOrGrass ? 240 : 0);
    } else if (p.terrain === 'coastal') {
      score += 14;
    } else if (discovered) {
      // Zbadane góry/lasy/pustynie bez złóż nie nadają się pod kopalnie ani miejskie fabryki
      score -= 55;
    }

    if (ctx.ownedBuildings.length === 0 && p.terrain === 'urban') {
      score += 520;
    } else if (strategy === 'realEstate' || strategy === 'shadowBroker' || profile.tier >= 4) {
      if (p.terrain === 'urban' || p.terrain === 'coastal') score += 32;
      score += p.attractiveness * 0.5;
      score += ((p.passengerDemandPercent ?? 100) - 100) * 0.4;
    }

    score -= price / 24_000;
    if (score > -999) {
      shortlist.push({ plot: p, score, hasDep: hasActiveDeposit });
    }
  }

  if (shortlist.length === 0) return null;
  if (ownedCount === 0) {
    shortlist.sort((a, b) => b.score - a.score);
    return shortlist[0].plot;
  }

  shortlist.sort((a, b) => b.score - a.score);
  for (const cand of shortlist.slice(0, 10)) {
    if (hasSelfRoadAccess(ctx, cand.plot)) return cand.plot;
    if (getRoadConnectionPlan(ctx, cand.plot, cand.hasDep ? 6 : 4).reachable) return cand.plot;
  }
  return null;
}

// ─── Step 7: Priority Construction Engine (ROI + Supply Chains + Monopoly) ───

function constructStrategicStructures(ctx: AITurnContext): void {
  const { state, ai, profile, strategy } = ctx;
  const priorities = STRATEGY_PRIORITIES[strategy];
  const archMods = ARCHETYPES[ai.archetype ?? 'standard'].modifiers;
  const trackedSet = new Set<ResourceType>(getTrackedMonopolyResources());

  for (let buildStep = 0; buildStep < profile.maxBuildsPerTurn; buildStep++) {
    if (ctx.emptyOwned.length === 0) break;
    if (ctx.ownedBuildings.length >= profile.maxBuildingsSoftCap) break;

    const counts = new Map<BuildingType, number>();
    for (const { building } of ctx.ownedBuildings) {
      counts.set(building.type, (counts.get(building.type) ?? 0) + 1);
    }
    const countOf = (t: BuildingType) => counts.get(t) ?? 0;

    const hasHQ = countOf('corporateHQ') > 0;
    const totalBlds = ctx.ownedBuildings.length;
    const profitGenCount = ctx.ownedBuildings.filter(
      ({ building }) => !isUtilityBuilding(building.type) && building.type !== 'corporateHQ' && building.type !== 'warehouse'
    ).length;
    const strongCashFlow = ai.cashFlowPerMin > 160_000;
    const veryStrongCashFlow = ai.cashFlowPerMin > 260_000;
    const passengerBuildingCount = ctx.ownedBuildings.filter((e) => PASSENGER_RECIPIENT_TYPES.has(e.building.type)).length;
    const hasFire = countOf('fireStation') > 0;
    const hasHazmat = countOf('hazmatBase') > 0;
    const hasHospital = countOf('hospital') > 0;
    const hasPolice = countOf('policeStation') > 0;
    const needsHazmat = ctx.ownedBuildings.some(
      ({ building }) =>
        building.type === 'chemicalPlant' ||
        building.type === 'oilRefinery' ||
        building.type === 'uraniumEnrichment' ||
        building.type === 'nuclearPowerPlant' ||
        building.type === 'batteryFactory' ||
        building.type === 'semiconductorFab'
    );
    const needsPolice = ctx.ownedBuildings.some(
      ({ building }) =>
        building.type === 'casino' ||
        building.type === 'jewelryLuxury' ||
        building.type === 'investmentBank' ||
        building.type === 'shoppingMall'
    );

    const candidates = new Set<BuildingType>(priorities);
    if (!hasHQ) candidates.add('corporateHQ');
    // Najpierw min. 2 obiekty dochodowe zanim zaczniemy utrzymywać kosztochłonne służby/magazyny/zajezdnie!
    if (profitGenCount >= 3 && strongCashFlow && !hasFire) candidates.add('fireStation');
    if (needsHazmat && !hasHazmat) candidates.add('hazmatBase');
    if (profitGenCount >= 4 && veryStrongCashFlow && !hasHospital) candidates.add('hospital');
    if (needsPolice && !hasPolice && profitGenCount >= 4 && veryStrongCashFlow) candidates.add('policeStation');
    if (profitGenCount >= 1 && ai.netWorth >= 5_500_000 && countOf('highSchool') === 0 && ai.cash > ctx.cashReserve + 140_000) candidates.add('highSchool');
    if (profitGenCount >= 2 && ai.corporationLevel >= 2 && ai.netWorth >= 9_000_000 && countOf('university') === 0 && ai.cash > ctx.cashReserve + 380_000) candidates.add('university');
    if (profitGenCount >= 3 && ai.corporationLevel >= 3 && ai.netWorth >= 13_500_000 && countOf('rdLab') === 0 && ai.cash > ctx.cashReserve + 550_000) candidates.add('rdLab');
    if (profile.tier >= 2 && profitGenCount >= 4 && (ctx.consumedRes.size > 0 || ctx.producedRes.size >= 2) && countOf('warehouse') === 0) candidates.add('warehouse');
    if (profile.tier >= 3 && profitGenCount >= 4 && strongCashFlow && passengerBuildingCount >= 2 && countOf('busDepot') === 0) {
      candidates.add('busDepot');
    }
    if (profile.tier >= 3 && profitGenCount >= 4 && ai.corporationLevel >= 3 && countOf('metroStation') === 0) {
      candidates.add('metroStation');
    }
    if (profile.tier >= 2) {
      candidates.add('shoppingMall');
      candidates.add('hotel');
      candidates.add('officeTower');
      candidates.add('gastronomyBoulevard');
      candidates.add('apartmentComplex');
      candidates.add('steelMill');
      candidates.add('oilRefinery');
    }
    if (profile.tier >= 3) {
      candidates.add('jewelryWorkshop');
      candidates.add('resort');
      candidates.add('investmentBank');
      candidates.add('casino');
    }
    if (profile.tier >= 4) {
      candidates.add('semiconductorFab');
      candidates.add('batteryFactory');
      candidates.add('jewelryLuxury');
      candidates.add('weaponsComplex');
      candidates.add('dataCenter');
      candidates.add('recyclingPlant');
      if (countOf('cityPark') === 0 && profitGenCount >= 5 && ctx.ownedBuildings.some((e) => SMOG_EMITTING_TYPES.has(e.building.type))) {
        candidates.add('cityPark');
      }
    }

    if (state.settings.scenarioId === 'gold_rush') {
      candidates.add('goldMine');
      candidates.add('diamondMine');
      candidates.add('jewelryWorkshop');
      candidates.add('jewelryLuxury');
    }
    if (state.settings.scenarioId === 'green_transition') {
      candidates.add('recyclingPlant');
      candidates.add('batteryFactory');
      candidates.add('cityPark');
    }
    if (state.settings.scenarioId === 'cold_war') {
      candidates.add('intelligenceCenter');
      candidates.add('lobbyOffice');
      candidates.add('uraniumMine');
      candidates.add('weaponsComplex');
    }

    for (const ep of ctx.emptyOwned) {
      if (!hasPlayerDiscoveredPlot(ep, ai.id, ai, state)) continue;
      for (const dep of ep.deposits) {
        if (dep.amount <= 0) continue;
        const mineType = DEPOSIT_TO_MINE[dep.type];
        if (mineType) candidates.add(mineType);
      }
    }

    for (const starved of ctx.starvedInputs) {
      for (const bt of PRODUCERS_BY_RESOURCE[starved] ?? []) {
        candidates.add(bt);
      }
    }

    if (profile.allowsCounterMonopoly && ctx.monopoly) {
      for (const res of getTrackedMonopolyResources()) {
        const leader = ctx.monopoly.leaderByRes[res];
        if (leader && leader.playerId !== ai.id && leader.share >= 35) {
          for (const bt of PRODUCERS_BY_RESOURCE[res] ?? []) {
            candidates.add(bt);
          }
        }
      }
    }

    const depositPlots = ctx.emptyOwned.filter(
      (p) => hasPlayerDiscoveredPlot(p, ai.id, ai, state) && p.deposits.some((d) => d.amount > 0)
    );
    const generalPlots = [...ctx.emptyOwned]
      .sort(
        (a, b) =>
          Number(hasRoadAccess(state, b, ai.id)) - Number(hasRoadAccess(state, a, ai.id)) ||
          Number(b.terrain === 'urban' || b.terrain === 'grass' || b.terrain === 'coastal') -
            Number(a.terrain === 'urban' || a.terrain === 'grass' || a.terrain === 'coastal') ||
          b.attractiveness - a.attractiveness
      )
      .slice(0, 10);
    const evalSet = new Map<string, Plot>();
    for (const p of depositPlots) evalSet.set(p.id, p);
    for (const p of generalPlots) evalSet.set(p.id, p);
    const evalPlots = Array.from(evalSet.values());
    const roadPathLenCache = new Map<string, number>();

    let bestChoice: { bType: BuildingType; plot: Plot; score: number; buildCost: number } | null = null;

    for (const bType of candidates) {
      const def = BUILDING_DEFINITIONS[bType];
      if (!def) continue;
      if (bType === 'corporateHQ' && hasHQ) continue;
      if (isUtilityBuilding(bType)) continue;
      if (
        (ai.archetype === 'eco_innovator' || state.settings.scenarioId === 'green_transition') &&
        (bType === 'wasteIncinerator' ||
          bType === 'coalPowerPlant' ||
          bType === 'coalMine' ||
          bType === 'oilWell' ||
          bType === 'oilRefinery')
      ) {
        continue;
      }

      // Unikaj dublowania obiektów unikalnych (służby, parki, edukacja, magazyn) oraz niskomarżowych kopalń
      const existingSame = countOf(bType);
      if (
        existingSame >= 1 &&
        (bType === 'quarry' ||
          bType === 'cityPark' ||
          bType === 'fireStation' ||
          bType === 'hazmatBase' ||
          bType === 'hospital' ||
          bType === 'policeStation' ||
          bType === 'highSchool' ||
          bType === 'university' ||
          bType === 'rdLab' ||
          bType === 'warehouse' ||
          bType === 'busDepot' ||
          bType === 'metroStation')
      ) {
        continue;
      }
      const isRealEstateArch = strategy === 'realEstate' || strategy === 'shadowBroker';
      const isCommercialTower =
        bType === 'officeTower' ||
        bType === 'shoppingMall' ||
        bType === 'hotel' ||
        bType === 'apartmentComplex';
      if (!isRealEstateArch && isCommercialTower && existingSame >= 1) {
        continue;
      }
      if (existingSame >= profile.maxSameBuilding) continue;

      const econ = estimateBuildingTickEconomics(state, ai, bType, {
        producedByRes: ctx.producedRes,
        hasMarketListingByRes: ctx.openSellListingsByRes,
        isClosedMp: ctx.isClosedMp,
        hasHQ,
      });

      const minLeft = bType === 'corporateHQ' || profitGenCount === 0 ? 45_000 : ctx.cashReserve;
      if (ai.cash - econ.buildCost < minLeft) continue;

      let utilPenalty = 0;
      if (profitGenCount > 0 && totalBlds >= 2 && bType !== 'corporateHQ') {
        const shortE = Math.max(0, Math.max(0, def.electricityUsage) - ctx.util.electricityNet);
        const shortW = Math.max(0, Math.max(0, def.waterUsage) - ctx.util.waterNet);
        const shortS = Math.max(0, Math.max(0, def.sewageUsage ?? 0) - (ctx.util.sewageNet + 8));
        const shortT = Math.max(0, Math.max(0, def.wasteUsage ?? 0) - (ctx.util.wasteNet + 8));
        const extraUtilCashNeeded =
          (shortE > 4 ? 235_000 : 0) +
          (shortW > 2 ? 115_000 : 0) +
          (shortS > 2 ? 130_000 : 0) +
          (shortT > 2 ? 95_000 : 0);
        if (extraUtilCashNeeded > 0 && ai.cash - econ.buildCost - extraUtilCashNeeded < minLeft * 0.55) {
          continue;
        }
        utilPenalty = shortE * 0.45 + shortW * 0.3 + shortS * 0.25 + shortT * 0.25;
      }

      let supplyAdj = 0;
      let blocksBecauseStarved = false;
      for (const [rKey, qty] of Object.entries(def.inputs)) {
        const inRes = rKey as ResourceType;
        if (inRes === 'water' || inRes === 'electricity' || !qty) continue;
        if (bType === 'rdLab' && !ctx.isClosedMp) continue;
        if (ctx.starvedInputs.has(inRes)) {
          blocksBecauseStarved = true;
          break;
        }
        const availRate = (ctx.producedRes.get(inRes) ?? 0) + (ai.warehouseStockpile[inRes] ?? 0) * 0.1;
        // Dopóki firma nie ma 2 prostych źródeł przychodu, nie stawiaj głodnej huty/rafinerii bez własnego wsadu!
        if (profitGenCount < 2 && availRate < qty * 0.7) {
          blocksBecauseStarved = true;
          break;
        }
        if (availRate >= qty * 0.8) supplyAdj += 38;
        else if (availRate > 0) supplyAdj += 14;
        else if (ctx.isClosedMp && !ctx.openSellListingsByRes.has(inRes)) {
          blocksBecauseStarved = true;
          break;
        } else {
          supplyAdj -= profile.tier >= 3 ? 10 : 28;
        }
      }
      if (blocksBecauseStarved) continue;

      let curesStarved = 0;
      let monopolyScore = 0;
      for (const rKey of Object.keys(def.outputs)) {
        const outRes = rKey as ResourceType;
        if (ctx.starvedInputs.has(outRes)) curesStarved += 110;
        if (trackedSet.has(outRes) && ctx.monopoly) {
          const myShare = ctx.monopoly.playerShareByRes[outRes] ?? 0;
          const totalGlobal = ctx.monopoly.totalProdByRes[outRes] ?? 0;
          const leader = ctx.monopoly.leaderByRes[outRes];
          const phase = ctx.monopoly.cyclePhaseByRes[outRes];

          if (myShare === 0 && ctx.monopoly.nonEnergyActiveCount < profile.targetSectorDiversity) {
            monopolyScore += 32 * profile.monopolyWeight;
          } else if (totalGlobal === 0) {
            monopolyScore += 18 * profile.monopolyWeight;
          }
          if (profile.allowsCounterMonopoly && leader && leader.playerId !== ai.id && leader.share >= 35) {
            monopolyScore += Math.min(45, leader.share * 0.6) * profile.monopolyWeight;
          }
          if (phase === 'hossa' || phase === 'banka') {
            monopolyScore += 14 * profile.monopolyWeight;
          }
        }
      }

      // Premia opłacalności na podstawie rzeczywistego Cash Flow/tick i ROI
      const roiScore = Math.max(-35, Math.min(125, econ.paybackRoi * 1.45 + Math.min(55, econ.netProfit / 260)));

      let rolePriority = curesStarved + monopolyScore;
      const idxStrat = priorities.indexOf(bType);
      if (idxStrat !== -1) rolePriority += Math.max(6, 28 - idxStrat * 2);

      // Jeśli bot ma dopiero HQ i ZERO generatorów zysku -> priorytet na szybki dochodowy obiekt (Mall / Hotel / Kopalnia)!
      if (profitGenCount === 0 && bType !== 'corporateHQ') {
        if (profile.tier === 1 && (bType === 'shoppingMall' || bType === 'officeTower')) {
          rolePriority -= 120;
        } else if (econ.netProfit >= 2_500) {
          rolePriority += 160;
        } else if (econ.netProfit >= 500) {
          rolePriority += 75;
        } else {
          rolePriority -= 80;
        }
      }

      if (bType === 'corporateHQ' && !hasHQ) rolePriority += 520;
      if (bType === 'fireStation' && !hasFire && profitGenCount >= 2 && strongCashFlow) rolePriority += 65;
      if (bType === 'hazmatBase' && !hasHazmat && needsHazmat) rolePriority += 95;
      if (bType === 'policeStation' && !hasPolice && needsPolice && profitGenCount >= 3 && veryStrongCashFlow) rolePriority += 54;
      if (bType === 'hospital' && !hasHospital && profitGenCount >= 3 && veryStrongCashFlow) rolePriority += 48;
      if (bType === 'warehouse' && countOf('warehouse') === 0 && profitGenCount >= 2 && ctx.consumedRes.size > 0) rolePriority += 46;
      if (bType === 'highSchool' && countOf('highSchool') === 0 && profitGenCount >= 1) {
        rolePriority += ai.netWorth >= 5_600_000 && profile.tier >= 2 ? 320 : 110;
      }
      if (bType === 'university' && countOf('university') === 0 && profitGenCount >= 2) {
        rolePriority += ai.corporationLevel >= 2 && ai.netWorth >= 9_000_000 && profile.tier >= 3 ? 345 : 90;
      }
      if (bType === 'rdLab' && countOf('rdLab') === 0 && profitGenCount >= 3) {
        rolePriority += ai.corporationLevel >= 3 && ai.netWorth >= 13_500_000 && profile.tier >= 3 ? 370 : 90;
      }
      if ((bType === 'busDepot' || bType === 'metroStation') && profitGenCount >= 2 && strongCashFlow && passengerBuildingCount >= 2) {
        rolePriority += profile.tier >= 3 ? 38 : 16;
      }

      if (bType === 'cityPark') {
        const nearbySmogHits = profitGenCount >= 4 && ctx.sensitiveCoords.length > 0 && ctx.ownedBuildings.some((e) => SMOG_EMITTING_TYPES.has(e.building.type));
        rolePriority += nearbySmogHits ? 28 : -85;
      }

      rolePriority -=
        existingSame *
        (bType === 'fireStation' || bType === 'hospital' || bType === 'university' || bType === 'highSchool' || bType === 'rdLab' || bType === 'warehouse'
          ? 160
          : 34);

      if (def.category === 'mining' && archMods.miningYieldMult > 1) rolePriority += 18;
      if ((bType === 'solarFarm' || bType === 'recyclingPlant' || bType === 'bioSewagePlant') && archMods.renewableRecycleMult > 1) {
        rolePriority += 22;
      }
      if (
        state.settings.scenarioId === 'gold_rush' &&
        (bType === 'goldMine' || bType === 'diamondMine' || bType === 'jewelryWorkshop' || bType === 'jewelryLuxury')
      ) {
        rolePriority += 85;
      }
      if (
        state.settings.scenarioId === 'green_transition' &&
        (bType === 'recyclingPlant' || bType === 'batteryFactory' || bType === 'cityPark' || bType === 'renewableFarm')
      ) {
        rolePriority += 55;
      }
      if (
        state.settings.scenarioId === 'cold_war' &&
        (bType === 'intelligenceCenter' || bType === 'lobbyOffice' || bType === 'uraniumMine' || bType === 'weaponsComplex')
      ) {
        rolePriority += 48;
      }

      const poweredCids = new Set(
        (ctx.util.clusters ?? [])
          .filter((c) => c.clusterId > 0 && c.electricityProduced > 0)
          .map((c) => c.clusterId)
      );

      for (const plot of evalPlots) {
        if (!checkBuildingRequirements(ai, plot, bType, state).ok) continue;

        const inPoweredCluster = poweredCids.size === 0 || plotTouchesClusterSet(ctx, plot, poweredCids);
        if (poweredCids.size > 0 && totalBlds >= 3 && !inPoweredCluster && ai.cash < econ.buildCost + ctx.cashReserve + 380_000) {
          continue;
        }

        let totalScore = roiScore + rolePriority + supplyAdj - utilPenalty + (inPoweredCluster ? 90 : -65);

        if (def.requiredDeposit) {
          const dep = plot.deposits.find((d) => d.type === def.requiredDeposit);
          if (dep) {
            totalScore += 55 + dep.richness * 18 + (HIGH_VAL_MINERALS.has(dep.type) ? 35 : 0);
          }
        }

        if (profile.synergyWeight > 0) {
          const syn = evaluateSynergyForPlotAndType(state.plots, plot, bType, ctx.clusters);
          totalScore += syn.netPercent * profile.synergyWeight;
          if (PASSENGER_RECIPIENT_TYPES.has(bType)) {
            totalScore += ((plot.passengerDemandPercent ?? 100) - 100) * 0.45;
          }
        }

        if (SMOG_EMITTING_TYPES.has(bType)) {
          let minSensitiveDist = 99;
          for (const sc of ctx.sensitiveCoords) {
            const d = Math.abs(sc.x - plot.gridX) + Math.abs(sc.y - plot.gridY);
            if (d < minSensitiveDist) minSensitiveDist = d;
          }
          if (minSensitiveDist <= 2) totalScore -= 320;
          else if (minSensitiveDist <= 3) totalScore -= 150;
          if (plot.terrain === 'urban') totalScore -= 240;
          if (plot.terrain === 'forest' || plot.terrain === 'desert') totalScore += 18;
        }

        const plotRoadReady = isRoadExemptBuilding(bType) || hasSelfRoadAccess(ctx, plot);
        if (plotRoadReady) {
          totalScore += 210;
        } else {
          let planCost = roadPathLenCache.get(plot.id);
          if (planCost === undefined) {
            const plan = getRoadConnectionPlan(ctx, plot, plot.deposits.length > 0 ? 6 : 4);
            planCost = plan.reachable ? plan.estimatedCost : -1;
            roadPathLenCache.set(plot.id, planCost);
          }
          if (planCost < 0) continue;
          if (ai.cash - econ.buildCost < minLeft + planCost) continue;
          totalScore -= 65 + planCost / 4_000;
        }
        if (plot.hasElectricity) totalScore += 8;
        if (plot.hasWater) totalScore += 8;

        if (!bestChoice || totalScore > bestChoice.score) {
          bestChoice = { bType, plot, score: totalScore, buildCost: econ.buildCost };
        }
      }
    }

    if (!bestChoice || bestChoice.score <= 8) break;

    const chosenDef = BUILDING_DEFINITIONS[bestChoice.bType];
    if (profitGenCount >= 2 && totalBlds >= 4 && bestChoice.bType !== 'corporateHQ') {
      if (
        (chosenDef.electricityUsage > 0 && ctx.util.electricityNet < -10) ||
        (chosenDef.waterUsage > 0 && ctx.util.waterNet < -6)
      ) {
        break;
      }
    }

    if (!isRoadExemptBuilding(bestChoice.bType) && !hasSelfRoadAccess(ctx, bestChoice.plot)) {
      connectPlotWithRoadPath(ctx, bestChoice.plot, 0);
    }
    if (!isRoadExemptBuilding(bestChoice.bType) && !hasSelfRoadAccess(ctx, bestChoice.plot)) {
      continue;
    }
    if (!constructBuildingOnPlot(state, ai, bestChoice.plot, bestChoice.bType).ok) break;
    refreshOwnedSlice(ctx, true);
    ensureRoadAndBridgeConnectivity(ctx, true);

    if (ai.cash <= ctx.cashReserve + 140_000) break;
  }
}

// ─── Step 8: Expansion Loans, B2B Exchange, Auctions, Stocks & Politics ──────

function handleDiplomacyMarketAndFinance(ctx: AITurnContext): void {
  const { state, ai, profile, strategy } = ctx;
  const revGenCount = ctx.ownedBuildings.filter(
    (e) => !isUtilityBuilding(e.building.type) && e.building.type !== 'corporateHQ' && e.building.type !== 'warehouse'
  ).length;

  if (
    profile.allowsExpansionLoans &&
    !state.settings.mutators?.noLoans &&
    ai.loans.length === 0 &&
    revGenCount >= 2 &&
    ai.cashFlowPerMin > 320_000 &&
    ai.netWorth >= 5_000_000 &&
    ai.cash > 180_000 &&
    ai.cash < 520_000 &&
    ctx.ownedBuildings.length >= 4
  ) {
    const netPerTick = ai.cashFlowPerMin / 60;
    const loanPrincipal = Math.min(700_000, Math.max(300_000, Math.round(netPerTick * 75)));
    const estTickPayment = Math.round((loanPrincipal * 1.08) / 360);
    if (estTickPayment < netPerTick * 0.22) {
      takeBankLoan(state, ai, loanPrincipal, 12);
    }
  }

  const auc = state.liveAuction;
  if (
    profile.allowsAuctions &&
    revGenCount >= 2 &&
    auc &&
    auc.status === 'active' &&
    auc.highestBidderId !== ai.id &&
    auc.secondsRemaining <= 25
  ) {
    const aucPlot = ctx.plotsById.get(auc.plotId);
    const isGiantMega = Boolean(aucPlot?.building?.type.startsWith('giant'));
    if (
      aucPlot &&
      aucPlot.building &&
      !aucPlot.building.destroyedRuins &&
      (isGiantMega || (!isUtilityBuilding(aucPlot.building.type) && hasSelfRoadAccess(ctx, aucPlot)))
    ) {
      const bDef = BUILDING_DEFINITIONS[aucPlot.building.type];
      const estValue = aucPlot.price + bDef.baseCost * (isGiantMega ? 1.25 : 0.92);
      const wtpMult = isGiantMega
        ? profile.tier >= 3
          ? 1.28
          : 1.08
        : profile.tier >= 4
          ? 1.18
          : profile.tier === 3
            ? 1.02
            : 0.85;
      const nextBid = auc.bidsCount === 0 ? auc.startingBid : auc.currentBid + auc.minIncrement;
      const minKeep = isGiantMega ? Math.min(ctx.cashReserve, 220_000) : ctx.cashReserve;
      if (nextBid <= estValue * wtpMult && ai.cash - nextBid >= minKeep) {
        placeLiveAuctionBid(state, ai, auc.id, nextBid);
      }
    }
  }

  if (profile.tier >= 2 && state.tenders && state.tenders.length > 0) {
    const openTender = state.tenders.find((t) => t.status === 'open' && t.kind === 'resource_delivery');
    if (openTender) {
      const prog = openTender.deliveredByPlayer[ai.id] ?? {};
      const canDeliver = Object.entries(openTender.requirements).some(([rKey, rawNeed]) => {
        const res = rKey as ResourceType;
        const needed = rawNeed ?? 0;
        if (needed - (prog[res] ?? 0) <= 0) return false;
        const selfUse = ctx.consumedRes.get(res) ?? 0;
        return (ai.warehouseStockpile[res] ?? 0) >= Math.max(4, selfUse * 1.6);
      });
      if (canDeliver) submitTenderDelivery(state, ai, openTender.id);
    }
  }

  if (profile.tier >= 2) {
    const incomingB2B = state.contracts.find(
      (c) =>
        (c.status === 'pending' || c.status === 'proposed') &&
        c.proposerId !== ai.id &&
        (c.responderId ? c.responderId === ai.id : c.buyerId === ai.id || c.sellerId === ai.id)
    );
    if (incomingB2B) {
      const mktPrice = getResourcePrice(state, incomingB2B.resource);
      const isSelling = incomingB2B.sellerId === ai.id;
      const selfNeed = ctx.consumedRes.get(incomingB2B.resource) ?? 0;
      const selfOut = ctx.producedRes.get(incomingB2B.resource) ?? 0;
      const fair = isSelling
        ? incomingB2B.pricePerUnit >= mktPrice * 0.9 && selfOut > selfNeed + 0.5
        : incomingB2B.pricePerUnit <= mktPrice * 1.1 && selfNeed > 0.05;
      if (fair) acceptB2BContract(state, ai, incomingB2B.id);
    } else if (Math.random() < 0.14 && ctx.ownedBuildings.length > 0 && state.contracts.length < 16) {
      const surplus = ctx.util.resourceBalances.find(
        (rb) => rb.net >= 3 && RESOURCE_DEFINITIONS[rb.resource]?.tradeable !== false
      );
      const partner = state.players.find((p) => p.id !== ai.id && !p.isEliminated && !arePlayersAllied(state, p.id, ai.id));
      if (surplus && partner) {
        const mktPrice = getResourcePrice(state, surplus.resource);
        proposeB2BContract(
          state,
          ai,
          partner.id,
          surplus.resource,
          Math.max(2, Math.min(8, Math.floor(surplus.net * 0.5))),
          Math.round(mktPrice * 0.97),
          24,
          true
        );
      }
    }
  }

  if (profile.allowsStocks && revGenCount >= 3 && state.stocks && state.stocks.length > 0) {
    const buyFloor = profile.tier >= 4 ? ctx.cashReserve + 750_000 : ctx.cashReserve + 1_100_000;
    if (ai.cash > buyFloor && Math.random() < (profile.tier >= 4 ? 0.25 : 0.12)) {
      const bestBuy = state.stocks
        .filter((s) => {
          if (s.companyId === ai.id) return false;
          if ((s.holdings[s.companyId] ?? 0) < 10) return false;
          const p = state.players.find((pl) => pl.id === s.companyId);
          return Boolean(p && !p.isEliminated && p.cashFlowPerMin > 15_000);
        })
        .sort((a, b) => b.dividendPerShareTick / Math.max(1, b.sharePrice) - a.dividendPerShareTick / Math.max(1, a.sharePrice))[0];

      if (bestBuy) {
        const buyPct = profile.tier >= 4 && ai.cash > buyFloor + 650_000 ? 10 : 5;
        tradeCorporateStock(state, ai, bestBuy.companyId, buyPct);
      }
    } else if (ai.cash < ctx.cashReserve + 120_000) {
      const heldStock = state.stocks.find((s) => s.companyId !== ai.id && (s.holdings[ai.id] ?? 0) >= 5);
      if (heldStock) {
        tradeCorporateStock(state, ai, heldStock.companyId, -5);
      }
    }
  }

  if (profile.allowsPoliticsAndOps && revGenCount >= 3 && state.government && ai.cash > ctx.cashReserve + (state.settings.scenarioId === 'cold_war' ? 280_000 : 620_000)) {
    const ticksToElection = state.government.nextElectionTick - state.time.tick;
    const isColdWar = state.settings.scenarioId === 'cold_war';
    if (ticksToElection <= 16 && ticksToElection > 0 && Math.random() < (isColdWar ? 0.42 : 0.28)) {
      const preferredGov: GovernmentKind =
        ai.archetype === 'eco_innovator' || state.settings.scenarioId === 'green_transition'
          ? 'ecological'
          : strategy === 'realEstate' || ai.archetype === 'investment_fund' || ai.archetype === 'logistics_cartel'
            ? 'free_market'
            : 'interventionist';
      if (state.government.currentGov !== preferredGov) {
        lobbyGovernmentElection(state, ai, preferredGov, false);
      }
    } else if (Math.random() < (isColdWar ? 0.42 : profile.tier >= 4 ? 0.16 : 0.08)) {
      const topRival = state.players
        .filter((p) => p.id !== ai.id && !p.isEliminated)
        .sort((a, b) => b.netWorth - a.netWorth)[0];

      if ((isColdWar || profile.tier >= 4) && topRival && !arePlayersAllied(state, ai.id, topRival.id)) {
        const rivalBuilding = state.plots.find(
          (p) =>
            p.ownerId === topRival.id &&
            p.building &&
            p.building.isActive &&
            !p.building.destroyedRuins &&
            p.building.type !== 'corporateHQ'
        )?.building;
        if (isColdWar && ai.influence.military >= 25 && rivalBuilding && Math.random() < 0.45) {
          executeInfluenceAction(state, ai, 'sabotage', topRival.id, undefined, rivalBuilding.id);
        } else if (isColdWar && ai.influence.social >= 25 && Math.random() < 0.35) {
          executeInfluenceAction(state, ai, 'organize_boycott', topRival.id);
        } else if (ai.influence.military >= 15 && !ai.spiedPlayers[topRival.id]) {
          executeInfluenceAction(state, ai, 'espionage', topRival.id);
        } else if (ai.influence.financial >= 20 && ai.activeTaxReliefTicks <= 2) {
          executeInfluenceAction(state, ai, 'lobbying');
        }
      } else if (ai.influence.financial >= 20 && ai.activeTaxReliefTicks <= 2) {
        executeInfluenceAction(state, ai, 'lobbying');
      } else if (strategy === 'shadowBroker') {
        executeInfluenceAction(state, ai, 'church_donation');
      }
    }
  }
}
