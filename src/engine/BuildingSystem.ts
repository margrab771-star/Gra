import {
  CORPORATION_LEVELS,
  DIFFICULTY_PRESETS,
  GAME_CONFIG,
  GOVERNMENT_CONFIGS,
  SERVICE_VEHICLE_COST,
  TERRAIN_NAMES,
  isClosedEconomyMode,
} from '../config/gameConfig';
import { getArchetypeDefinition } from '../data/archetypes';
import { BUILDING_DEFINITIONS } from '../data/buildings';
import { PHYSICAL_WAREHOUSE_RESOURCE_LIST, RESOURCE_DEFINITIONS } from '../data/resources';
import { getCurrentLanguage } from '../i18n';
import { BUILDINGS_EN } from '../i18n/buildingsEn';
import {
  localizeCorpLevel,
  localizeResourceName,
  localizeTerrain,
} from '../i18n/dataTranslations';
import { formatGameDate, formatMoney } from '../utils/formatters';
import {
  calculateTransportCostForBuilding,
  getPlayerEntrepreneurModifiers,
  getPlayerGlobalTechModifiers,
  getResourcePrice,
} from './EconomyEngine';
import { getSafetyCoverageForPlot } from './HazardSystem';
import { calculateBuildingHRPayroll } from './HRSystem';
import { hasPlayerDiscoveredPlot, recalculateSpatialNetwork } from './PlotSystem';
import { consumeRequiredResources, evaluateNonFinancialRequirements } from './RequirementsSystem';
import { evaluateSynergyForPlotAndType, recalculateSynergiesAndPassengerDemand } from './SynergySystem';
import {
  addPlayerWarehouseStock,
  addPlotWarehouseStock,
  canTransportGoodsBetweenPlots,
  computeNetworkClusters,
  consumePlayerWarehouseStockAny,
  consumePlotWarehouseStock,
  consumeReachableWarehouseStock,
  countReachableWarehousesForPlot,
  evaluatePlotLogisticsMode,
  getPlayerUnifiedResourceStock,
  getReachableWarehouseAvailableStock,
  hasExternalMarketAccess,
  hasRoadAccess,
  isRoadExemptBuilding,
  refreshBuildingsRoadStatus,
} from './TransportSystem';
import {
  getBuildingDoneTechIds,
  getBuildingDoneTechNodes,
  getBuildingTechTree,
  stripTechTreeFromBuilding,
} from './buildingTechUtils';
export {
  getBuildingDoneTechIds,
  getBuildingDoneTechNodes,
  getBuildingTechTree,
  hasBuildingTechDone,
  stripTechTreeFromBuilding,
} from './buildingTechUtils';
import type { B2BFuelReceipt } from './ContractSystem';
export { hasRoadAccess, isRoadExemptBuilding } from './TransportSystem';

export interface WarehousePlotSummary {
  plot: Plot;
  building: Building;
  capacity: number;
  used: number;
}

export interface PlayerWarehouseSummary {
  warehouses: WarehousePlotSummary[];
  totalCapacity: number;
  totalUsed: number;
  totalStockpileUsed: number;
}

export function getResourceStorageSplitPercent(
  player: Player,
  resource: ResourceType
): number {
  if (
    resource === 'electricity' ||
    resource === 'water' ||
    RESOURCE_DEFINITIONS[resource]?.tradeable === false
  ) {
    return 0;
  }
  const alloc = player.stockpileAllocation;
  if (!alloc) return 0;
  const raw = alloc.byResource?.[resource] ?? alloc.globalPercent ?? 0;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

function getPlotLocationStockUsed(player: Player, plotId: string): number {
  const locMap = player.stockLocations?.[plotId];
  if (!locMap) return 0;
  let sum = 0;
  for (const v of Object.values(locMap)) {
    if ((v ?? 0) > 0) sum += v ?? 0;
  }
  return sum;
}

function getPlotLocationStockForResource(
  player: Player,
  plotId: string,
  resource: ResourceType
): number {
  return Math.max(0, player.stockLocations?.[plotId]?.[resource] ?? 0);
}

export const BASE_CENTRAL_STORAGE_CAPACITY = 500;
export const BASE_PER_RESOURCE_STORAGE_CAPACITY = BASE_CENTRAL_STORAGE_CAPACITY;

export function getPlayerResourceStockUsed(player: Player, resource: ResourceType): number {
  return getPlayerUnifiedResourceStock(player, resource);
}

export function getPlayerTotalStockUsed(player: Player): number {
  let total = 0;
  for (const [k, v] of Object.entries(player.warehouseStockpile ?? {})) {
    if (k === 'electricity' || k === 'water') continue;
    if ((v ?? 0) > 0) total += v ?? 0;
  }
  return Number(total.toFixed(1));
}

export function getPlayerTotalStockCapacity(state: GameState, player: Player): number {
  let extra = 0;
  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (
      p.ownerId !== player.id ||
      !p.building ||
      p.building.destroyedRuins ||
      (p.building.type !== 'warehouse' && p.building.type !== 'coldStorage')
    ) {
      continue;
    }
    extra += Math.max(1, p.building.storageCapacity || 600);
  }
  return BASE_CENTRAL_STORAGE_CAPACITY + extra;
}

/**
 * Niezależny limit pojemności na KAŻDY typ surowca (zapobiega blokowaniu stali/uranu przez zapas innego towaru).
 */
export function getPlayerResourceStockCap(state: GameState, player: Player): number {
  return getPlayerTotalStockCapacity(state, player);
}

export function getPlayerWarehouseCapacitySummary(
  state: GameState,
  player: Player
): PlayerWarehouseSummary {
  const warehouses: WarehousePlotSummary[] = [];
  let builtCapacity = 0;
  let totalUsed = 0;

  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (
      p.ownerId !== player.id ||
      !p.building ||
      p.building.destroyedRuins ||
      (p.building.type !== 'warehouse' && p.building.type !== 'coldStorage')
    ) {
      continue;
    }
    const used = getPlotLocationStockUsed(player, p.id);
    const capacity = Math.max(1, p.building.storageCapacity || 600);
    builtCapacity += capacity;
    totalUsed += used;
    warehouses.push({
      plot: p,
      building: p.building,
      capacity,
      used: Number(used.toFixed(1)),
    });
  }

  const totalStockpileUsed = getPlayerTotalStockUsed(player);

  return {
    warehouses,
    totalCapacity: BASE_CENTRAL_STORAGE_CAPACITY + builtCapacity,
    totalUsed: Number(totalUsed.toFixed(1)),
    totalStockpileUsed,
  };
}

export interface PowerPlantFuelSpec {
  primaryResource: ResourceType;
  acceptedResources: ResourceType[];
  consumptionPerTick: number;
  maxStock: number;
  label: string;
}

export function getPowerPlantFuelSpec(type: BuildingType): PowerPlantFuelSpec | null {
  switch (type) {
    case 'coalPowerPlant':
      return {
        primaryResource: 'coal',
        acceptedResources: ['coal'],
        consumptionPerTick: 7.5,
        maxStock: 36,
        label: 'Węgiel',
      };
    case 'gasPowerPlant':
      return {
        primaryResource: 'fuel',
        acceptedResources: ['fuel', 'oil'],
        consumptionPerTick: 3.5,
        maxStock: 18,
        label: 'Paliwo / Ropa',
      };
    case 'nuclearPowerPlant':
      return {
        primaryResource: 'uranium',
        acceptedResources: ['uranium'],
        consumptionPerTick: 2.2,
        maxStock: 12,
        label: 'Uran',
      };
    case 'fusionReactor':
      return {
        primaryResource: 'lithium',
        acceptedResources: ['lithium', 'rareMetals'],
        consumptionPerTick: 1.5,
        maxStock: 9,
        label: 'Lit / Metale ziem rzadkich',
      };
    default:
      return null;
  }
}

export interface InputBufferSpec {
  resource: ResourceType;
  acceptedResources: ResourceType[];
  consumptionPerTick: number;
  maxStock: number;
  isPowerFuel: boolean;
  label: string;
}

export function getPhysicalInputSpecsForBuilding(type: BuildingType): InputBufferSpec[] {
  const specs: InputBufferSpec[] = [];
  const fuelSpec = getPowerPlantFuelSpec(type);
  if (fuelSpec) {
    specs.push({
      resource: fuelSpec.primaryResource,
      acceptedResources: fuelSpec.acceptedResources,
      consumptionPerTick: fuelSpec.consumptionPerTick,
      maxStock: fuelSpec.maxStock,
      isPowerFuel: true,
      label: fuelSpec.label,
    });
  }

  const def = BUILDING_DEFINITIONS[type];
  if (!def?.inputs) return specs;

  for (const [resKey, rawQty] of Object.entries(def.inputs)) {
    const res = resKey as ResourceType;
    if (res === 'water' || res === 'electricity') continue;
    if (fuelSpec && (res === fuelSpec.primaryResource || fuelSpec.acceptedResources.includes(res))) {
      continue;
    }
    const qty = Number(rawQty ?? 0);
    if (qty <= 0) continue;
    const rDef = RESOURCE_DEFINITIONS[res];
    specs.push({
      resource: res,
      acceptedResources: [res],
      consumptionPerTick: qty,
      maxStock: Math.max(4, Number((qty * 5).toFixed(1))),
      isPowerFuel: false,
      label: rDef?.name ?? res,
    });
  }
  return specs;
}

export function ensureBuildingInputBuffers(building: Building, seedRatio = 0.5): void {
  const specs = getPhysicalInputSpecsForBuilding(building.type);
  if (specs.length === 0) return;
  if (!building.inputBuffers) {
    building.inputBuffers = {};
  }
  for (const spec of specs) {
    const existing = building.inputBuffers[spec.resource];
    if (!existing) {
      const initialStored = spec.isPowerFuel
        ? (building.fuelStored ?? Number((spec.maxStock * seedRatio).toFixed(2)))
        : Number((spec.maxStock * seedRatio).toFixed(2));
      building.inputBuffers[spec.resource] = {
        stored: Math.max(0, Math.min(spec.maxStock, initialStored)),
        max: spec.maxStock,
        sourceMode: spec.isPowerFuel ? (building.fuelSourceMode ?? 'none') : 'none',
      };
    } else {
      // Zachowaj dynamicznie przeskalowaną pojemność bufora (poziom/załoga/wydajność), aby nigdy nie ucinać i nie niszczyć dostarczonego wsadu!
      const effectiveMax = spec.isPowerFuel
        ? Math.max(spec.maxStock, building.fuelMax ?? 0, existing.max || 0)
        : Math.max(spec.maxStock, existing.max || 0);
      existing.max = effectiveMax;
      existing.stored = Math.max(0, Math.min(effectiveMax, existing.stored));
    }
  }
}

export function toggleEmergencyFuelImport(
  building: Building
): { ok: boolean; enabled: boolean; message: string } {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const specs = getPhysicalInputSpecsForBuilding(building.type);
  if (specs.length === 0) {
    return {
      ok: false,
      enabled: false,
      message: en
        ? 'This facility does not require physical feedstock inputs.'
        : 'Ten obiekt nie zużywa fizycznych surowców wsadowych.',
    };
  }
  building.emergencyMarketImport = !building.emergencyMarketImport;
  const bName = en ? BUILDINGS_EN[building.type]?.name ?? building.name : building.name;
  const labels = specs
    .map((s) => localizeResourceName(s.resource, s.label, lang))
    .join(', ');
  return {
    ok: true,
    enabled: Boolean(building.emergencyMarketImport),
    message: building.emergencyMarketImport
      ? en
        ? `Enabled emergency market import (${labels}, +35% markup) for ${bName}.`
        : `Włączono awaryjny import z rynku (${labels}, +35% narzutu) dla ${bName}.`
      : en
        ? `Switched ${bName} to own-warehouse feedstock only (emergency import OFF).`
        : `Przełączono ${bName} na zasilanie wyłącznie z własnych magazynów (import awaryjny WYŁ).`,
  };
}
import type {
  ActiveFuelDelivery,
  Building,
  BuildingType,
  CloneBlueprint,
  CorporationLevel,
  EmergencyServiceKind,
  GameState,
  Player,
  Plot,
  ResourceType,
  ScenarioId,
} from './types';

export const MISSILE_WARFARE_ONLY_BUILDINGS = new Set<BuildingType>([
  'missileSilo',
  'antiMissileShield',
]);

export function isBuildingAllowedInScenario(
  buildingType: BuildingType,
  scenarioId?: ScenarioId
): boolean {
  if (MISSILE_WARFARE_ONLY_BUILDINGS.has(buildingType)) {
    return scenarioId === 'missile_warfare';
  }
  return true;
}

export function computeCorporationLevel(state: GameState, player: Player): CorporationLevel {
  const ownedBlds = state.plots.filter((p) => p.ownerId === player.id && p.building).map((p) => p.building!);
  const count = ownedBlds.length;
  const hasHighSchool = ownedBlds.some((b) => b.type === 'highSchool' || b.type === 'university');
  const hasUniv = ownedBlds.some((b) => b.type === 'university');
  const hasLab = ownedBlds.some((b) => b.type === 'rdLab');

  if (player.netWorth >= 17_000_000 && count >= 8 && hasLab) return 5;
  if (player.netWorth >= 11_500_000 && count >= 6 && hasUniv) return 4;
  if (player.netWorth >= 7_800_000 && count >= 4 && hasHighSchool) return 3;
  if (player.netWorth >= 5_400_000 && count >= 2) return 2;
  return 1;
}

export function createScenarioPrebuiltBuilding(
  state: GameState,
  plot: Plot,
  ownerId: string,
  buildingType: BuildingType,
  opts?: {
    level?: number;
    condition?: number;
    workers?: number;
    workerSkill?: number;
    isActive?: boolean;
    hqVariant?: Building['hqVariant'];
    fuelLevelPercent?: number;
  }
): Building {
  const def = BUILDING_DEFINITIONS[buildingType];
  const condition = Math.max(5, Math.min(100, opts?.condition ?? 80));
  const damagePercent = Math.max(0, 100 - condition);
  const fuelSpec = getPowerPlantFuelSpec(buildingType);
  const hasPhysicalInputs = getPhysicalInputSpecsForBuilding(buildingType).length > 0;
  const defaultStockpileOutput =
    buildingType === 'recyclingPlant' || buildingType === 'plasmaGasificationPlant';
  const roadOk = isRoadExemptBuilding(buildingType) || hasRoadAccess(state, plot, ownerId);
  const isFleetStation =
    buildingType === 'fireStation' ||
    buildingType === 'hazmatBase' ||
    buildingType === 'hospital' ||
    buildingType === 'policeStation';
  const fleetType: EmergencyServiceKind | undefined =
    buildingType === 'fireStation'
      ? 'fire'
      : buildingType === 'hazmatBase'
        ? 'hazmat'
        : buildingType === 'hospital'
          ? 'medical'
          : buildingType === 'policeStation'
            ? 'police'
            : undefined;

  const building: Building = {
    id: `scn_bld_${plot.gridX}_${plot.gridY}_${ownerId.slice(-4)}`,
    type: buildingType,
    plotId: plot.id,
    ownerId,
    name: def.name,
    category: def.category,
    icon: def.icon,
    level: opts?.level ?? 1,
    visualTier: buildingType.startsWith('giant') ? 4 : buildingType === 'corporateHQ' ? 1 : 0,
    upgradeFlashTicks: 0,
    condition,
    damagePercent,
    autoRepairEnabled: false,
    autoRepairThreshold: 40,
    insured: false,
    insuranceClaimsCount: 0,
    strikeTicks: 0,
    hqVariant: buildingType === 'corporateHQ' ? (opts?.hqVariant ?? 'classic') : undefined,
    workers: opts?.workers ?? Math.max(1, Math.round(def.maxWorkers * 0.72)),
    maxWorkers: def.maxWorkers,
    workerSkill: opts?.workerSkill ?? 48,
    efficiency: opts?.isActive === false ? 0 : Math.round(condition),
    isActive: opts?.isActive ?? true,
    selected: false,
    stockpileOutput: defaultStockpileOutput,
    storage: {},
    storageCapacity: def.storageCapacity,
    unlockedTechIds: [],
    activeResearchId: null,
    activeResearchProgress: 0,
    revenue: 0,
    costs: {
      inputs: 0,
      wages: 0,
      zus: 0,
      energy: 0,
      water: 0,
      transport: 0,
      maintenance: 0,
      environmentalFine: 0,
      taxes: 0,
      total: 0,
    },
    netProfit: 0,
    productionPerTick: {},
    consumptionPerTick: {},
    status: {
      noPower: false,
      noWater: false,
      breakdown: condition < 30,
      storageFull: false,
      upgradeActive: false,
      understaffed: false,
      droughtHit: false,
      boycotted: false,
      onFire: false,
      hazmatIncident: false,
      noRoadLink: !roadOk,
      robberyActive: false,
      missingInputs: false,
      sewageCrisis: false,
      wasteCrisis: false,
      disasterStruck: false,
      noFuel: false,
    },
    fuelResource: fuelSpec?.primaryResource,
    fuelMax: fuelSpec?.maxStock,
    fuelStored: fuelSpec
      ? Number((fuelSpec.maxStock * ((opts?.fuelLevelPercent ?? 60) / 100)).toFixed(2))
      : undefined,
    fuelLevel: fuelSpec ? (opts?.fuelLevelPercent ?? 60) : undefined,
    fuelSourceMode: fuelSpec ? 'none' : undefined,
    emergencyMarketImport: hasPhysicalInputs ? false : undefined,
    missingInputResources: [],
    activeHazard: null,
    hasRoadConnection: roadOk,
    logisticsMode: roadOk ? 'road' : 'isolated',
    fleetSize: isFleetStation ? 1 : undefined,
    maxFleetSize: isFleetStation ? 3 : undefined,
    fleetType,
    crimeLevel: plot.crimeScore,
    sabotagedTicks: 0,
    boycottedTicks: 0,
  };
  ensureBuildingInputBuffers(building);
  plot.building = building;
  return building;
}

export function checkBuildingRequirements(
  player: Player,
  plot: Plot,
  buildingType: BuildingType,
  state: GameState
): { ok: boolean; reason?: string } {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const def = BUILDING_DEFINITIONS[buildingType];
  if (!def) return { ok: false, reason: en ? 'Unknown structure type.' : 'Nieznany typ struktury.' };
  const bName = en ? BUILDINGS_EN[buildingType]?.name ?? def.name : def.name;
  if (def.hiddenFromBuildMenu) {
    return {
      ok: false,
      reason: en
        ? `"${bName}" is a unique Fallen Giant Mega-Structure acquired exclusively via Syndicate auctions.`
        : `Obiekt "${bName}" jest unikatową Mega-Strukturą Upadłego Giganta zdobywaną wyłącznie na aukcjach Syndykatu.`,
    };
  }
  if (!isBuildingAllowedInScenario(buildingType, state.settings.scenarioId)) {
    return {
      ok: false,
      reason: en
        ? `"${bName}" is exclusive to the Missile Warfare scenario.`
        : `Obiekt "${bName}" jest dostępny wyłącznie w scenariuszu Wojna Rakietowa.`,
    };
  }
  if (state.settings.weeklyBannedBuildings?.includes(buildingType)) {
    return {
      ok: false,
      reason: en
        ? `Weekly Challenge rules prohibit constructing "${bName}".`
        : `Reguły Wyzwania Tygodnia zakazują budowy obiektu "${bName}".`,
    };
  }
  if (state.settings.scenarioId === 'green_transition' && state.greenTransitionEntered && buildingType === 'wasteIncinerator') {
    return {
      ok: false,
      reason: en
        ? 'Green Transition scenario: new waste incinerators are banned!'
        : 'Scenariusz Zielona Transformacja: zakaz budowy nowych spalarni odpadów!',
    };
  }
  if (def.requiredCosmeticUnlockId) {
    const ownedMonuments = player.playerCard?.unlockedMonumentIds ?? [];
    if (!ownedMonuments.includes(buildingType)) {
      if (buildingType === 'season1DominionSpire') {
        return {
          ok: false,
          reason: en
            ? '🔒 Reward: Season 1 Battle Pass (Tier 30)'
            : '🔒 Nagroda: Karnet Sezon 1 (Poz. 30)',
        };
      }
      return {
        ok: false,
        reason: en
          ? `Monument "${bName}" must be unlocked in Season 1 Pass or CEO Shop.`
          : `Dekoracja "${bName}" wymaga odblokowania w Karnecie Sezonu 1 lub Sklepie Prezesa.`,
      };
    }
  }
  const requiredCorpLevelEffective =
    state.settings.scenarioId === 'missile_warfare' && buildingType === 'missileSilo'
      ? 1
      : def.requiredCorpLevel;
  if (player.corporationLevel < requiredCorpLevelEffective) {
    const lvlInfo = localizeCorpLevel(CORPORATION_LEVELS[requiredCorpLevelEffective], lang);
    return {
      ok: false,
      reason: en
        ? `Requires Corporation Level ${requiredCorpLevelEffective} (${lvlInfo.name}: ${lvlInfo.requiresTechOrEdu}).`
        : `Wymaga Poziomu Korporacji ${requiredCorpLevelEffective} (${lvlInfo.name}: ${lvlInfo.requiresTechOrEdu}).`,
    };
  }
  if (buildingType === 'missileSilo') {
    const siloCount = state.plots.filter(
      (p) => p.ownerId === player.id && p.building?.type === 'missileSilo' && !p.building.destroyedRuins
    ).length;
    if (siloCount >= 2) {
      return {
        ok: false,
        reason: en
          ? 'Maximum limit reached: 2 active Missile Silos per corporation.'
          : 'Osiągnięto limit maksymalnie 2 aktywnych Silosów Rakietowych na firmę.',
      };
    }
  }
  if (plot.ownerId !== player.id) {
    return { ok: false, reason: en ? 'You do not own this plot.' : 'Działka nie należy do Ciebie.' };
  }
  if ((plot.irradiatedTicks ?? 0) > 0) {
    return {
      ok: false,
      reason: en
        ? `Plot contaminated by nuclear fallout (${plot.irradiatedTicks} ticks remaining).`
        : `Działka skażona promieniowaniem nuklearnym (jeszcze ${plot.irradiatedTicks} tur).`,
    };
  }
  if (plot.building !== null) {
    return { ok: false, reason: en ? 'A facility already occupies this plot.' : 'Na działce stoi już obiekt.' };
  }
  if (
    buildingType === 'corporateHQ' &&
    state.plots.some((p) => p.ownerId === player.id && p.building?.type === 'corporateHQ')
  ) {
    return {
      ok: false,
      reason: en
        ? 'You may own only one Corporate HQ per empire.'
        : 'Możesz posiadać tylko jedną Siedzibę Główną (HQ) na imperium.',
    };
  }
  if (
    buildingType === 'season1DominionSpire' &&
    state.plots.some((p) => p.ownerId === player.id && p.building?.type === 'season1DominionSpire')
  ) {
    return {
      ok: false,
      reason: en
        ? 'You may build only one Season 1 Dominion Spire per corporation.'
        : 'Możesz wybudować tylko jedną Wieżę Dominacji Sezonu 1 na korporację.',
    };
  }
  if (!def.requiredTerrain.includes(plot.terrain)) {
    const allowed = def.requiredTerrain
      .map((t) => localizeTerrain(t, TERRAIN_NAMES[t], lang))
      .join(', ');
    return {
      ok: false,
      reason: en ? `Required terrain: ${allowed}.` : `Wymagany teren: ${allowed}.`,
    };
  }
  if (def.requiredDeposit) {
    const hasDeposit =
      hasPlayerDiscoveredPlot(plot, player.id, player, state) &&
      plot.deposits.some((d) => d.type === def.requiredDeposit);
    if (!hasDeposit) {
      const rd = RESOURCE_DEFINITIONS[def.requiredDeposit];
      const genName = en ? localizeResourceName(def.requiredDeposit, rd.name, 'en') : rd.genitiveName;
      return {
        ok: false,
        reason: en
          ? `Requires a discovered ${genName} deposit. Run a Geological Survey to inspect the tile.`
          : `Wymaga odkrytego złoża ${genName}. Wykonaj Badanie Geologiczne, aby sprawdzić grunt.`,
      };
    }
  }

  const reqEval = evaluateNonFinancialRequirements(def.requirements, player, state, undefined, plot);
  if (!reqEval.allMet) {
    const firstMissing = reqEval.items.find((i) => !i.met);
    return {
      ok: false,
      reason: firstMissing?.label ?? (en ? 'Requirements not met.' : 'Niespełnione wymagania.'),
    };
  }

  const buildPrice = getBuildingConstructionCost(buildingType, state, player);
  if (player.cash < buildPrice) {
    return {
      ok: false,
      reason: en ? `Insufficient funds (${formatMoney(buildPrice)}).` : `Brak kapitału (${formatMoney(buildPrice)}).`,
    };
  }
  return { ok: true };
}

export function getBuildingConstructionCost(
  buildingType: BuildingType,
  state: GameState,
  player: Player,
  reservedWarehouseStock?: Partial<Record<ResourceType, number>>
): number {
  const def = BUILDING_DEFINITIONS[buildingType];
  const mods = getPlayerEntrepreneurModifiers(state, player);
  const archMods = getArchetypeDefinition(player.archetype).modifiers;
  let buildMult = 1.0;
  if (def.category === 'mining' || def.category === 'processing') {
    buildMult *= archMods.heavyBuildCostMult;
  }
  if (buildingType === 'coalPowerPlant' || buildingType === 'coalMine' || buildingType === 'wasteIncinerator' || def.category === 'processing') {
    buildMult *= archMods.coalHeavyCostMult;
  }
  if (buildingType === 'rdLab' || buildingType === 'university' || buildingType === 'dataCenter') {
    buildMult *= archMods.labPatentCostMult;
  }
  if (buildingType === 'busDepot' || buildingType === 'metroStation' || buildingType === 'trainStation' || buildingType === 'passengerTerminal' || buildingType === 'warehouse') {
    buildMult *= archMods.passengerFleetCostMult;
  }
  if (state.government?.currentGov === 'free_market') {
    buildMult *= 0.92;
  }
  let materialsCost = 0;
  for (const [res, qty] of Object.entries(def.buildConstructionInputs)) {
    if (!qty) continue;
    const resType = res as ResourceType;
    const stock = getPlayerUnifiedResourceStock(player, resType);
    const usable = Math.max(0, stock - (reservedWarehouseStock?.[resType] ?? 0));
    const missing = Math.max(0, qty - usable);
    materialsCost += missing * getResourcePrice(state, resType) * (1 - mods.buyPriceDiscount);
  }
  return Math.round(def.baseCost * buildMult + materialsCost);
}

export function constructBuildingOnPlot(
  state: GameState,
  player: Player,
  plot: Plot,
  buildingType: BuildingType,
  reservedWarehouseStock?: Partial<Record<ResourceType, number>>
): { ok: boolean; error?: string; building?: Building } {
  const check = checkBuildingRequirements(player, plot, buildingType, state);
  if (!check.ok) return { ok: false, error: check.reason };

  const def = BUILDING_DEFINITIONS[buildingType];
  const totalCost = getBuildingConstructionCost(buildingType, state, player, reservedWarehouseStock);

  for (const [resKey, qty] of Object.entries(def.buildConstructionInputs)) {
    const res = resKey as ResourceType;
    if (!qty) continue;
    const avail = getPlayerUnifiedResourceStock(player, res);
    const usable = Math.max(0, avail - (reservedWarehouseStock?.[res] ?? 0));
    const consumeQty = Math.min(qty, usable);
    if (consumeQty > 0.001) {
      consumePlayerWarehouseStockAny(player, res, consumeQty);
    }
  }

  player.cash -= totalCost;

  const initialWorkers = Math.max(1, Math.round(def.maxWorkers * 0.65));
  const roadOk = isRoadExemptBuilding(buildingType) || hasRoadAccess(state, plot, player.id);
  const rawLogiMode = roadOk ? evaluatePlotLogisticsMode(state, player.id, plot) : 'isolated';
  const logiMode: Building['logisticsMode'] = !roadOk
    ? 'isolated'
    : rawLogiMode === 'isolated'
      ? 'road'
      : rawLogiMode;

  const isFleetStation =
    buildingType === 'fireStation' ||
    buildingType === 'hazmatBase' ||
    buildingType === 'hospital' ||
    buildingType === 'policeStation';
  const fleetType: EmergencyServiceKind | undefined =
    buildingType === 'fireStation'
      ? 'fire'
      : buildingType === 'hazmatBase'
        ? 'hazmat'
        : buildingType === 'hospital'
          ? 'medical'
          : buildingType === 'policeStation'
            ? 'police'
            : undefined;

  const fuelSpec = getPowerPlantFuelSpec(buildingType);
  const hasPhysicalInputs = getPhysicalInputSpecsForBuilding(buildingType).length > 0;
  const defaultStockpileOutput =
    buildingType === 'recyclingPlant' || buildingType === 'plasmaGasificationPlant';

  const building: Building = {
    id: `bld_${plot.gridX}_${plot.gridY}_${Date.now().toString(36)}`,
    type: buildingType,
    plotId: plot.id,
    ownerId: player.id,
    name: def.name,
    category: def.category,
    icon: def.icon,
    level: 1,
    visualTier:
      buildingType === 'corporateHQ'
        ? Math.min(3, Math.floor((player.corporationLevel - 1) * 0.75))
        : 0,
    upgradeFlashTicks: 0,
    condition: 100,
    damagePercent: 0,
    autoRepairEnabled: player.defaultAutoRepair.enabled,
    autoRepairThreshold: player.defaultAutoRepair.threshold,
    insured: false,
    insuranceClaimsCount: 0,
    strikeTicks: 0,
    hqVariant: buildingType === 'corporateHQ' ? (player.hqVariant ?? 'classic') : undefined,
    workers: initialWorkers,
    maxWorkers: def.maxWorkers,
    workerSkill: 40,
    efficiency: 100,
    isActive: true,
    selected: false,
    stockpileOutput: defaultStockpileOutput,
    storage: {},
    storageCapacity: def.storageCapacity,
    unlockedTechIds: [],
    activeResearchId: null,
    activeResearchProgress: 0,
    revenue: 0,
    costs: {
      inputs: 0,
      wages: 0,
      zus: 0,
      energy: 0,
      water: 0,
      transport: 0,
      maintenance: 0,
      environmentalFine: 0,
      taxes: 0,
      total: 0,
    },
    netProfit: 0,
    productionPerTick: {},
    consumptionPerTick: {},
    status: {
      noPower: false,
      noWater: false,
      breakdown: false,
      storageFull: false,
      upgradeActive: false,
      understaffed: false,
      droughtHit: false,
      boycotted: false,
      onFire: false,
      hazmatIncident: false,
      noRoadLink: !roadOk,
      robberyActive: false,
      missingInputs: false,
      sewageCrisis: false,
      wasteCrisis: false,
      disasterStruck: false,
      noFuel: false,
    },
    fuelResource: fuelSpec?.primaryResource,
    fuelMax: fuelSpec?.maxStock,
    fuelStored: fuelSpec ? Number((fuelSpec.maxStock * 0.5).toFixed(2)) : undefined,
    fuelLevel: fuelSpec ? 50 : undefined,
    fuelSourceMode: fuelSpec ? 'none' : undefined,
    emergencyMarketImport: hasPhysicalInputs ? false : undefined,
    missingInputResources: [],
    activeHazard: null,
    hasRoadConnection: roadOk,
    logisticsMode: logiMode,
    fleetSize: isFleetStation ? 2 : undefined,
    maxFleetSize: isFleetStation ? 3 : undefined,
    fleetType,
    crimeLevel: plot.crimeScore,
    sabotagedTicks: 0,
    boycottedTicks: 0,
  };

  ensureBuildingInputBuffers(building);
  plot.building = building;
  if (buildingType === 'warehouse' && !player.stockpileAllocation) {
    player.stockpileAllocation = {
      globalPercent: player.isAI ? 15 : 30,
      byResource: {},
    };
  }
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);
  refreshBuildingsRoadStatus(state);
  recalculateSynergiesAndPassengerDemand(state);
  return { ok: true, building };
}

export function demolishBuildingOnPlot(
  state: GameState,
  player: Player,
  plot: Plot
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (plot.ownerId !== player.id || !plot.building) {
    return {
      ok: false,
      error: en ? 'No own facility on this plot to demolish.' : 'Brak własnego budynku do wyburzenia.',
    };
  }
  const def = BUILDING_DEFINITIONS[plot.building.type];
  if (plot.building.destroyedRuins) {
    const clearanceCost = Math.max(5_000, Math.round(def.baseCost * 0.12));
    if (player.cash < clearanceCost) {
      return {
        ok: false,
        error: en
          ? `Clearing disaster ruins costs ${formatMoney(clearanceCost)}.`
          : `Uprzątnięcie ruin po katastrofie kosztuje ${formatMoney(clearanceCost)}.`,
      };
    }
    player.cash -= clearanceCost;
  } else {
    const refund = Math.round(def.baseCost * 0.35 * (plot.building.condition / 100));
    player.cash += refund;
  }
  plot.building = null;
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);
  refreshBuildingsRoadStatus(state);
  recalculateSynergiesAndPassengerDemand(state);
  return { ok: true };
}

// ─── Zaawansowane Klonowanie 1:1 (Blueprint bez żadnych rabatów) i Polisa ────

export function computeCloneBlueprint(
  state: GameState,
  player: Player,
  source: Building,
  includeUpgrades = true
): CloneBlueprint {
  const doneNodes = includeUpgrades ? getBuildingDoneTechNodes(source) : [];
  // Bez omijania czasu badań i bez kradzieży wyższych tierów: klonowanie kolejkuje wyłącznie 1. kwalifikujący się moduł
  const starterTree = BUILDING_DEFINITIONS[source.type]?.internalTechTree ?? [];
  const firstQueueableNode = includeUpgrades
    ? doneNodes.find((n) => {
        const defNode = starterTree.find((d) => d.id === n.id);
        return Boolean(defNode && defNode.prerequisites.length === 0);
      })
    : undefined;
  const upgradeReserved: Partial<Record<ResourceType, number>> =
    firstQueueableNode?.requirements?.requiredResources
      ? { ...firstQueueableNode.requirements.requiredResources }
      : {};
  const baseCost = getBuildingConstructionCost(source.type, state, player, upgradeReserved);
  const unlockedTechIds = firstQueueableNode ? [firstQueueableNode.id] : [];
  const entMods = getPlayerEntrepreneurModifiers(state, player);
  const upgradesCost = firstQueueableNode
    ? Math.round(firstQueueableNode.cost * (1 - entMods.researchDiscount))
    : 0;

  let fleetCost = 0;
  const initialDefaultFleet = source.fleetType ? 2 : 0;
  const copiedFleet = includeUpgrades ? (source.fleetSize ?? initialDefaultFleet) : initialDefaultFleet;
  const extraVehicles = Math.max(0, copiedFleet - initialDefaultFleet);
  if (includeUpgrades && source.fleetType && extraVehicles > 0) {
    const vehicleCost = SERVICE_VEHICLE_COST[source.fleetType] ?? 55_000;
    fleetCost = extraVehicles * vehicleCost;
  }

  return {
    buildingType: source.type,
    unlockedTechIds,
    fleetSize: copiedFleet,
    insured: Boolean(source.insured),
    stockpileOutput: source.stockpileOutput,
    autoRepairEnabled: source.autoRepairEnabled,
    autoRepairThreshold: source.autoRepairThreshold,
    baseCost,
    upgradesCost,
    fleetCost,
    totalCost: baseCost + upgradesCost + fleetCost,
    includeUpgrades,
  };
}

export function cloneBuildingOnPlot(
  state: GameState,
  player: Player,
  targetPlot: Plot,
  source: Building,
  includeUpgrades: boolean
): { ok: boolean; error?: string; building?: Building; blueprint?: CloneBlueprint } {
  const en = getCurrentLanguage() === 'en';
  const def = BUILDING_DEFINITIONS[source.type];
  if (!def || source.type === 'corporateHQ' || source.type === 'season1DominionSpire' || def.hiddenFromBuildMenu) {
    return {
      ok: false,
      error: en
        ? 'Unique or special structures cannot be cloned.'
        : 'Unikalnych lub specjalnych struktur nie można klonować.',
    };
  }
  if (source.destroyedRuins) {
    return { ok: false, error: en ? 'Cannot clone collapsed ruins.' : 'Nie można sklonować zawalonych ruin.' };
  }
  const check = checkBuildingRequirements(player, targetPlot, source.type, state);
  if (!check.ok) return { ok: false, error: check.reason };

  const blueprint = computeCloneBlueprint(state, player, source, includeUpgrades);

  // Zarezerwuj wymagane surowce na pierwsze ulepszenie, aby budowa bazy nie zabrała ich przed startBuildingTechResearch
  const upgradeReserved: Partial<Record<ResourceType, number>> = {};

  // Zweryfikuj wszystkie wymagania technologiczne/zasobowe dla modułów w planie klonowania
  if (includeUpgrades && blueprint.unlockedTechIds.length > 0) {
    const starterTree = def.internalTechTree ?? [];
    for (const nodeId of blueprint.unlockedTechIds) {
      const nodeDef = starterTree.find((n) => n.id === nodeId);
      if (!nodeDef) continue;
      const reqEval = evaluateNonFinancialRequirements(nodeDef.requirements, player, state, undefined, targetPlot);
      if (!reqEval.allMet) {
        const first = reqEval.items.find((i) => !i.met);
        return {
          ok: false,
          error: first
            ? en
              ? `Clone upgrade requirement unmet: ${first.label}`
              : `Niespełniony warunek ulepszenia przy klonowaniu: ${first.label}`
            : en
              ? 'Upgrade prerequisites are not met for cloning.'
              : 'Nie spełniono wymagań technologicznych ulepszeń do klonowania.',
        };
      }
      if (nodeDef.requirements?.requiredResources) {
        for (const [rk, rq] of Object.entries(nodeDef.requirements.requiredResources)) {
          if (!rq) continue;
          const r = rk as ResourceType;
          upgradeReserved[r] = (upgradeReserved[r] ?? 0) + rq;
        }
      }
    }
  }

  if (player.cash < blueprint.totalCost) {
    return {
      ok: false,
      error: en
        ? `1:1 Cloning requires the full budget of ${formatMoney(blueprint.totalCost)} (base + queued upgrade + fleet).`
        : `Klonowanie 1:1 wymaga pełnego budżetu ${formatMoney(blueprint.totalCost)} (baza + kolejkowane ulepszenie + flota).`,
    };
  }

  // Odejmij koszt dodatkowej floty, baza zostanie pobrana przez constructBuildingOnPlot,
  // a 1. ulepszenie zostanie uruchomione uczciwie z pełnym czasem wdrożenia (bez omijania researchTicks!)
  const fleetCost = blueprint.fleetCost;
  player.cash -= fleetCost;
  const res = constructBuildingOnPlot(state, player, targetPlot, source.type, upgradeReserved);
  if (!res.ok || !res.building) {
    player.cash += fleetCost;
    return { ok: false, error: res.error };
  }

  const cloned = res.building;
  cloned.autoRepairEnabled = blueprint.autoRepairEnabled;
  cloned.autoRepairThreshold = blueprint.autoRepairThreshold;
  cloned.stockpileOutput = blueprint.stockpileOutput;
  cloned.insured = blueprint.insured;

  if (includeUpgrades && cloned.fleetType && blueprint.fleetSize > (cloned.fleetSize ?? 0)) {
    const maxAllowedFleet = Math.max(cloned.maxFleetSize ?? 3, 3);
    cloned.fleetSize = Math.min(maxAllowedFleet, blueprint.fleetSize);
  }

  if (includeUpgrades && blueprint.unlockedTechIds.length > 0) {
    const firstNodeId = blueprint.unlockedTechIds[0];
    // Uruchom normalne badanie/wdrożenie modułu z pełnym czasem researchTicks i pobraniem wymaganych materiałów
    const techStartRes = startBuildingTechResearch(cloned, player, firstNodeId, state, targetPlot);
    if (!techStartRes.ok && techStartRes.error) {
      return { ok: true, building: cloned, blueprint, error: techStartRes.error };
    }
  }

  recalculateSpatialNetwork(state.plots);
  recalculateSynergiesAndPassengerDemand(state);
  return { ok: true, building: cloned, blueprint };
}

export function getInsurancePremiumPerTick(building: Building): number {
  const def = BUILDING_DEFINITIONS[building.type];
  const claims = building.insuranceClaimsCount ?? 0;
  return Math.max(250, Math.round(def.baseCost * 0.0014 * (1 + claims * 0.45)));
}

export function toggleBuildingInsurance(
  building: Building
): { ok: boolean; insured: boolean; message: string } {
  const en = getCurrentLanguage() === 'en';
  if (building.destroyedRuins) {
    return {
      ok: false,
      insured: false,
      message: en ? 'Cannot insure collapsed ruins.' : 'Nie można ubezpieczyć zawalonych ruin.',
    };
  }
  building.insured = !building.insured;
  const prem = getInsurancePremiumPerTick(building);
  return {
    ok: true,
    insured: Boolean(building.insured),
    message: building.insured
      ? en
        ? `Insurance Policy ENABLED (premium ${formatMoney(prem)}/T, 65% damage payout).`
        : `Polisa ubezpieczeniowa WŁĄCZONA (składka ${formatMoney(prem)}/T, zwrot 65% przy szkodzie).`
      : en
        ? 'Insurance Policy DISABLED.'
        : 'Polisa ubezpieczeniowa WYŁĄCZONA.',
  };
}

export function handleBuildingDestructionInsurance(
  building: Building,
  player: Player | undefined,
  state: GameState
): number {
  if (!building.insured || !player || player.isEliminated) return 0;
  if (building.ruinsCause === 'robbery') {
    const en = getCurrentLanguage() === 'en';
    state.news = [
      {
        id: `ins_deny_${state.time.tick}_${building.id}`,
        headline: en
          ? `⚠️ Insurance Claim Denied: ${building.name}`
          : `⚠️ Odmowa Wypłaty Polisy: ${building.name}`,
        brief: en
          ? '0% payout — high-value facility was destroyed in a robbery without active Police protection.'
          : '0% wypłaty — obiekt luksusowy/finansowy został obrabowany i zniszczony bez czynnej ochrony Policji.',
        fullText: en
          ? 'Corporate insurance excludes robbery destruction when no Police Station protects the precinct.'
          : 'Polisa wyklucza wypłatę odszkodowania za rabunek i zniszczenie obiektu pozbawionego posterunku Policji.',
        analysis: en ? 'Build a Police Station to protect high-risk venues.' : 'Zbuduj Posterunek Policji, aby chronić luksusowe obiekty.',
        hints: [],
        type: 'negative' as const,
        dateLabel: formatGameDate(state.time),
        tick: state.time.tick,
        read: false,
      },
      ...state.news,
    ].slice(0, 40);
    return 0;
  }
  const def = BUILDING_DEFINITIONS[building.type];
  const payout = Math.round(def.baseCost * 0.65);
  player.cash += payout;
  player.totalRevenueEarned += payout;
  building.insuranceClaimsCount = (building.insuranceClaimsCount ?? 0) + 1;
  state.news = [
    {
      id: `ins_pay_${state.time.tick}_${building.id}`,
      headline: `🛡️ Wypłata z Polisy: ${player.companyName} otrzymuje ${payout.toLocaleString('pl-PL')} zł`,
      brief: `Ubezpieczyciel wypłacił 65% wartości zniszczonego obiektu ${building.name}. Składka dla kolejnych ryzyk wzrasta o 45%.`,
      fullText: `Polisa korporacyjna pokryła 65% wartości odtworzeniowej obiektu ${building.name}.`,
      analysis: 'Kolejne roszczenia podnoszą koszt składek w koncernie.',
      hints: [],
      type: 'positive' as const,
      dateLabel: formatGameDate(state.time),
      tick: state.time.tick,
      read: false,
    },
    ...state.news,
  ].slice(0, 40);
  return payout;
}

export function getRepairCost(building: Building): number {
  const def = BUILDING_DEFINITIONS[building.type];
  const dmg = Math.max(0, building.damagePercent);
  return Math.max(1_500, Math.round(def.baseCost * 0.14 * (dmg / 100)));
}

export function getRebuildRuinsCost(
  building: Building,
  state: GameState,
  player: Player
): number {
  const baseBuildCost = getBuildingConstructionCost(building.type, state, player);
  const levelScale = 1 + Math.max(0, (building.level || 1) - 1) * 0.25;
  return Math.max(baseBuildCost, Math.round(baseBuildCost * levelScale));
}

export function rebuildBuildingFromRuins(
  state: GameState,
  player: Player,
  plot: Plot
): { ok: boolean; error?: string; cost?: number } {
  const en = getCurrentLanguage() === 'en';
  const b = plot.building;
  if (!b || plot.ownerId !== player.id) {
    return { ok: false, error: en ? 'Building not found.' : 'Nie znaleziono budynku.' };
  }
  if (!b.destroyedRuins) {
    return {
      ok: false,
      error: en ? 'This building is not in ruins.' : 'Ten obiekt nie jest w stanie ruiny.',
    };
  }
  const cost = getRebuildRuinsCost(b, state, player);
  if (player.cash < cost) {
    return {
      ok: false,
      error: en
        ? `Insufficient cash to rebuild (${formatMoney(cost)} required).`
        : `Niewystarczająca gotówka na odbudowę (wymagane ${formatMoney(cost)}).`,
    };
  }
  const def = BUILDING_DEFINITIONS[b.type];
  player.cash -= cost;
  b.destroyedRuins = false;
  b.ruinsCause = undefined;
  b.isActive = true;
  b.damagePercent = 0;
  b.condition = 100;
  b.efficiency = 70;
  b.workers = Math.max(1, Math.round(def.maxWorkers * 0.65));
  b.activeHazard = null;
  b.status.onFire = false;
  b.status.hazmatIncident = false;
  b.status.robberyActive = false;
  b.status.breakdown = false;
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  refreshBuildingsRoadStatus(state);
  recalculateSpatialNetwork(state.plots);
  recalculateSynergiesAndPassengerDemand(state);
  return { ok: true, cost };
}

export function repairBuilding(
  building: Building,
  player: Player
): { ok: boolean; error?: string; cost?: number } {
  const en = getCurrentLanguage() === 'en';
  if (building.destroyedRuins) {
    return {
      ok: false,
      error: en
        ? 'Facility completely collapsed (Ruins). Clear the plot by removing debris.'
        : 'Obiekt uległ całkowitemu zniszczeniu (Ruiny). Uprzątnij działkę za pomocą rozbiórki gruzu.',
    };
  }
  if (building.damagePercent <= 0.5 && !building.activeHazard) {
    return {
      ok: false,
      error: en ? 'Facility is at 0% damage and in pristine shape.' : 'Obiekt ma 0% zniszczenia i jest w idealnym stanie.',
    };
  }
  const cost = getRepairCost(building);
  if (player.cash < cost) {
    return {
      ok: false,
      error: en
        ? `Insufficient funds for repair (${formatMoney(cost)}).`
        : `Brak środków na remont (${formatMoney(cost)}).`,
    };
  }

  player.cash -= cost;
  building.damagePercent = 0;
  building.condition = 100;
  building.status.breakdown = false;
  building.sabotagedTicks = 0;
  return { ok: true, cost };
}

export function startBuildingTechResearch(
  building: Building,
  player: Player,
  nodeId: string,
  state: GameState,
  plot?: Plot
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (building.activeResearchId) {
    return {
      ok: false,
      error: en ? 'Another module is already being deployed here.' : 'W budynku trwa już wdrażanie innego modułu.',
    };
  }
  const tree = getBuildingTechTree(building);
  const node = tree.find((n) => n.id === nodeId);
  if (!node) return { ok: false, error: en ? 'Tech module not found.' : 'Nie znaleziono modułu technologicznego.' };
  if (node.status !== 'available') {
    return { ok: false, error: en ? 'Module is not available.' : 'Moduł nie jest dostępny.' };
  }

  const targetPlot = plot ?? state.plots.find((p) => p.id === building.plotId);
  const reqEval = evaluateNonFinancialRequirements(node.requirements, player, state, building, targetPlot);
  if (!reqEval.allMet) {
    const first = reqEval.items.find((i) => !i.met);
    return {
      ok: false,
      error: first
        ? en
          ? `Unmet requirement: ${first.label}`
          : `Niespełniony warunek: ${first.label}`
        : en
          ? 'Unmet requirements.'
          : 'Niespełnione wymagania.',
    };
  }

  const entMods = getPlayerEntrepreneurModifiers(state, player);
  const actualCost = Math.round(node.cost * (1 - entMods.researchDiscount));
  if (player.cash < actualCost) {
    return {
      ok: false,
      error: en
        ? `Insufficient capital for deployment (${formatMoney(actualCost)}).`
        : `Brak kapitału na wdrożenie (${formatMoney(actualCost)}).`,
    };
  }

  player.cash -= actualCost;
  consumeRequiredResources(node.requirements, player, building);
  stripTechTreeFromBuilding(building);
  building.activeResearchId = node.id;
  building.activeResearchProgress = 0;
  building.status.upgradeActive = true;

  return { ok: true };
}

export function getAggregatedBuildingModifiers(building: Building) {
  let productionBonus = 0;
  let costReduction = 0;
  let workerReduction = 0;
  let electricityDelta = 0;
  let waterDelta = 0;
  let sewageDelta = 0;
  let wasteDelta = 0;
  let sewageTreatmentBonus = 0;
  let wasteProcessingBonus = 0;
  let recyclesResources = false;
  let pollutionDelta = 0;
  let breakdownRiskDelta = 0;
  let wearRateDelta = 0;
  let influenceBonus = 0;
  let tariffBonus = 0;
  let droughtProtection = false;
  let blackoutProtection = false;
  let cleanFilter = false;
  let researchBonus = 0;
  let storageMultiplier = 1;
  let espionageDefenseBonus = 0;
  let crimeReductionBonus = 0;
  let tacticalMissileUnlocked = false;
  let isApex = false;

  const doneNodes = getBuildingDoneTechNodes(building);
  for (const node of doneNodes) {
    const e = node.effects;
    if (e.productionBonus) productionBonus += e.productionBonus;
    if (e.costReduction) costReduction += e.costReduction;
    if (e.workerReduction) workerReduction += e.workerReduction;
    if (e.electricityDelta) electricityDelta += e.electricityDelta;
    if (e.waterDelta) waterDelta += e.waterDelta;
    if (e.sewageDelta) sewageDelta += e.sewageDelta;
    if (e.wasteDelta) wasteDelta += e.wasteDelta;
    if (e.sewageTreatmentBonus) sewageTreatmentBonus += e.sewageTreatmentBonus;
    if (e.wasteProcessingBonus) wasteProcessingBonus += e.wasteProcessingBonus;
    if (e.recyclesResources) recyclesResources = true;
    if (e.pollutionDelta) pollutionDelta += e.pollutionDelta;
    if (e.breakdownRiskDelta) breakdownRiskDelta += e.breakdownRiskDelta;
    if (e.wearRateDelta) wearRateDelta += e.wearRateDelta;
    if (e.influenceBonus) influenceBonus += e.influenceBonus;
    if (e.tariffBonus) tariffBonus += e.tariffBonus;
    if (e.droughtProtection) droughtProtection = true;
    if (e.blackoutProtection) blackoutProtection = true;
    if (e.cleanFilter) cleanFilter = true;
    if (e.researchBonus) researchBonus += e.researchBonus;
    if (e.storageMultiplier) storageMultiplier = Math.max(storageMultiplier, e.storageMultiplier);
    if (e.espionageDefenseBonus) espionageDefenseBonus += e.espionageDefenseBonus;
    if (e.crimeReductionBonus) crimeReductionBonus += e.crimeReductionBonus;
    if (e.tacticalMissileUnlocked) tacticalMissileUnlocked = true;
    if (e.isApex || node.isFlagship || node.tier === 4) isApex = true;
  }

  return {
    productionBonus,
    costReduction,
    workerReduction,
    electricityDelta,
    waterDelta,
    sewageDelta,
    wasteDelta,
    sewageTreatmentBonus,
    wasteProcessingBonus,
    recyclesResources,
    pollutionDelta,
    breakdownRiskDelta,
    wearRateDelta,
    influenceBonus,
    tariffBonus,
    droughtProtection,
    blackoutProtection,
    cleanFilter,
    researchBonus,
    storageMultiplier,
    espionageDefenseBonus,
    crimeReductionBonus,
    tacticalMissileUnlocked,
    isApex,
  };
}

function computeNonLinearUtilityFactor(coverageRatio: number): number {
  if (coverageRatio >= 0.99) return 1.0;
  if (coverageRatio >= 0.5) {
    // 50% pokrycia daje ~26% wydajności, poniżej szybko spada
    return 0.26 + ((coverageRatio - 0.5) / 0.49) * 0.74;
  }
  if (coverageRatio >= 0.2) {
    // 20-50% pokrycia daje ledwo 6%-26%
    return 0.06 + ((coverageRatio - 0.2) / 0.3) * 0.2;
  }
  // Poniżej 20% następuje całkowity paraliż zakładu (0% produkcji, koszty stałe zostają!)
  return 0;
}

export interface ProducedResourceLot {
  resource: ResourceType;
  plotId: string;
  playerId: string;
  qty: number;
  unitPrice: number;
  storedInWarehouse: boolean;
  storedLocations?: { plotId: string; qty: number }[];
  citRate?: number;
  revCat: string;
}

export interface UtilityTickSnapshot {
  elecRatio: number;
  waterRatio: number;
  sewageNet: number;
  wasteNet: number;
  byCluster?: Record<number, { elecRatio: number; waterRatio: number; sewageNet: number; wasteNet: number }>;
  producedLots?: ProducedResourceLot[];
  b2bDivertRemaining?: Partial<Record<ResourceType, number>>;
}

export function processBuildingTick(
  building: Building,
  plot: Plot,
  player: Player,
  state: GameState,
  supplyAccum: Partial<Record<ResourceType, number>>,
  demandAccum: Partial<Record<ResourceType, number>>,
  utilitySnapshot?: UtilityTickSnapshot
): void {
  if (building.destroyedRuins) {
    building.isActive = false;
    building.efficiency = 0;
    building.revenue = 0;
    building.netProfit = 0;
    building.productionPerTick = {};
    building.consumptionPerTick = {};
    building.activeResearchId = null;
    building.costs = {
      inputs: 0,
      wages: 0,
      zus: 0,
      energy: 0,
      water: 0,
      transport: 0,
      maintenance: 0,
      environmentalFine: 0,
      taxes: 0,
      total: 0,
    };
    return;
  }

  const def = BUILDING_DEFINITIONS[building.type];
  let bMods = getAggregatedBuildingModifiers(building);
  const entMods = getPlayerEntrepreneurModifiers(state, player);
  const techMods = getPlayerGlobalTechModifiers(state, player);
  const econMult = state.settings.economyMultiplier;
  const safetyCov = getSafetyCoverageForPlot(state, player.id, plot);

  // Twarde sprawdzenie dostępu do drogi (N/S/E/W droga/autostrada lub HQ; wyjątki: corporateHQ i cityPark)
  const roadAccessOk = isRoadExemptBuilding(building.type) || hasRoadAccess(state, plot, player.id);
  const rawLogiMode = roadAccessOk ? evaluatePlotLogisticsMode(state, player.id, plot) : 'isolated';
  const logiMode: Building['logisticsMode'] = !roadAccessOk
    ? 'isolated'
    : rawLogiMode === 'isolated'
      ? 'road'
      : rawLogiMode;
  building.logisticsMode = logiMode;
  building.hasRoadConnection = roadAccessOk;
  building.status.noRoadLink = !roadAccessOk;
  building.crimeLevel = plot.crimeScore;
  if ((building.upgradeFlashTicks ?? 0) > 0) {
    building.upgradeFlashTicks = (building.upgradeFlashTicks ?? 0) - 1;
  }
  const doneModules = getBuildingDoneTechIds(building).size;
  building.visualTier = bMods.isApex
    ? 4
    : building.type === 'corporateHQ'
      ? Math.min(3, Math.floor((player.corporationLevel - 1) * 0.75 + doneModules * 0.35))
      : Math.min(3, doneModules);
  if (building.type === 'corporateHQ') {
    building.hqVariant = player.hqVariant ?? building.hqVariant ?? 'classic';
  }

  // 1. Rozwój wewnętrznego drzewka (lekki stan bez osadzania definicji techTree)
  if (building.activeResearchId) {
    const activeNodeDef = def.internalTechTree.find((n) => n.id === building.activeResearchId);
    if (activeNodeDef) {
      const archResearchMult = getArchetypeDefinition(player.archetype).modifiers.researchSpeedMult;
      const speedMult = (1 + entMods.researchSpeedBonus + techMods.researchSpeed) * archResearchMult;
      const nextProgress = Math.min(
        100,
        (building.activeResearchProgress ?? 0) + (100 / activeNodeDef.researchTicks) * speedMult
      );
      building.activeResearchProgress = Number(nextProgress.toFixed(2));
      if (nextProgress >= 100) {
        stripTechTreeFromBuilding(building);
        if (!building.unlockedTechIds!.includes(activeNodeDef.id)) {
          building.unlockedTechIds!.push(activeNodeDef.id);
        }
        building.activeResearchId = null;
        building.activeResearchProgress = 0;
        building.status.upgradeActive = false;
        building.level = Math.min(10, building.level + 1);
        building.upgradeFlashTicks = 6;
        bMods = getAggregatedBuildingModifiers(building);
        building.storageCapacity = Math.round(def.storageCapacity * bMods.storageMultiplier);

        if (activeNodeDef.effects.influenceBonus) {
          player.influence.financial += Math.round(activeNodeDef.effects.influenceBonus * 0.5);
          player.influence.social += Math.round(activeNodeDef.effects.influenceBonus * 0.5);
        }
      }
    } else {
      building.activeResearchId = null;
      building.activeResearchProgress = 0;
      building.status.upgradeActive = false;
    }
  }

  // 2. Degradacja i Autonaprawa
  if (building.sabotagedTicks > 0) building.sabotagedTicks--;
  if (building.boycottedTicks > 0) building.boycottedTicks--;
  const empBlackoutActive = (building.blackoutTicks ?? 0) > 0;
  if (empBlackoutActive) {
    building.blackoutTicks = (building.blackoutTicks ?? 1) - 1;
  }
  building.status.boycotted = building.boycottedTicks > 0;

  const hospitalWearReduction = safetyCov.hasHospital ? 0.72 : 1.0;
  const baseWear = building.isActive ? 0.45 : 0.08;
  const wearMultiplier = Math.max(0.35, 1 + bMods.wearRateDelta) * hospitalWearReduction;
  const dmgIncrement = baseWear * wearMultiplier * (0.7 + Math.max(0, bMods.breakdownRiskDelta));
  building.damagePercent = Math.min(95, Number((building.damagePercent + dmgIncrement).toFixed(2)));
  building.condition = Math.max(5, Number((100 - building.damagePercent).toFixed(2)));

  if (building.autoRepairEnabled && building.damagePercent >= building.autoRepairThreshold) {
    const repairCost = getRepairCost(building);
    if (player.cash >= repairCost) {
      player.cash -= repairCost;
      building.damagePercent = 0;
      building.condition = 100;
      building.status.breakdown = false;
      building.sabotagedTicks = 0;
    } else if (player.id === state.currentPlayerId && state.time.tick % 8 === 0) {
      state.notifications = [
        {
          id: `autorep_fail_${building.id}_${state.time.tick}`,
          title: 'Autonaprawa wstrzymana (ochrona przed debetem)',
          message: `${building.name} osiągnął ${Math.round(building.damagePercent)}% zniszczenia, ale brakuje ${repairCost.toLocaleString('pl-PL')} zł.`,
          severity: 'warning' as const,
          tick: state.time.tick,
        },
        ...state.notifications,
      ].slice(0, 6);
    }
  }

  if (building.damagePercent >= 70 && Math.random() < 0.08 + Math.max(0, bMods.breakdownRiskDelta)) {
    building.status.breakdown = true;
  } else if (building.damagePercent < 65 && building.sabotagedTicks === 0) {
    building.status.breakdown = false;
  }

  // 3. Zasilanie, woda, ścieki i śmieci (nieliniowa krzywa kar v4.0 + Archetyp Inkubator + Poziom Trudności)
  const archMods = getArchetypeDefinition(player.archetype).modifiers;
  const preset = DIFFICULTY_PRESETS[state.settings.difficultyPreset ?? 'standard'] ?? DIFFICULTY_PRESETS.standard;
  const isAdvancedElecTarget =
    building.category === 'processing' ||
    building.type === 'dataCenter' ||
    building.type === 'biotechLab' ||
    building.type === 'semiconductorFab' ||
    building.type === 'metroStation';
  const btLive = state.activeBreakthrough?.forecastTicksRemaining === 0 ? state.activeBreakthrough.id : null;
  const isAiBoomTech =
    building.type === 'dataCenter' ||
    building.type === 'semiconductorFab' ||
    building.type === 'batteryFactory' ||
    building.type === 'biotechLab' ||
    building.type === 'electronicsFactory' ||
    building.type === 'rdLab';
  const elecNeeded =
    def.electricityUsage *
    (1 + bMods.electricityDelta) *
    (isAdvancedElecTarget ? archMods.advancedPowerUsageMult : 1) *
    (btLive === 'ai_boom' && isAiBoomTech ? 1.18 : 1);
  const waterNeeded =
    def.waterUsage > 0
      ? def.waterUsage * (1 + bMods.waterDelta) * (techMods.hasHydroShield ? 0.8 : 1)
      : def.waterUsage * (1 + bMods.waterDelta);
  const sewageNeeded = (def.sewageUsage ?? 0) * Math.max(0.2, 1 + bMods.sewageDelta);
  const wasteNeeded = (def.wasteUsage ?? 0) * Math.max(0.2, 1 + bMods.wasteDelta);

  const clusters = computeNetworkClusters(state);
  const myClusterId = clusters.clusterByPlotId.get(plot.id) ?? 0;
  const clusterSnap = utilitySnapshot?.byCluster?.[myClusterId];
  const effSnap = clusterSnap ?? utilitySnapshot;

  const playerHasOwnPower =
    plot.hasElectricity ||
    (myClusterId !== 0 &&
      state.plots.some(
        (p) =>
          p.ownerId === player.id &&
          clusters.clusterByPlotId.get(p.id) === myClusterId &&
          p.building &&
          p.building.isActive &&
          !p.building.destroyedRuins &&
          (p.building.category === 'energy' ||
            p.building.type === 'wasteIncinerator' ||
            p.building.type === 'plasmaGasificationPlant') &&
          (!getPowerPlantFuelSpec(p.building.type) ||
            ((p.building.fuelStored ?? p.building.fuelMax ?? 0) > 0.05 && !p.building.status?.noFuel))
      ));
  const playerHasOwnWater =
    plot.hasWater ||
    (myClusterId !== 0 &&
      state.plots.some(
        (p) =>
          p.ownerId === player.id &&
          clusters.clusterByPlotId.get(p.id) === myClusterId &&
          p.building &&
          p.building.isActive &&
          !p.building.destroyedRuins &&
          (p.building.type === 'waterPlant' ||
            p.building.type === 'waterTreatmentPlant' ||
            p.building.type === 'desalinationPlant' ||
            p.building.type === 'giantUtilityCore' ||
            p.building.type === 'bioSewagePlant' ||
            p.building.type === 'closedLoopSewagePlant')
      ));

  let elecRatio = 1;
  if (empBlackoutActive) {
    elecRatio = 0;
  } else if (elecNeeded > 0 && !bMods.blackoutProtection) {
    elecRatio = !playerHasOwnPower
      ? 0
      : effSnap?.elecRatio ??
        (player.electricityBalance >= 0
          ? 1
          : Math.max(0, 1 + player.electricityBalance / Math.max(50, Math.abs(player.electricityBalance) + elecNeeded)));
  }

  let waterRatio = 1;
  if (waterNeeded > 0 && !bMods.droughtProtection) {
    waterRatio = !playerHasOwnWater
      ? 0
      : effSnap?.waterRatio ??
        (player.waterBalance >= 0
          ? 1
          : Math.max(0, 1 + player.waterBalance / Math.max(40, Math.abs(player.waterBalance) + waterNeeded)));
  }

  const powerFactor = computeNonLinearUtilityFactor(elecRatio);
  const rawWaterFactor = computeNonLinearUtilityFactor(waterRatio);
  const isFuelPlantBlackStart = getPowerPlantFuelSpec(building.type) !== null && playerHasOwnWater;
  const waterFactor = isFuelPlantBlackStart ? Math.max(0.55, rawWaterFactor) : rawWaterFactor;

  building.status.noPower =
    empBlackoutActive || (elecNeeded > 0 && elecRatio < 0.99 && !bMods.blackoutProtection);
  building.status.noWater = waterNeeded > 0 && waterRatio < 0.99 && !bMods.droughtProtection;

  const sewageNet = effSnap?.sewageNet ?? player.sewageBalance ?? 0;
  const wasteNet = effSnap?.wasteNet ?? player.wasteBalance ?? 0;
  building.status.sewageCrisis = sewageNeeded > 0 && sewageNet < -8;
  building.status.wasteCrisis = wasteNeeded > 0 && wasteNet < -8;

  if (building.status.sewageCrisis) {
    player.influence.voterApproval = Math.max(0, player.influence.voterApproval - 0.08);
    state.voterMood = Math.max(-100, state.voterMood - 0.05);
  }
  if (building.status.wasteCrisis) {
    player.influence.voterApproval = Math.max(0, player.influence.voterApproval - 0.06);
    state.voterMood = Math.max(-100, state.voterMood - 0.04);
  }

  // Dodatkowe zużycie przy krytycznym paraliżu zasilania (<20%)
  if ((elecNeeded > 0 && powerFactor === 0) || (waterNeeded > 0 && waterFactor === 0)) {
    building.damagePercent = Math.min(95, Number((building.damagePercent + 0.65).toFixed(2)));
    building.condition = Math.max(5, Number((100 - building.damagePercent).toFixed(2)));
  }

  // 4. Susza, katastrofy naturalne i strajki (lokalne + rządowe)
  if ((building.strikeTicks ?? 0) > 0) {
    building.strikeTicks = (building.strikeTicks ?? 1) - 1;
  } else if (
    building.isActive &&
    building.workers >= 4 &&
    building.damagePercent > 52 &&
    building.category !== 'safety' &&
    building.type !== 'prAgency'
  ) {
    const govStrikeMult = state.government ? GOVERNMENT_CONFIGS[state.government.currentGov].strikeRiskMult : 1;
    const hasPR = state.plots.some(
      (p) => p.ownerId === player.id && p.building?.type === 'prAgency' && p.building.isActive && !p.building.destroyedRuins
    );
    const strikeChance = 0.012 * govStrikeMult * (hasPR ? 0.35 : 1);
    if (Math.random() < strikeChance) {
      building.strikeTicks = 6;
    }
  }
  building.status.onStrike = (building.strikeTicks ?? 0) > 0;

  let droughtFactor = 1.0;
  let strikeFactor = building.status.onStrike ? 0.35 : 1.0;
  let weatherEnergyFactor = 1.0;
  for (const ev of state.activeEvents) {
    for (const eff of ev.effects) {
      if (eff.kind === 'hydroPenalty' && building.type === 'hydroPowerPlant') {
        const shield = bMods.droughtProtection ? 0.68 : techMods.droughtShield;
        droughtFactor *= 1 - eff.value * (1 - shield);
        building.status.droughtHit = !bMods.droughtProtection;
      } else if (eff.kind === 'waterPenalty' && waterNeeded > 15) {
        const shield = bMods.droughtProtection ? 0.75 : techMods.droughtShield;
        droughtFactor *= 1 - eff.value * (1 - shield);
        if (!bMods.droughtProtection) building.status.droughtHit = true;
      }
      if (eff.kind === 'weatherCloudy' && building.type === 'solarFarm') {
        weatherEnergyFactor *= Math.max(0.35, 1 - eff.value);
      }
      if (eff.kind === 'energyPenalty' && (building.category === 'energy' || building.type === 'solarFarm' || building.type === 'windFarm')) {
        if (building.type !== 'geothermalPlant' && !bMods.blackoutProtection) {
          weatherEnergyFactor *= Math.max(0.25, 1 - eff.value);
        }
      }
      if (eff.kind === 'strikeRisk' && building.category !== 'education' && building.category !== 'influence') {
        const socialShield = Math.min(0.75, (player.influence.churchSupport + player.influence.mediaControl) / 140);
        strikeFactor *= 1 - eff.value * (1 - socialShield);
      }
    }
  }
  if (state.activeEvents.every((e) => e.category !== 'weather')) {
    building.status.droughtHit = false;
  }

  // 5. Efektywność (Szpital + Atrakcje + Pożar/HAZMAT + Logistyka + Nieliniowe media)
  const effectiveRequiredWorkers = Math.max(1, Math.round(building.maxWorkers * (1 - bMods.workerReduction)));
  building.status.understaffed = building.workers < effectiveRequiredWorkers * 0.5;
  const staffingRatio = Math.min(1.2, building.workers / Math.max(1, effectiveRequiredWorkers));
  const skillFactor = 0.72 + (building.workerSkill / 100) * 0.65;
  const hospitalHRBonus = safetyCov.hasHospital ? 1.12 : 1.0;
  const damageFactor = Math.max(0.2, 1 - (building.damagePercent / 100) * 0.65);
  const conditionFactor = building.status.breakdown
    ? building.sabotagedTicks > 0
      ? 0.15
      : 0.45 * damageFactor
    : damageFactor;
  const sanitationPenaltyBase =
    (building.status.sewageCrisis ? 0.22 : 0) + (building.status.wasteCrisis ? 0.18 : 0);
  const sanitationFactor = Math.max(0.25, 1 - sanitationPenaltyBase * preset.utilityPenaltyMult);
  const utilityFactor = powerFactor * waterFactor * sanitationFactor;

  let hazardFactor = 1.0;
  if (building.activeHazard) {
    hazardFactor = building.activeHazard.contained ? 0.65 : 0.12;
  }

  const isolationFactor = logiMode === 'isolated' && (Object.keys(def.inputs).length > 0 || Object.keys(def.outputs).length > 0)
    ? 0.62
    : logiMode === 'air'
      ? 1.08
      : 1.0;

  let categoryBonus = 0;
  if (building.category === 'mining') categoryBonus += techMods.miningBonus;
  if (building.category === 'processing') categoryBonus += techMods.processingBonus;
  if (building.category === 'energy') categoryBonus += techMods.energyBonus;

  const isCommercialConsumer =
    building.category === 'real_estate' ||
    building.category === 'attractions' ||
    building.type === 'jewelryWorkshop' ||
    building.type === 'jewelryLuxury';

  let realEstateFactor = 1.0;
  if (isCommercialConsumer) {
    const attractionBoost = 1 + Math.min(25, plot.attractionBonus) * 0.008;
    realEstateFactor = Math.max(
      0.55,
      Math.min(1.38, (plot.attractiveness / 65) * attractionBoost * (1 + state.voterMood / 350))
    );
  }

  const synergyRes = evaluateSynergyForPlotAndType(state.plots, plot, building.type, clusters);
  const synPctVal = (plot.synergyPercent ?? synergyRes.netPercent) / 100;
  const demPctVal = isCommercialConsumer
    ? ((plot.passengerDemandPercent ?? synergyRes.passengerDemandPercent) - 100) / 100
    : 0;
  // Sumaryczna premia synergii i popytu pasażerskiego (koniec z podwójnym mnożeniem i kasynem w 2 tury)
  const combinedSynDem = isCommercialConsumer ? synPctVal + demPctVal * 0.65 : synPctVal;
  const cappedSynDem =
    combinedSynDem > 0.55
      ? 0.55 + (combinedSynDem - 0.55) * 0.42
      : combinedSynDem;
  const synergyFactor = Math.max(0.55, Math.min(1.95, 1 + cappedSynDem));

  let archetypeProdMult = 1.0;
  if (building.category === 'mining') archetypeProdMult *= archMods.miningYieldMult;
  if (isCommercialConsumer) archetypeProdMult *= 1 + archMods.retailMarginDelta;
  if (
    building.type === 'windFarm' ||
    building.type === 'solarFarm' ||
    building.type === 'geothermalPlant' ||
    building.type === 'hydroPowerPlant' ||
    building.type === 'fusionReactor' ||
    building.type === 'recyclingPlant' ||
    building.type === 'bioSewagePlant' ||
    building.type === 'closedLoopSewagePlant' ||
    building.type === 'plasmaGasificationPlant' ||
    building.type === 'renewableFarm' ||
    building.type === 'batteryFactory' ||
    building.type === 'waterTreatmentPlant'
  ) {
    archetypeProdMult *= archMods.renewableRecycleMult;
    if (state.government?.currentGov === 'ecological') {
      archetypeProdMult *= GOVERNMENT_CONFIGS.ecological.greenSubsidyMult;
    }
    if (state.settings.scenarioId === 'green_transition') {
      archetypeProdMult *= 1.28;
    }
  }
  if (
    state.settings.scenarioId === 'gold_rush' &&
    (building.type === 'goldMine' ||
      building.type === 'diamondMine' ||
      building.type === 'jewelryWorkshop' ||
      building.type === 'jewelryLuxury' ||
      building.type === 'lithiumMine')
  ) {
    archetypeProdMult *= 1.22;
  }

  const boycottFactor = building.boycottedTicks > 0 ? 0.75 : 1.0;
  const disasterPlotFactor = (plot.disasterDamagedTicks ?? 0) > 0 ? 0.78 : 1.0;

  const techStackBonus = bMods.productionBonus + categoryBonus + entMods.profitBonus;
  const effectiveTechMult =
    techStackBonus <= 0.6
      ? 1 + techStackBonus
      : 1.6 + (techStackBonus - 0.6) * 0.35;

  const rawPreCap =
    !roadAccessOk || empBlackoutActive || utilityFactor <= 0.001
      ? 0
      : staffingRatio *
        skillFactor *
        hospitalHRBonus *
        conditionFactor *
        utilityFactor *
        hazardFactor *
        isolationFactor *
        droughtFactor *
        strikeFactor *
        boycottFactor *
        weatherEnergyFactor *
        disasterPlotFactor *
        realEstateFactor *
        synergyFactor *
        archetypeProdMult *
        effectiveTechMult;

  const effPivot = isCommercialConsumer ? 1.72 : 1.58;
  const effCeiling = isCommercialConsumer ? 2.2 : 1.98;
  const rawEfficiency =
    rawPreCap <= effPivot
      ? rawPreCap
      : Math.min(effCeiling, effPivot + (rawPreCap - effPivot) * 0.36);

  // 6. Wsad, fizyczne paliwo elektrowni, zunifikowane bufory i żelazna zasada fizyki produkcji (0 wsadu = 0% produkcji)
  const isMpClosedEconomy = isClosedEconomyMode(state.settings.mode);
  const fuelSpec = getPowerPlantFuelSpec(building.type);
  const hasPhysicalInputsDef = getPhysicalInputSpecsForBuilding(building.type).length > 0;
  ensureBuildingInputBuffers(building);
  let inputCost = 0;
  let totalGoodsVolume = 0;
  let inputFulfillment = rawEfficiency <= 0.001 ? 0 : 1.0;
  building.status.missingInputs = false;
  building.status.noFuel = false;
  const missingInputResources: ResourceType[] = [];
  const consumptionPerTick: Partial<Record<ResourceType, number>> = {};

  interface PhysicalInputPlan {
    res: ResourceType;
    qty: number;
    availPhysical: number;
    shortage: number;
  }
  const physicalPlans: PhysicalInputPlan[] = [];

  for (const [resKey, baseQty] of Object.entries(def.inputs)) {
    const res = resKey as ResourceType;
    if (rawEfficiency <= 0.001) {
      consumptionPerTick[res] = 0;
      continue;
    }

    if (fuelSpec && (fuelSpec.acceptedResources.includes(res) || res === fuelSpec.primaryResource)) {
      const targetBurn = fuelSpec.consumptionPerTick * Math.max(0.2, rawEfficiency) * econMult;
      consumptionPerTick[res] = Number(targetBurn.toFixed(2));
      demandAccum[res] = (demandAccum[res] ?? 0) + targetBurn;
      totalGoodsVolume += targetBurn;

      const maxStock = building.fuelMax ?? fuelSpec.maxStock;
      building.fuelMax = maxStock;
      building.fuelResource = building.fuelResource ?? fuelSpec.primaryResource;
      const availFuel = Math.max(0, building.fuelStored ?? 0);
      const burned = Math.min(availFuel, targetBurn);
      building.fuelStored = Math.max(0, Number((availFuel - burned).toFixed(2)));
      building.fuelLevel = Math.max(0, Math.min(100, Math.round((building.fuelStored / maxStock) * 100)));
      if (building.inputBuffers?.[fuelSpec.primaryResource]) {
        building.inputBuffers[fuelSpec.primaryResource] = {
          stored: building.fuelStored,
          max: maxStock,
          sourceMode: building.fuelSourceMode ?? 'none',
        };
      }

      if (burned <= 0.005) {
        building.status.noFuel = true;
        inputFulfillment = 0;
        if (!missingInputResources.includes(res)) missingInputResources.push(res);
      } else if (burned < targetBurn * 0.98) {
        const burnRatio = burned / Math.max(0.01, targetBurn);
        building.status.noFuel = building.fuelStored <= 0.005;
        inputFulfillment = Math.min(inputFulfillment, burnRatio);
        if (!missingInputResources.includes(res)) missingInputResources.push(res);
      } else {
        building.status.noFuel = false;
      }
      if (burned > 0.005 && building.fuelSourceMode === 'mine' && player.statsAccum) {
        player.statsAccum.selfFueledPowerTicks = (player.statsAccum.selfFueledPowerTicks ?? 0) + 1;
      }
      continue;
    }

    const qty = (baseQty ?? 0) * Math.max(0.2, rawEfficiency) * econMult;
    consumptionPerTick[res] = Number(qty.toFixed(2));
    demandAccum[res] = (demandAccum[res] ?? 0) + qty;

    if (res === 'water' || res === 'electricity' || qty <= 0) {
      totalGoodsVolume += qty;
      continue;
    }

    const availBuf = Math.max(0, building.inputBuffers?.[res]?.stored ?? 0);
    const availLocal = Math.max(0, building.storage[res] ?? 0);
    const availWh = getReachableWarehouseAvailableStock(state, player, plot, res);
    const availPhysical = availBuf + availLocal + availWh;
    const shortage = Math.max(0, qty - availPhysical);
    physicalPlans.push({ res, qty, availPhysical, shortage });
  }

  // Faza A (wsady fabryk): sprawdź pokrycie WSZYSTKICH surowców wsadowych przed ich zużyciem
  const canUseEmergency =
    !isMpClosedEconomy &&
    Boolean(building.emergencyMarketImport) &&
    hasExternalMarketAccess(state, plot, player.id);

  let plannedEmergencyCost = 0;
  if (canUseEmergency) {
    for (const plan of physicalPlans) {
      if (plan.shortage > 0.001) {
        plannedEmergencyCost += plan.shortage * getResourcePrice(state, plan.res) * 1.35;
      }
    }
  }
  const canAffordEmergency =
    canUseEmergency && (plannedEmergencyCost <= 0.001 || player.cash >= plannedEmergencyCost);

  for (const plan of physicalPlans) {
    if (plan.shortage <= 0.001) continue;
    if (canAffordEmergency) {
      continue;
    }
    const coveredRatio = Math.max(0, Math.min(1, plan.availPhysical / Math.max(0.0001, plan.qty)));
    inputFulfillment = Math.min(inputFulfillment, coveredRatio);
    if (!missingInputResources.includes(plan.res)) {
      missingInputResources.push(plan.res);
    }
  }

  if (inputFulfillment < 0.005) {
    inputFulfillment = 0;
  }

  // Faza B (wsady fabryk): zużyj dokładnie tyle wsadu, ile pozwala najmniejsze pokrycie (0 przy braku jednego ze składników!)
  for (const plan of physicalPlans) {
    const inputBuf = building.inputBuffers?.[plan.res];
    const actualNeed = plan.qty * inputFulfillment;
    totalGoodsVolume += actualNeed;
    let remainingNeed = actualNeed;

    if (remainingNeed > 0.001 && inputBuf && inputBuf.stored > 0) {
      const fromBuf = Math.min(inputBuf.stored, remainingNeed);
      inputBuf.stored = Math.max(0, Number((inputBuf.stored - fromBuf).toFixed(2)));
      remainingNeed -= fromBuf;
    }
    if (remainingNeed > 0.001) {
      const localStock = building.storage[plan.res] ?? 0;
      const fromLocal = Math.min(localStock, remainingNeed);
      if (fromLocal > 0) {
        building.storage[plan.res] = Math.max(0, Number((localStock - fromLocal).toFixed(2)));
        remainingNeed -= fromLocal;
      }
    }
    if (remainingNeed > 0.001) {
      const warehouseTaken = consumeReachableWarehouseStock(state, player, plot, plan.res, remainingNeed);
      if (warehouseTaken.consumed > 0) {
        remainingNeed -= warehouseTaken.consumed;
        if (inputBuf && (!inputBuf.sourceMode || inputBuf.sourceMode === 'none')) {
          inputBuf.sourceMode = 'mine';
        }
      }
    }
    if (remainingNeed > 0.001 && canAffordEmergency) {
      // Pełny, realny koszt awaryjnego importu z rynku: ilość × cena rynkowa × 1.35 (+35% narzutu)
      const exactUnitEmergencyCost = getResourcePrice(state, plan.res) * 1.35;
      inputCost += remainingNeed * exactUnitEmergencyCost;
      remainingNeed = 0;
      if (inputBuf && inputBuf.stored <= 0.005) {
        inputBuf.sourceMode = 'market';
      }
    }
    if (missingInputResources.includes(plan.res) && inputBuf && inputBuf.stored <= 0.005) {
      inputBuf.sourceMode = 'none';
    }
  }

  building.missingInputResources = missingInputResources;
  building.status.missingInputs = missingInputResources.length > 0;
  building.efficiency = Math.round(rawEfficiency * 100 * inputFulfillment);
  building.consumptionPerTick = consumptionPerTick;

  const revCat =
    building.category === 'mining'
      ? 'Wydobycie'
      : building.category === 'processing'
        ? 'Przetwórstwo'
        : building.category === 'energy'
          ? 'Energetyka'
          : building.category === 'waste'
            ? 'Gospodarka Odpadami i Ścieki'
            : building.category === 'real_estate' || building.category === 'attractions' || building.category === 'finance'
              ? 'Nieruchomości, Atrakcje i Finanse'
              : 'Usługi i Bezpieczeństwo';

  // 7. Produkcja i przychód
  const depositRichness = def.requiredDeposit
    ? plot.deposits.find((d) => d.type === def.requiredDeposit)?.richness ?? 1
    : 1;

  const isTourismGoldTarget =
    building.type === 'hotel' ||
    building.type === 'resort' ||
    building.type === 'casino' ||
    building.type === 'shoppingMall' ||
    building.type === 'gastronomyBoulevard' ||
    building.type === 'arenaStadium' ||
    building.type === 'conventionCenter' ||
    building.type === 'amusementPark' ||
    building.type === 'culturalCenter' ||
    building.type === 'marinaPromenade' ||
    building.type === 'passengerTerminal' ||
    building.type === 'trainStation' ||
    building.type === 'metroStation' ||
    building.type === 'busDepot' ||
    building.type === 'jewelryLuxury';
  const breakthroughRevMult =
    btLive === 'ai_boom' && isAiBoomTech
      ? 1.45
      : btLive === 'energy_crisis' &&
          (building.category === 'energy' ||
            building.type === 'wasteIncinerator' ||
            building.type === 'plasmaGasificationPlant')
        ? 1.6
        : btLive === 'tourism_golden_era' && isTourismGoldTarget
          ? 1.5
          : 1.0;

  const baseServiceRevenue =
    !roadAccessOk || rawEfficiency <= 0.001 || (hasPhysicalInputsDef && inputFulfillment <= 0.001)
      ? 0
      : def.baseRevenue *
        rawEfficiency *
        econMult *
        boycottFactor *
        breakthroughRevMult *
        (hasPhysicalInputsDef ? inputFulfillment : 1);
  const productionPerTick: Partial<Record<ResourceType, number>> = {};
  if (fuelSpec && (building.status.noFuel || inputFulfillment <= 0.01)) {
    productionPerTick.electricity = 0;
  }

  const reachableWarehouses = state.plots.filter(
    (whPlot) =>
      whPlot.ownerId === player.id &&
      whPlot.building &&
      !whPlot.building.destroyedRuins &&
      (whPlot.building.type === 'warehouse' || whPlot.building.type === 'coldStorage') &&
      (() => {
        const route = canTransportGoodsBetweenPlots(state, plot, whPlot, player.id);
        return route.reachable && route.mode !== 'blocked';
      })()
  );

  const deliverToReachableWarehouses = (
    resType: ResourceType,
    desiredQty: number
  ): { storedTotal: number; locations: { plotId: string; qty: number }[] } => {
    if (desiredQty <= 0.0001 || reachableWarehouses.length === 0) {
      return { storedTotal: 0, locations: [] };
    }
    let remainingToStore = desiredQty;
    let storedTotal = 0;
    const locations: { plotId: string; qty: number }[] = [];
    for (const whPlot of reachableWarehouses) {
      if (remainingToStore <= 0.0001) break;
      const whCap = Math.max(1, whPlot.building?.storageCapacity ?? 600);
      const whUsed = getPlotLocationStockForResource(player, whPlot.id, resType);
      const whFree = Math.max(0, whCap - whUsed);
      if (whFree <= 0.001) continue;
      const putQty = Number(Math.min(remainingToStore, whFree).toFixed(2));
      if (putQty <= 0.0001) continue;
      addPlotWarehouseStock(player, whPlot.id, resType, putQty);
      locations.push({ plotId: whPlot.id, qty: putQty });
      remainingToStore = Math.max(0, Number((remainingToStore - putQty).toFixed(4)));
      storedTotal += putQty;
    }
    return { storedTotal: Number(storedTotal.toFixed(2)), locations };
  };

  const hasLawFirmPre = state.plots.some(
    (p) => p.ownerId === player.id && p.building?.type === 'lawFirm' && p.building.isActive && !p.building.destroyedRuins
  );
  const effectiveCITPreview = Math.max(
    0.04,
    state.taxRate *
      (1 - entMods.taxReduction - techMods.taxReduction - (hasLawFirmPre ? 0.1 : 0)) *
      (player.activeTaxReliefTicks > 0 ? 0.6 : 1)
  );

  let outputMarketRevenue = 0;
  let totalPhysicalProduced = 0;
  let totalPhysicalSold = 0;
  let anyOutputStorageFull = false;
  const canAutoExportOverflow =
    !isMpClosedEconomy && hasExternalMarketAccess(state, plot, player.id);

  for (const [resKey, baseOut] of Object.entries(def.outputs)) {
    const res = resKey as ResourceType;
    const produced =
      !roadAccessOk || rawEfficiency <= 0.001 || inputFulfillment <= 0.001
        ? 0
        : (baseOut ?? 0) * rawEfficiency * depositRichness * inputFulfillment * econMult;
    productionPerTick[res] = Number(produced.toFixed(2));
    if (produced <= 0) continue;

    supplyAccum[res] = (supplyAccum[res] ?? 0) + produced;
    totalGoodsVolume += produced;

    const isPhysicalTradeable =
      res !== 'electricity' && res !== 'water' && RESOURCE_DEFINITIONS[res]?.tradeable !== false;

    if (isPhysicalTradeable) {
      totalPhysicalProduced += produced;
      const resCap = getPlayerResourceStockCap(state, player);
      const resUsed = getPlayerUnifiedResourceStock(player, res);
      const resFree = Math.max(0, Number((resCap - resUsed).toFixed(2)));

      const storeInFull = Boolean(building.stockpileOutput);
      const splitPct = storeInFull ? 100 : getResourceStorageSplitPercent(player, res);
      const desiredStore = storeInFull
        ? Number(produced.toFixed(2))
        : reachableWarehouses.length > 0
          ? Number((produced * (splitPct / 100)).toFixed(2))
          : 0;
      const toStore = Number(Math.min(desiredStore, resFree).toFixed(2));

      if (toStore > 0.001) {
        const whRes = deliverToReachableWarehouses(res, toStore);
        const locs = [...whRes.locations];
        const remToCentral = Math.max(0, Number((toStore - whRes.storedTotal).toFixed(2)));
        if (remToCentral > 0.001) {
          addPlayerWarehouseStock(state, player, res, remToCentral, plot.id);
          locs.push({ plotId: plot.id, qty: remToCentral });
        }
        utilitySnapshot?.producedLots?.push({
          resource: res,
          plotId: plot.id,
          playerId: player.id,
          qty: toStore,
          unitPrice: 0,
          storedInWarehouse: true,
          storedLocations: locs,
          revCat,
        });
      }

      if (desiredStore > toStore + 0.01) {
        anyOutputStorageFull = true;
      }

      const remainder = Math.max(0, Number((produced - toStore).toFixed(2)));

      // Przekierowanie pod aktywne kontrakty sprzedaży B2B (jeśli budynek nie jest w trybie 100% na własny użytek)
      const rawNeedB2B = utilitySnapshot?.b2bDivertRemaining?.[res] ?? 0;
      const needB2BAfterWh = Math.max(0, rawNeedB2B - toStore);
      if (rawNeedB2B > 0 && toStore > 0 && utilitySnapshot?.b2bDivertRemaining) {
        utilitySnapshot.b2bDivertRemaining[res] = Math.max(
          0,
          Number((rawNeedB2B - Math.min(rawNeedB2B, toStore)).toFixed(2))
        );
      }
      const diverted =
        !storeInFull && needB2BAfterWh > 0.001 ? Math.min(remainder, needB2BAfterWh) : 0;
      if (diverted > 0.001 && utilitySnapshot?.b2bDivertRemaining) {
        utilitySnapshot.b2bDivertRemaining[res] = Math.max(
          0,
          Number((needB2BAfterWh - diverted).toFixed(2))
        );
        addPlayerWarehouseStock(state, player, res, diverted, plot.id);
        utilitySnapshot.producedLots?.push({
          resource: res,
          plotId: plot.id,
          playerId: player.id,
          qty: diverted,
          unitPrice: 0,
          storedInWarehouse: true,
          storedLocations: [{ plotId: plot.id, qty: diverted }],
          revCat,
        });
      }

      const leftoverForMarket = Math.max(0, Number((remainder - diverted).toFixed(2)));
      // W otwartym SP nadwyżka ponad limit magazynu automatycznie eksportuje się na rynek;
      // w gospodarce zamkniętej (MP / Liga 1h) limit blokuje magazynowanie ponad próg bez darmowego zysku od NPC.
      const canSellLeftover = !storeInFull || canAutoExportOverflow;
      const marketSold = canSellLeftover ? leftoverForMarket : 0;
      if (marketSold > 0.001) {
        const unitPrice =
          getResourcePrice(state, res) * (1 + entMods.sellPriceBonus + bMods.tariffBonus);
        outputMarketRevenue += marketSold * unitPrice;
        totalPhysicalSold += marketSold;
        utilitySnapshot?.producedLots?.push({
          resource: res,
          plotId: plot.id,
          playerId: player.id,
          qty: marketSold,
          unitPrice,
          storedInWarehouse: false,
          citRate: effectiveCITPreview,
          revCat,
        });
      }
    } else {
      // Media (prąd / woda): brak fantomowej gotówki w fabrykach ustawionych na 100% na użytek własny
      if (!building.stockpileOutput || building.category === 'energy') {
        const utilScale = res === 'electricity' ? 0.32 : res === 'water' ? 0.36 : 1.0;
        const unitPrice =
          getResourcePrice(state, res) * (1 + entMods.sellPriceBonus + bMods.tariffBonus) * utilScale;
        outputMarketRevenue += produced * unitPrice;
        utilitySnapshot?.producedLots?.push({
          resource: res,
          plotId: plot.id,
          playerId: player.id,
          qty: produced,
          unitPrice,
          storedInWarehouse: false,
          citRate: effectiveCITPreview,
          revCat,
        });
      }
    }
  }
  building.status.storageFull = anyOutputStorageFull;
  building.productionPerTick = productionPerTick;

  // Przy 100% magazynowania na użytek własny (totalPhysicalSold === 0) przychód rynkowy wynosi dokładnie 0 zł
  const soldFraction =
    totalPhysicalProduced > 0.001 ? totalPhysicalSold / totalPhysicalProduced : 1;
  let grossRevenue = baseServiceRevenue * soldFraction + outputMarketRevenue;

  // 8. Punkty badań i wpływów z mechaniką malejących przychodów (100% / 45% / 22% / 10% / 6%)
  const getSameTypeDiminishingFactor = (): number => {
    let priorActive = 0;
    for (let idx = 0; idx < state.plots.length; idx++) {
      const p = state.plots[idx];
      if (p.id === plot.id) break;
      if (
        p.ownerId === player.id &&
        p.building &&
        p.building.type === building.type &&
        p.building.isActive &&
        !p.building.destroyedRuins &&
        hasRoadAccess(state, p, player.id)
      ) {
        priorActive++;
      }
    }
    if (priorActive === 0) return 1.0;
    if (priorActive === 1) return 0.45;
    if (priorActive === 2) return 0.22;
    if (priorActive === 3) return 0.1;
    return 0.06;
  };
  const dimFactor = getSameTypeDiminishingFactor();

  const effectiveOperatingFactor = hasPhysicalInputsDef ? inputFulfillment : 1;

  if (
    roadAccessOk &&
    effectiveOperatingFactor > 0.001 &&
    (building.category === 'education' ||
      building.type === 'spaceCenter' ||
      building.type === 'intelligenceCenter' ||
      building.type === 'biotechLab') &&
    utilityFactor > 0.25
  ) {
    const baseRP =
      building.type === 'highSchool'
        ? 1.1
        : building.type === 'university'
          ? 2.8
          : building.type === 'rdLab'
            ? 4.2
            : building.type === 'dataCenter'
              ? 3.2
              : building.type === 'giantResearchSpire'
                ? 6.5
                : building.type === 'spaceCenter'
                  ? 2.2
                  : building.type === 'biotechLab'
                    ? 1.8
                    : 1.0;
    const grantMult = state.activeEvents.some((e) => e.effects.some((ef) => ef.kind === 'researchBoost'))
      ? 1.4
      : 1;
    player.researchPoints +=
      baseRP *
      dimFactor *
      (1 + bMods.researchBonus + synergyRes.researchClusterBonus) *
      archMods.researchSpeedMult *
      Math.min(1.5, rawEfficiency * effectiveOperatingFactor) *
      grantMult;
  }

  if (roadAccessOk && ((building.category === 'attractions' && building.type !== 'casino') || building.type === 'biotechLab' || building.type === 'verticalFarm')) {
    state.voterMood = Math.min(100, state.voterMood + 0.18 * dimFactor);
    player.reputation = Math.min(100, player.reputation + 0.15 * dimFactor);
  }
  if (roadAccessOk && building.type === 'wasteIncinerator' && archMods.incineratorApprovalPenalty > 0) {
    player.influence.voterApproval = Math.max(0, player.influence.voterApproval - archMods.incineratorApprovalPenalty);
  }
  if (roadAccessOk && building.type === 'hospital') {
    state.voterMood = Math.min(100, state.voterMood + 0.22 * dimFactor);
    player.reputation = Math.min(100, player.reputation + 0.2 * dimFactor);
  }
  if (roadAccessOk && building.type === 'casino') {
    player.influence.churchSupport = Math.max(0, player.influence.churchSupport - 0.35);
    state.voterMood = Math.max(-100, state.voterMood - 0.14);
    const nearbyLuxury = state.plots.some(
      (p) =>
        p.id !== plot.id &&
        p.building?.isActive &&
        (p.building.type === 'hotel' ||
          p.building.type === 'resort' ||
          p.building.type === 'jewelryWorkshop') &&
        Math.hypot(p.gridX - plot.gridX, p.gridY - plot.gridY) <= 4.5
    );
    if (nearbyLuxury) {
      grossRevenue = Math.round(grossRevenue * 1.08);
    }
  }
  if (building.type === 'corporateHQ') {
    player.researchPoints += 0.25 * archMods.researchSpeedMult;
    player.influence.financial += 0.2;
  }
  if (roadAccessOk && (building.type === 'jewelryWorkshop' || building.type === 'jewelryLuxury')) {
    player.reputation = Math.min(100, player.reputation + (building.type === 'jewelryLuxury' ? 0.25 : 0.12) * dimFactor);
  }
  // season1DominionSpire jest czysto kosmetyczną dekoracją (1:1 z Parkiem Miejskim — 0% Pay-to-Win)
  if (roadAccessOk && building.type === 'coldStorage') {
    state.voterMood = Math.min(100, state.voterMood + 0.1);
  }
  if (
    roadAccessOk &&
    (building.type === 'lobbyOffice' ||
      building.type === 'investmentBank' ||
      building.type === 'giantConglomerateVault')
  ) {
    const finMult = building.type === 'giantConglomerateVault' ? 2.0 : 1.0;
    player.influence.financial += 0.45 * finMult * dimFactor * Math.min(1.5, rawEfficiency);
  }
  if (roadAccessOk && building.type === 'mediaAgency') {
    player.influence.mediaControl = Math.min(100, player.influence.mediaControl + 0.4 * dimFactor);
    player.influence.social += 0.38 * dimFactor;
    player.influence.voterApproval = Math.min(100, player.influence.voterApproval + 0.15 * dimFactor);
  }
  if (roadAccessOk && building.type === 'churchFoundation') {
    player.influence.churchSupport = Math.min(100, player.influence.churchSupport + 0.45 * dimFactor);
    player.influence.social += 0.42 * dimFactor;
    state.voterMood = Math.min(100, state.voterMood + 0.2 * dimFactor);
  }
  if (
    roadAccessOk &&
    effectiveOperatingFactor > 0.001 &&
    (building.type === 'weaponsComplex' || building.type === 'intelligenceCenter' || building.type === 'militaryBase')
  ) {
    const milMult = building.type === 'militaryBase' ? 1.45 : 0.9;
    player.influence.military +=
      0.45 * milMult * dimFactor * Math.min(1.5, rawEfficiency * effectiveOperatingFactor);
    player.militaryPower = Math.min(
      350,
      player.militaryPower + 0.6 * milMult * dimFactor * effectiveOperatingFactor
    );
    if (building.type === 'militaryBase') {
      state.voterMood = Math.max(-100, state.voterMood - 0.08);
    }
  }

  // 9. Koszty operacyjne
  const hr = calculateBuildingHRPayroll(building, state, player);
  const elecPrice = getResourcePrice(state, 'electricity');
  const waterPrice = getResourcePrice(state, 'water');
  const energyCost =
    elecNeeded > 0 && powerFactor > 0
      ? elecNeeded * (elecPrice / 10) * (techMods.hasSmartGrid ? 0.85 : 1)
      : 0;
  const waterCost = waterNeeded > 0 && waterFactor > 0 ? waterNeeded * (waterPrice / 5) : 0;

  const fuelPrice = getResourcePrice(state, 'fuel');
  const hasAdjacentHighway = state.plots.some(
    (p) =>
      p.roadType === 'highway' &&
      Math.hypot(p.gridX - plot.gridX, p.gridY - plot.gridY) <= 1.5
  );
  const effectiveRoadDist = hasAdjacentHighway
    ? Math.max(0.4, plot.distanceToRoad * 0.65)
    : plot.distanceToRoad;
  const rawTransportCost = calculateTransportCostForBuilding(
    effectiveRoadDist,
    totalGoodsVolume,
    fuelPrice,
    player,
    state,
    logiMode
  );
  const transportCost = rawTransportCost * (1 - synergyRes.internalTransportDiscount);

  const fleetUpkeep = building.fleetSize
    ? building.fleetSize * 210 * (building.category === 'logistics' ? archMods.passengerFleetCostMult : 1)
    : 0;
  const hasHQDiscount = state.plots.some(
    (p) => p.ownerId === player.id && p.building?.type === 'corporateHQ' && p.building.isActive
  )
    ? 0.9
    : 1.0;
  const safetyMaintenanceFactor =
    building.category === 'safety' ? Math.max(0.5, 1 - entMods.safetyDiscount) : safetyCov.hasFireStation ? 0.85 : 1.0;
  const upkeepArchMult =
    building.category === 'mining' || building.category === 'processing'
      ? archMods.industrialUpkeepMult
      : building.category === 'logistics'
        ? archMods.passengerFleetCostMult
        : 1.0;
  const insurancePremium = building.insured ? getInsurancePremiumPerTick(building) : 0;

  const isGreenTransitionEco =
    state.settings.scenarioId === 'green_transition' &&
    (building.type === 'windFarm' ||
      building.type === 'solarFarm' ||
      building.type === 'geothermalPlant' ||
      building.type === 'hydroPowerPlant' ||
      building.type === 'fusionReactor' ||
      building.type === 'recyclingPlant' ||
      building.type === 'bioSewagePlant' ||
      building.type === 'closedLoopSewagePlant' ||
      building.type === 'plasmaGasificationPlant' ||
      building.type === 'renewableFarm' ||
      building.type === 'batteryFactory' ||
      building.type === 'cityPark' ||
      building.type === 'waterTreatmentPlant');
  const greenMaintDiscount = isGreenTransitionEco ? 0.7 : 1.0;

  const maintenance =
    (def.baseMaintenance + fleetUpkeep) *
    (1 - Math.min(0.4, bMods.costReduction)) *
    safetyMaintenanceFactor *
    hasHQDiscount *
    upkeepArchMult *
    preset.maintenanceMult *
    greenMaintDiscount *
    (building.type === 'warehouse' ? 1 - entMods.warehouseDiscount : 1) +
    insurancePremium;

  const effectivePollution = Math.max(0, def.pollutionLevel + bMods.pollutionDelta);
  const envShield = player.actionCooldowns['env_shield'] ? 0.1 : 1;
  const greenPolicyMult = state.activeEvents.some((e) => e.id === 'green_subsidies') ? 1.5 : 1;
  const greenScenarioPolluteMult =
    state.settings.scenarioId === 'green_transition' ? (state.carbonTaxActive ? 2.4 : 1.5) : 1.0;
  const govEcoPenaltyMult =
    state.government?.currentGov === 'ecological'
      ? GOVERNMENT_CONFIGS.ecological.coalPenaltyMult
      : state.government?.currentGov === 'free_market'
        ? GOVERNMENT_CONFIGS.free_market.coalPenaltyMult
        : 1.0;
  const carbonTaxExtra =
    state.carbonTaxActive &&
    (building.type === 'coalPowerPlant' ||
      building.type === 'coalMine' ||
      building.type === 'wasteIncinerator' ||
      building.type === 'oilRefinery' ||
      building.type === 'steelMill')
      ? state.settings.scenarioId === 'green_transition'
        ? building.type === 'steelMill' || building.type === 'coalMine'
          ? 2_800
          : 5_200
        : 2_600
      : 0;
  const sanitationFine =
    ((building.status.sewageCrisis ? 420 : 0) + (building.status.wasteCrisis ? 360 : 0)) * preset.utilityPenaltyMult;
  const environmentalFine =
    (effectivePollution > 3 && !bMods.cleanFilter
      ? effectivePollution *
        115 *
        envShield *
        greenPolicyMult *
        greenScenarioPolluteMult *
        govEcoPenaltyMult *
        archMods.pollutionFineMult *
        (1 - techMods.taxReduction) *
        (techMods.hasCleanHeavy ? 0.5 : 1) *
        (techMods.hasCrisisShield ? 0.72 : 1)
      : 0) +
    sanitationFine +
    carbonTaxExtra * (techMods.hasCleanHeavy ? 0.65 : 1);

  const hasLawFirm = state.plots.some(
    (p) => p.ownerId === player.id && p.building?.type === 'lawFirm' && p.building.isActive && !p.building.destroyedRuins
  );
  const prepaidEmergencyInputCost = Math.max(0, building.pendingEmergencyInputCost ?? 0);
  building.pendingEmergencyInputCost = 0;
  const displayInputCost = inputCost + prepaidEmergencyInputCost;
  const operatingCostsDisplay =
    displayInputCost + hr.wages + hr.zus + energyCost + waterCost + transportCost + maintenance + environmentalFine;
  const taxableProfit = Math.max(0, grossRevenue - operatingCostsDisplay);
  const effectiveCIT = Math.max(
    0.04,
    state.taxRate *
      (1 - entMods.taxReduction - techMods.taxReduction - (hasLawFirm ? 0.1 : 0)) *
      (player.activeTaxReliefTicks > 0 ? 0.6 : 1)
  );
  const taxes =
    taxableProfit * effectiveCIT +
    (building.category === 'processing' ? grossRevenue * GAME_CONFIG.vatExciseRate * 0.25 : 0);

  const totalCostsDisplay = operatingCostsDisplay + taxes;
  const netProfitDisplay = grossRevenue - totalCostsDisplay;
  // Gotówka odejmuje wyłącznie bieżący inputCost (prepaidEmergencyInputCost został już pobrany przy dostawie paliwa)
  const cashNetDelta =
    grossRevenue -
    (inputCost + hr.wages + hr.zus + energyCost + waterCost + transportCost + maintenance + environmentalFine + taxes);

  building.revenue = Math.round(grossRevenue);
  building.costs = {
    inputs: Math.round(displayInputCost),
    wages: Math.round(hr.wages),
    zus: Math.round(hr.zus),
    energy: Math.round(energyCost),
    water: Math.round(waterCost),
    transport: Math.round(transportCost),
    maintenance: Math.round(maintenance),
    environmentalFine: Math.round(environmentalFine),
    taxes: Math.round(taxes),
    total: Math.round(totalCostsDisplay),
  };
  building.netProfit = Math.round(netProfitDisplay);

  player.cash += cashNetDelta;
  player.totalRevenueEarned += grossRevenue;

  player.lastTickRevenueByCategory[revCat] =
    (player.lastTickRevenueByCategory[revCat] ?? 0) + grossRevenue;

  player.lastTickCostsByCategory['Surowce i Wsad'] =
    (player.lastTickCostsByCategory['Surowce i Wsad'] ?? 0) + inputCost;
  player.lastTickCostsByCategory['Kadry i Składki ZUS'] =
    (player.lastTickCostsByCategory['Kadry i Składki ZUS'] ?? 0) + hr.wages + hr.zus;
  player.lastTickCostsByCategory['Logistyka i Media'] =
    (player.lastTickCostsByCategory['Logistyka i Media'] ?? 0) + transportCost + energyCost + waterCost;
  player.lastTickCostsByCategory['Utrzymanie i Kary'] =
    (player.lastTickCostsByCategory['Utrzymanie i Kary'] ?? 0) + maintenance + environmentalFine;

  player.lastTickTaxes.cit += taxes;
  player.lastTickTaxes.environmental += environmentalFine;

  if (effectivePollution >= 6) {
    state.voterMood = Math.max(-100, state.voterMood - (techMods.hasCleanHeavy ? 0.045 : 0.08));
  }
  if (techMods.hasCrisisShield && state.voterMood < 50 && building.category === 'safety') {
    state.voterMood = Math.min(50, state.voterMood + 0.04);
  }
}

/**
 * Fizyczna logistyka wsadu i paliwa do elektrowni oraz zakładów produkcyjnych w 3 priorytetach:
 * 1) Własne połączone kopalnie/zakłady lub magazyn klastra,
 * 2) Aktywne osiągalne kontrakty B2B,
 * 3) Opcjonalny awaryjny import z rynku dla elektrowni (lub spot przy braku własnych źródeł).
 */
export function processPowerPlantFuelDeliveriesTick(
  state: GameState,
  producedLots: ProducedResourceLot[],
  b2bReceipts: B2BFuelReceipt[]
): void {
  state.fuelDeliveries = [];
  const rawDeliveries: ActiveFuelDelivery[] = [];
  const plotsById = new Map<string, Plot>();
  for (const p of state.plots) plotsById.set(p.id, p);
  const clusters = computeNetworkClusters(state);
  const isMpClosedEconomy = isClosedEconomyMode(state.settings.mode);

  for (const plantPlot of state.plots) {
    const b = plantPlot.building;
    if (!b || !b.isActive || b.destroyedRuins) continue;
    const specs = getPhysicalInputSpecsForBuilding(b.type);
    if (specs.length === 0) continue;

    const owner = plantPlot.ownerId ? state.players.find((pl) => pl.id === plantPlot.ownerId) : undefined;
    if (!owner || owner.isEliminated) continue;

    ensureBuildingInputBuffers(b);
    const roadOk = isRoadExemptBuilding(b.type) || hasRoadAccess(state, plantPlot, owner.id);
    const reachableWhCount = roadOk ? countReachableWarehousesForPlot(state, owner.id, plantPlot) : 0;
    const hasAdjacentHighway =
      roadOk &&
      state.plots.some(
        (p) =>
          p.roadType === 'highway' &&
          Math.abs(p.gridX - plantPlot.gridX) + Math.abs(p.gridY - plantPlot.gridY) <= 2
      );
    const econMult = Math.max(0.5, state.settings.economyMultiplier || 1);

    for (const spec of specs) {
      const buf = b.inputBuffers![spec.resource]!;
      // Dynamiczne zapotrzebowanie i pojemność bufora skalowana z załogą, poziomem i wydajnością zakładu
      const efficiencyScale = Math.max(1, (b.efficiency || 100) / 100);
      const actualConsumption = Math.max(
        spec.consumptionPerTick * econMult,
        b.consumptionPerTick?.[spec.resource] ?? spec.consumptionPerTick * efficiencyScale * econMult
      );
      const scaledMaxStock = Math.max(
        spec.maxStock,
        Number((actualConsumption * (4.5 + Math.max(0, b.level - 1) * 0.65)).toFixed(1))
      );
      const maxStock = spec.isPowerFuel ? Math.max(b.fuelMax ?? 0, scaledMaxStock) : scaledMaxStock;
      buf.max = maxStock;
      let stored = spec.isPowerFuel ? Math.max(0, b.fuelStored ?? buf.stored) : Math.max(0, buf.stored);

      if (spec.isPowerFuel) {
        b.fuelMax = maxStock;
        b.fuelResource = b.fuelResource ?? spec.resource;
      }

      if (!roadOk) {
        buf.stored = stored;
        buf.sourceMode = 'none';
        if (spec.isPowerFuel) {
          b.fuelStored = stored;
          b.fuelLevel = Math.max(0, Math.min(100, Math.round((stored / Math.max(0.1, maxStock)) * 100)));
          b.fuelSourceMode = 'none';
        }
        continue;
      }

      // Przepustowość dostaw ciężarówek rośnie wraz z poziomem budynku, załogą, magazynami i autostradą:
      // w pełni obsadzona Elektrownia Atomowa / fabryka L4-L5 z pełnym magazynem ZAWSZE odbiera 100% wsadu.
      const staffFactor = Math.max(1, b.workers / Math.max(1, b.maxWorkers * 0.5));
      const levelFactor = 1 + Math.max(0, b.level - 1) * 0.35;
      const whBonus = 1 + Math.min(4, reachableWhCount) * 0.35;
      const highwayBonus = hasAdjacentHighway ? 1.35 : 1.0;
      const deliveryThroughputCap = Math.max(
        actualConsumption * 2.25,
        spec.consumptionPerTick * 2.2 * levelFactor * Math.min(1.6, staffFactor) * whBonus * highwayBonus
      );
      const headroom = Math.max(0, maxStock - stored);
      let need = Math.min(headroom, deliveryThroughputCap);
      let sourceMode: NonNullable<Building['fuelSourceMode']> = 'none';

      // Priorytet 1a: Bieżąca produkcja własnych połączonych kopalń / zakładów (zero duplikacji i zero podwójnego CIT!)
      if (need > 0.01) {
        const candidateLots = producedLots
          .filter(
            (lot) =>
              lot.playerId === owner.id &&
              lot.qty > 0.01 &&
              lot.plotId !== plantPlot.id &&
              spec.acceptedResources.includes(lot.resource)
          )
          .sort((a, z) => {
            const ap = a.resource === spec.resource ? 0 : 1;
            const zp = z.resource === spec.resource ? 0 : 1;
            return ap - zp;
          });

        for (const lot of candidateLots) {
          if (need <= 0.01) break;
          const srcPlot = plotsById.get(lot.plotId);
          if (!srcPlot) continue;
          const route = canTransportGoodsBetweenPlots(state, srcPlot, plantPlot, owner.id);
          if (!route.reachable || route.mode === 'blocked') continue;

          const desiredTake = Math.min(need, lot.qty);
          let actualTaken = 0;

          if (!lot.storedInWarehouse) {
            actualTaken = desiredTake;
            const refund = actualTaken * lot.unitPrice;
            const citRate = lot.citRate ?? state.taxRate;
            const srcBuilding = srcPlot.building;
            const citRefund = srcBuilding
              ? Math.min(Math.max(0, srcBuilding.costs.taxes), refund * citRate)
              : 0;
            // Zwróć przychód spot + nadpłacony CIT, aby dostawa wewnętrzna NIE była opodatkowana podwójnie!
            owner.cash -= refund - citRefund;
            owner.totalRevenueEarned = Math.max(0, owner.totalRevenueEarned - refund);
            owner.lastTickTaxes.cit = Math.max(0, owner.lastTickTaxes.cit - citRefund);
            if (lot.revCat) {
              owner.lastTickRevenueByCategory[lot.revCat] = Math.max(
                0,
                (owner.lastTickRevenueByCategory[lot.revCat] ?? 0) - refund
              );
            }
            if (srcBuilding) {
              srcBuilding.revenue = Math.max(0, Math.round(srcBuilding.revenue - refund));
              srcBuilding.costs.taxes = Math.max(0, Math.round(srcBuilding.costs.taxes - citRefund));
              srcBuilding.costs.total = Math.max(0, Math.round(srcBuilding.costs.total - citRefund));
              srcBuilding.netProfit = Math.round(srcBuilding.netProfit - refund + citRefund);
            }
          } else {
            let remToDeduct = desiredTake;
            if (srcPlot.building && (srcPlot.building.storage[lot.resource] ?? 0) > 0.001) {
              const fromLocal = Math.min(remToDeduct, srcPlot.building.storage[lot.resource] ?? 0);
              srcPlot.building.storage[lot.resource] = Math.max(
                0,
                Number(((srcPlot.building.storage[lot.resource] ?? 0) - fromLocal).toFixed(2))
              );
              actualTaken += fromLocal;
              remToDeduct -= fromLocal;
            }
            if (remToDeduct > 0.001 && lot.storedLocations && lot.storedLocations.length > 0) {
              for (const locEntry of lot.storedLocations) {
                if (remToDeduct <= 0.001) break;
                if (locEntry.qty <= 0.001) continue;
                const locPlot = plotsById.get(locEntry.plotId);
                if (!locPlot) continue;
                const locRoute = canTransportGoodsBetweenPlots(state, locPlot, plantPlot, owner.id);
                if (!locRoute.reachable || locRoute.mode === 'blocked') continue;
                const fromLoc = consumePlotWarehouseStock(
                  owner,
                  locEntry.plotId,
                  lot.resource,
                  Math.min(remToDeduct, locEntry.qty)
                );
                if (fromLoc > 0) {
                  locEntry.qty = Math.max(0, Number((locEntry.qty - fromLoc).toFixed(2)));
                  actualTaken += fromLoc;
                  remToDeduct -= fromLoc;
                }
              }
            }
            if (remToDeduct > 0.001) {
              const fromSrcLoc = consumePlotWarehouseStock(owner, srcPlot.id, lot.resource, remToDeduct);
              if (fromSrcLoc > 0) {
                actualTaken += fromSrcLoc;
                remToDeduct -= fromSrcLoc;
              }
            }
          }

          if (actualTaken <= 0.001) continue;
          lot.qty = Math.max(0, Number((lot.qty - actualTaken).toFixed(2)));
          stored += actualTaken;
          need = Math.max(0, need - actualTaken);
          sourceMode = 'mine';
          rawDeliveries.push({
            fromPlotId: route.fromPlotId || srcPlot.id,
            toPlotId: route.toPlotId || plantPlot.id,
            resource: lot.resource,
            mode: route.mode,
            ownerId: owner.id,
          });
        }
      }

      // Priorytet 1b: Zapas z własnego magazynu klastra / magazynu centralnego / połączonego portu lub lotniska
      if (need > 0.01) {
        for (const res of spec.acceptedResources) {
          if (need <= 0.01) break;
          const taken = consumeReachableWarehouseStock(state, owner, plantPlot, res, need);
          if (taken.consumed > 0) {
            stored += taken.consumed;
            need = Math.max(0, need - taken.consumed);
            sourceMode = 'mine';
            for (const d of taken.deliveries) {
              rawDeliveries.push({
                fromPlotId: d.fromPlotId,
                toPlotId: plantPlot.id,
                resource: res,
                mode: d.mode,
                ownerId: owner.id,
              });
            }
          }
        }
      }

      // Priorytet 2: Dostawy z aktywnych kontraktów B2B w zasięgu transportu
      if (need > 0.01) {
        for (const rcpt of b2bReceipts) {
          if (need <= 0.01) break;
          if (rcpt.buyerId !== owner.id || rcpt.remainingQty <= 0.01) continue;
          if (!spec.acceptedResources.includes(rcpt.resource)) continue;
          const arrivalPlot = plotsById.get(rcpt.arrivalPlotId);
          if (!arrivalPlot) continue;
          const route = canTransportGoodsBetweenPlots(state, arrivalPlot, plantPlot, owner.id);
          if (!route.reachable || route.mode === 'blocked') continue;

          const take = Math.min(need, rcpt.remainingQty);
          rcpt.remainingQty -= take;
          consumePlotWarehouseStock(owner, arrivalPlot.id, rcpt.resource, take);
          stored += take;
          need -= take;
          if (sourceMode === 'none') sourceMode = 'b2b';
          rawDeliveries.push({
            fromPlotId: rcpt.fromPlotId || route.fromPlotId || arrivalPlot.id,
            toPlotId: plantPlot.id,
            resource: rcpt.resource,
            mode: route.mode,
            ownerId: owner.id,
          });
        }
      }

      // Priorytet 3: Awaryjny import paliwa z rynku (elektrownie +35% narzutu, wyłącznie otwarte SP z gotówką)
      if (
        spec.isPowerFuel &&
        !isMpClosedEconomy &&
        need > 0.01 &&
        b.emergencyMarketImport &&
        hasExternalMarketAccess(state, plantPlot, owner.id)
      ) {
        const unitCost = getResourcePrice(state, spec.resource) * 1.35;
        const maxAffordableQty =
          unitCost > 0 && owner.cash > 0 ? Math.floor((owner.cash / unitCost) * 100) / 100 : 0;
        const buyQty = Math.max(0, Math.min(Number(need.toFixed(2)), maxAffordableQty));
        if (buyQty > 0.005) {
          const totalCost = buyQty * unitCost;
          owner.cash -= totalCost;
          owner.lastTickCostsByCategory['Surowce i Wsad'] =
            (owner.lastTickCostsByCategory['Surowce i Wsad'] ?? 0) + totalCost;
          b.pendingEmergencyInputCost = (b.pendingEmergencyInputCost ?? 0) + totalCost;
          stored += buyQty;
          need = Math.max(0, need - buyQty);
          if (sourceMode === 'none') sourceMode = 'market';

          const cid = clusters.clusterByPlotId.get(plantPlot.id) ?? 0;
          const clusterPlots = clusters.clusterPlots.get(cid) ?? [];
          const entryPlot =
            clusterPlots.find((p) => p.terrain === 'urban') ??
            clusterPlots.find(
              (p) =>
                p.building?.isActive &&
                (p.building.type === 'cargoPort' || p.building.type === 'cargoAirport')
            ) ??
            plantPlot;
          if (entryPlot.id !== plantPlot.id) {
            rawDeliveries.push({
              fromPlotId: entryPlot.id,
              toPlotId: plantPlot.id,
              resource: spec.resource,
              mode: 'road',
              ownerId: owner.id,
            });
          }
        }
      } else if (
        !spec.isPowerFuel &&
        sourceMode === 'none' &&
        !isMpClosedEconomy &&
        Boolean(b.emergencyMarketImport) &&
        hasExternalMarketAccess(state, plantPlot, owner.id)
      ) {
        sourceMode = 'market';
      }

      const finalStored = Math.min(maxStock, Number(stored.toFixed(2)));
      buf.stored = finalStored;
      buf.sourceMode = sourceMode;

      if (spec.isPowerFuel) {
        b.fuelStored = finalStored;
        b.fuelLevel = Math.max(0, Math.min(100, Math.round((finalStored / Math.max(0.1, maxStock)) * 100)));
        b.fuelSourceMode = sourceMode;
        b.status.noFuel = finalStored <= 0.005;
      }
    }
  }

  // Priorytetyzuj dostawy gracza lokalnego, deduplikuj trasy i utrzymaj limit obiektów (60 FPS)
  rawDeliveries.sort((a, z) => {
    const aLocal = a.ownerId === state.currentPlayerId ? 0 : 1;
    const zLocal = z.ownerId === state.currentPlayerId ? 0 : 1;
    return aLocal - zLocal;
  });
  const seenDel = new Set<string>();
  for (const d of rawDeliveries) {
    const k = `${d.fromPlotId}|${d.toPlotId}|${d.resource}`;
    if (seenDel.has(k)) continue;
    seenDel.add(k);
    state.fuelDeliveries.push(d);
    if (state.fuelDeliveries.length >= 20) break;
  }
}

/**
 * Automatyczny eksport nadwyżek magazynowych przekraczających niezależny limit per surowiec (w otwartym SP).
 * Zapobiega trwałemu „wiszeniu” przerośniętych zapasów (np. ze starszych zapisów lub po wyburzeniu magazynu).
 * W gospodarce zamkniętej (MP / Liga 1h) nie eksportuje do NPC — nowe dostawy są po prostu blokowane na progu limitu.
 */
export function processWarehouseOverflowExportTick(state: GameState): void {
  if (isClosedEconomyMode(state.settings.mode)) return;

  for (const player of state.players) {
    if (player.isEliminated) continue;
    const hasAccess = state.plots.some(
      (p) =>
        p.ownerId === player.id &&
        p.building &&
        p.building.isActive &&
        !p.building.destroyedRuins &&
        hasExternalMarketAccess(state, p, player.id)
    );
    if (!hasAccess) continue;

    const cap = getPlayerResourceStockCap(state, player);
    for (const res of PHYSICAL_WAREHOUSE_RESOURCE_LIST) {
      if ((player.actionCooldowns?.[`sell_lock_${res}`] ?? 0) > 0) continue;
      const stock = getPlayerUnifiedResourceStock(player, res);
      if (stock <= cap + 0.01) continue;

      const excess = Number((stock - cap).toFixed(2));
      const toExport = Number(
        Math.min(excess, Math.max(500, Math.ceil(excess * 0.35))).toFixed(2)
      );
      if (toExport <= 0.001) continue;

      const taken = consumePlayerWarehouseStockAny(player, res, toExport);
      if (taken <= 0.001) continue;

      const revenue = Math.round(taken * getResourcePrice(state, res));
      player.cash += revenue;
      player.totalRevenueEarned += revenue;
      player.lastTickRevenueByCategory['Nadwyżki Magazynowe'] =
        (player.lastTickRevenueByCategory['Nadwyżki Magazynowe'] ?? 0) + revenue;
    }
  }
}
