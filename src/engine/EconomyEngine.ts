import { DIFFICULTY_PRESETS, GAME_CONFIG, GOVERNMENT_CONFIGS, isClosedEconomyMode } from '../config/gameConfig';
import { getArchetypeDefinition } from '../data/archetypes';
import { BUILDING_DEFINITIONS } from '../data/buildings';
import { RESOURCE_DEFINITIONS } from '../data/resources';
import { getCurrentLanguage } from '../i18n';
import { formatCompactMoney, formatGameDate, formatMoney } from '../utils/formatters';
export { hasRoadAccess, isRoadExemptBuilding } from './TransportSystem';
import type {
  Building,
  BuildingType,
  GameState,
  MarketCyclePhase,
  MarketCycleState,
  MarketSectorKey,
  MonopolySegment,
  MonopolyShare,
  Player,
  Plot,
  ResourceType,
} from './types';

const RESOURCE_SECTOR_MAP: Partial<Record<ResourceType, MarketSectorKey>> = {
  gold: 'gold_luxury',
  diamonds: 'gold_luxury',
  jewelry: 'gold_luxury',
  coal: 'energy',
  oil: 'energy',
  fuel: 'energy',
  uranium: 'energy',
  electricity: 'energy',
  semiconductors: 'tech',
  lithium: 'tech',
  batteries: 'tech',
  electronics: 'tech',
  rareMetals: 'tech',
  chemicals: 'tech',
  ironOre: 'industry',
  copper: 'industry',
  steel: 'industry',
  prefabs: 'industry',
  gravel: 'industry',
  weapons: 'industry',
  water: 'green',
};

export function createInitialMarketCycles(): MarketCycleState[] {
  const specs: { sector: MarketSectorKey; name: string }[] = [
    { sector: 'gold_luxury', name: 'Indeks Złota i Luksusu (GLD)' },
    { sector: 'energy', name: 'Indeks Energetyczny (NRG)' },
    { sector: 'tech', name: 'Indeks High-Tech i Baterii (TEC)' },
    { sector: 'industry', name: 'Indeks Przemysłu Ciężkiego (IND)' },
    { sector: 'green', name: 'Indeks Żywności i Mediów (ECO)' },
  ];
  return specs.map((s) => ({
    sector: s.sector,
    name: s.name,
    phase: 'hossa',
    multiplier: 1.0,
    ticksRemaining: 24 + Math.floor(Math.random() * 18),
    indexValue: 1000,
    previousIndexValue: 1000,
    changePercent: 0,
    history: [1000],
  }));
}

export function updateMarketCyclesTick(state: GameState): void {
  if (!state.marketCycles || state.marketCycles.length === 0) {
    state.marketCycles = createInitialMarketCycles();
  }

  const isVolatileMutator = Boolean(state.settings.mutators?.volatileMarket);
  const isGoldRush = state.settings.scenarioId === 'gold_rush';
  const preset = DIFFICULTY_PRESETS[state.settings.difficultyPreset ?? 'standard'] ?? DIFFICULTY_PRESETS.standard;
  const crashMult = preset.crashFreqMult * (isVolatileMutator ? 1.4 : 1);

  for (const cycle of state.marketCycles) {
    cycle.ticksRemaining -= isVolatileMutator ? 2 : 1;
    let nextPhase: MarketCyclePhase = cycle.phase;

    if (cycle.ticksRemaining <= 0) {
      const r = Math.random();
      if (cycle.phase === 'hossa') {
        nextPhase = r < 0.34 * (isVolatileMutator || isGoldRush ? 1.25 : 1) ? 'banka' : 'korekta';
        cycle.multiplier = nextPhase === 'banka' ? 1.48 + Math.random() * 0.35 : 0.88 + Math.random() * 0.08;
        cycle.ticksRemaining = nextPhase === 'banka' ? 18 + Math.floor(Math.random() * 10) : 14 + Math.floor(Math.random() * 10);
      } else if (cycle.phase === 'banka') {
        nextPhase = r < Math.min(0.88, 0.68 * crashMult) ? 'krach' : 'korekta';
        cycle.multiplier = nextPhase === 'krach' ? 0.44 + Math.random() * 0.14 : 0.78 + Math.random() * 0.1;
        cycle.ticksRemaining = nextPhase === 'krach' ? 16 + Math.floor(Math.random() * 10) : 14 + Math.floor(Math.random() * 8);
      } else if (cycle.phase === 'krach') {
        nextPhase = r < 0.72 ? 'hossa' : 'korekta';
        cycle.multiplier = nextPhase === 'hossa' ? 1.12 + Math.random() * 0.2 : 0.85 + Math.random() * 0.1;
        cycle.ticksRemaining = 22 + Math.floor(Math.random() * 16);
      } else {
        // korekta
        nextPhase = r < 0.62 ? 'hossa' : r < 0.82 ? 'korekta' : 'krach';
        cycle.multiplier =
          nextPhase === 'hossa'
            ? 1.14 + Math.random() * 0.22
            : nextPhase === 'krach'
              ? 0.52 + Math.random() * 0.1
              : 0.9 + Math.random() * 0.08;
        cycle.ticksRemaining = 20 + Math.floor(Math.random() * 14);
      }

      if (nextPhase !== cycle.phase && (nextPhase === 'banka' || nextPhase === 'krach')) {
        const hl =
          nextPhase === 'banka'
            ? `🔥 Bańka spekulacyjna: ${cycle.name}`
            : `📉 KRACH rynkowy: ${cycle.name}`;
        const br =
          nextPhase === 'banka'
            ? `Kapitał masowo płynie do sektora — wyceny surowców sięgają +${Math.round((cycle.multiplier - 1) * 100)}%!`
            : `Gwałtowna wyprzedaż w sektorze zbiła wyceny o ${Math.round((1 - cycle.multiplier) * 100)}%.`;
        state.news.unshift({
          id: `mkt_${state.time.tick}_${cycle.sector}`,
          headline: hl,
          brief: br,
          fullText: br,
          analysis: `Cykl koniunkturalny sektora ${cycle.name} przeszedł w fazę ${nextPhase.toUpperCase()}.`,
          hints: ['Sprawdź wskaźniki sektorowe klikając pasek notowań giełdowych u góry ekranu.'],
          type: nextPhase === 'banka' ? 'opportunity' : 'negative',
          dateLabel: formatGameDate(state.time),
          tick: state.time.tick,
          read: false,
        });
        if (state.news.length > 40) state.news.pop();
      }
      cycle.phase = nextPhase;
    }

    const noise = (Math.random() - 0.5) * 32;
    const targetIdx = Math.max(280, Math.round(1000 * cycle.multiplier + noise));
    cycle.previousIndexValue = cycle.indexValue;
    cycle.indexValue = Math.max(250, Math.round(cycle.indexValue + (targetIdx - cycle.indexValue) * 0.22));
    cycle.changePercent = Number(
      (((cycle.indexValue - cycle.previousIndexValue) / Math.max(1, cycle.previousIndexValue)) * 100).toFixed(2)
    );
    cycle.history = [...cycle.history.slice(-29), cycle.indexValue];
  }
}

export function getResourcePrice(state: GameState, resource: ResourceType): number {
  const raw = state.resourcePrices.find((r) => r.type === resource)?.price;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  return RESOURCE_DEFINITIONS[resource]?.basePrice ?? 100;
}

export function getPlayerEntrepreneurModifiers(state: GameState, player: Player) {
  let profitBonus = 0;
  let taxReduction = 0;
  let loanInterestReduction = 0;
  let sellPriceBonus = 0;
  let buyPriceDiscount = 0;
  let buyoutDiscount = 0;
  let transportDiscount = 0;
  let warehouseDiscount = 0;
  let researchDiscount = 0;
  let researchSpeedBonus = 0;
  let influencePowerBonus = 0;
  let plotNegotiationBonus = 0;
  let safetyDiscount = 0;

  for (const def of state.entrepreneurSkillDefs) {
    if (player.entrepreneurSkills[def.id] !== 'done') continue;
    const m = def.modifiers;
    if (m.profitBonus) profitBonus += m.profitBonus;
    if (m.taxReduction) taxReduction += m.taxReduction;
    if (m.loanInterestReduction) loanInterestReduction += m.loanInterestReduction;
    if (m.sellPriceBonus) sellPriceBonus += m.sellPriceBonus;
    if (m.buyPriceDiscount) buyPriceDiscount += m.buyPriceDiscount;
    if (m.buyoutDiscount) buyoutDiscount += m.buyoutDiscount;
    if (m.transportDiscount) transportDiscount += m.transportDiscount;
    if (m.warehouseDiscount) warehouseDiscount += m.warehouseDiscount;
    if (m.researchDiscount) researchDiscount += m.researchDiscount;
    if (m.researchSpeedBonus) researchSpeedBonus += m.researchSpeedBonus;
    if (m.influencePowerBonus) influencePowerBonus += m.influencePowerBonus;
    if (m.plotNegotiationBonus) plotNegotiationBonus += m.plotNegotiationBonus;
    if (m.safetyDiscount) safetyDiscount += m.safetyDiscount;
  }

  // v1.5 hard caps prevent runaway +80% / -68% CEO skill tree stacking
  return {
    profitBonus: Math.min(0.3, profitBonus),
    taxReduction: Math.min(0.08, taxReduction),
    loanInterestReduction: Math.min(0.03, loanInterestReduction),
    sellPriceBonus: Math.min(0.3, sellPriceBonus),
    buyPriceDiscount: Math.min(0.25, buyPriceDiscount),
    buyoutDiscount: Math.min(0.25, buyoutDiscount),
    transportDiscount: Math.min(0.35, transportDiscount),
    warehouseDiscount: Math.min(0.35, warehouseDiscount),
    researchDiscount: Math.min(0.3, researchDiscount),
    researchSpeedBonus: Math.min(0.45, researchSpeedBonus),
    influencePowerBonus: Math.min(0.45, influencePowerBonus),
    plotNegotiationBonus: Math.min(0.35, plotNegotiationBonus),
    safetyDiscount: Math.min(0.35, safetyDiscount),
    hasLegalFortress: player.entrepreneurSkills['ent_neg_fortress'] === 'done',
  };
}

export function getPlayerGlobalTechModifiers(state: GameState, player: Player) {
  let miningBonus = 0;
  let processingBonus = 0;
  let energyBonus = 0;
  let logisticsReduction = 0;
  let sabotageDefense = 0;
  let sabotageAttack = 0;
  let droughtShield = 0;
  let researchSpeed = 0;
  let taxReduction = 0;
  let safetyBonus = 0;
  let militaryPower = 0;

  for (const def of state.globalTechDefs) {
    if (player.globalTech[def.id]?.status !== 'done') continue;
    const m = def.modifiers;
    if (m.miningBonus) miningBonus += m.miningBonus;
    if (m.processingBonus) processingBonus += m.processingBonus;
    if (m.energyBonus) energyBonus += m.energyBonus;
    if (m.logisticsReduction) logisticsReduction += m.logisticsReduction;
    if (m.sabotageDefense) sabotageDefense += m.sabotageDefense;
    if (m.sabotageAttack) sabotageAttack += m.sabotageAttack;
    if (m.droughtShield) droughtShield += m.droughtShield;
    if (m.researchSpeed) researchSpeed += m.researchSpeed;
    if (m.taxReduction) taxReduction += m.taxReduction;
    if (m.safetyBonus) safetyBonus += m.safetyBonus;
    if (m.militaryPower) militaryPower += m.militaryPower;
  }

  return {
    miningBonus,
    processingBonus,
    energyBonus,
    logisticsReduction,
    sabotageDefense,
    sabotageAttack,
    droughtShield: Math.min(0.85, droughtShield),
    researchSpeed,
    taxReduction,
    safetyBonus,
    militaryPower,
    hasCleanHeavy: player.globalTech['ind_clean_heavy']?.status === 'done',
    hasCrisisShield: player.globalTech['saf_crisis_shield']?.status === 'done',
    hasSmartGrid: player.globalTech['mod_grid']?.status === 'done',
    hasHydroShield: player.globalTech['mod_hydro_shield']?.status === 'done',
    hasBoardingDoctrine: player.globalTech['mil_boarding']?.status === 'done',
  };
}

export function calculateTransportCostForBuilding(
  distanceToRoad: number,
  volume: number,
  fuelPrice: number,
  player: Player,
  state: GameState,
  logisticsMode: Building['logisticsMode'] = 'road'
): number {
  if (volume <= 0) return 0;
  const fuelBase = RESOURCE_DEFINITIONS.fuel.basePrice;
  const fuelMultiplier = Math.max(0.55, fuelPrice / fuelBase);
  const entMods = getPlayerEntrepreneurModifiers(state, player);
  const techMods = getPlayerGlobalTechModifiers(state, player);
  const discount = Math.max(0.3, 1 - entMods.transportDiscount - techMods.logisticsReduction);
  const modeMultiplier =
    logisticsMode === 'sea'
      ? 0.78
      : logisticsMode === 'air'
        ? 1.55
        : logisticsMode === 'isolated'
          ? 2.4
          : 1.0;
  const effectiveDist = Math.max(0.6, distanceToRoad + 1);
  return volume * effectiveDist * GAME_CONFIG.baseTransportCostPerTile * fuelMultiplier * discount * modeMultiplier;
}

export function updateMarketPrices(
  state: GameState,
  supplyAccum: Partial<Record<ResourceType, number>>,
  demandAccum: Partial<Record<ResourceType, number>>
): void {
  const eventPriceTargets: Partial<Record<ResourceType | 'all', number>> = {};
  const isRecession = state.activeEvents.some((e) => e.templateId === 'global_recession');

  for (const ev of state.activeEvents) {
    for (const eff of ev.effects) {
      if (eff.kind === 'priceMultiplier' && eff.target) {
        const current = eventPriceTargets[eff.target] ?? 1;
        eventPriceTargets[eff.target] = current * eff.value;
      }
    }
  }

  for (const rp of state.resourcePrices) {
    const def = RESOURCE_DEFINITIONS[rp.type];
    if (!def || def.tradeable === false) continue;
    const supply = Math.max(10, 80 + (supplyAccum[rp.type] ?? 0));
    const demand = Math.max(10, 80 + (demandAccum[rp.type] ?? 0));
    rp.supply = Math.round(supply);
    rp.demand = Math.round(demand);

    const imbalance = (demand - supply) / Math.max(supply, demand);
    let eventMult = (eventPriceTargets[rp.type] ?? 1) * (eventPriceTargets['all'] ?? 1);
    const sectorKey = RESOURCE_SECTOR_MAP[rp.type];
    const sectorCycle = sectorKey ? state.marketCycles?.find((c) => c.sector === sectorKey) : undefined;
    const cycleMult = sectorCycle ? sectorCycle.multiplier : 1.0;

    // Złoto i diamenty działają jako bezpieczna przystań w trakcie recesji!
    if ((rp.type === 'gold' || rp.type === 'diamonds') && isRecession) {
      eventMult = Math.max(eventMult, 1.28);
    }
    if (state.settings.scenarioId === 'cold_war' && ['uranium', 'steel', 'oil', 'fuel', 'semiconductors', 'electronics'].includes(rp.type)) {
      eventMult *= 1.28;
    } else if (state.settings.scenarioId === 'missile_warfare' && ['uranium', 'steel', 'oil', 'fuel', 'electronics', 'semiconductors', 'batteries'].includes(rp.type)) {
      eventMult *= 1.35;
    } else if (state.settings.scenarioId === 'gold_rush' && ['gold', 'diamonds', 'jewelry', 'lithium'].includes(rp.type)) {
      eventMult *= 1.22;
    }

    // Mutator: Globalne Przełomy Rynkowe (trwałe na resztę partii)
    const btId = state.activeBreakthrough?.forecastTicksRemaining === 0 ? state.activeBreakthrough.id : null;
    if (btId === 'ai_boom' && ['semiconductors', 'electronics', 'batteries', 'lithium', 'rareMetals'].includes(rp.type)) {
      eventMult *= 1.35;
    } else if (btId === 'energy_crisis' && ['coal', 'oil', 'fuel', 'uranium', 'electricity'].includes(rp.type)) {
      eventMult *= 1.45;
    } else if (btId === 'tourism_golden_era' && ['gold', 'jewelry'].includes(rp.type)) {
      eventMult *= 1.25;
    }

    const targetPrice = def.basePrice * (1 + imbalance * def.elasticity) * eventMult * cycleMult;
    const presetVol = (DIFFICULTY_PRESETS[state.settings.difficultyPreset ?? 'standard'] ?? DIFFICULTY_PRESETS.standard).marketVolatilityMult;
    const mutVol = state.settings.mutators?.volatileMarket ? 2.0 : 1.0;
    const goldRushVol = state.settings.scenarioId === 'gold_rush' ? 1.35 : 1.0;
    const volScale = (sectorCycle?.phase === 'krach' ? 1.45 : sectorCycle?.phase === 'banka' ? 1.25 : 1.0) * presetVol * mutVol * goldRushVol;
    const noise = (Math.random() - 0.5) * 2 * def.volatility * 0.45 * volScale;
    const pullRate = sectorCycle?.phase === 'krach' ? 0.24 : 0.15;
    const meanPull = (targetPrice - rp.price) * pullRate;
    const nextPrice = Math.round(
      Math.max(def.minPrice, Math.min(def.maxPrice, rp.price + meanPull + rp.price * noise))
    );

    rp.previousPrice = rp.price;
    rp.price = nextPrice;
    rp.changePercent = Number((((nextPrice - rp.previousPrice) / Math.max(1, rp.previousPrice)) * 100).toFixed(2));
    rp.history = [...rp.history.slice(-24), nextPrice];

    const open = rp.previousPrice;
    const close = nextPrice;
    const wick = Math.max(2, Math.round(Math.abs(close - open) * 0.45 + nextPrice * def.volatility * 0.25));
    const candle = {
      tick: state.time.tick,
      open,
      high: Math.max(open, close) + wick,
      low: Math.max(def.minPrice, Math.min(open, close) - wick),
      close,
    };
    rp.candles = [...rp.candles.slice(-19), candle];
  }
}

export function calculatePlayerNetWorth(player: Player, state: GameState): number {
  let plotValue = 0;
  let buildingValue = 0;
  let stockpileValue = 0;

  for (const plot of state.plots) {
    if (plot.ownerId !== player.id) continue;
    plotValue += plot.price;
    if (plot.building) {
      buildingValue += Math.round(plot.building.condition * 0.01 * getBuildingBookValue(plot.building));
      for (const [res, amt] of Object.entries(plot.building.storage)) {
        if (!amt) continue;
        stockpileValue += amt * getResourcePrice(state, res as ResourceType);
      }
    }
  }

  for (const [res, amt] of Object.entries(player.warehouseStockpile)) {
    if (!amt) continue;
    stockpileValue += amt * getResourcePrice(state, res as ResourceType);
  }

  let stockPortfolioValue = 0;
  for (const st of state.stocks ?? []) {
    if (st.companyId === player.id) continue;
    const pct = st.holdings[player.id] ?? 0;
    if (pct > 0) {
      stockPortfolioValue += pct * st.sharePrice * 425;
    }
  }

  // Odejmij zewnętrzny akcjonariat emitenta (ponad gotówkę w rezerwie wykupu), aby nie dublować wyceny kapitału
  const ownStock = (state.stocks ?? []).find((s) => s.companyId === player.id);
  let externalDilutionValue = 0;
  if (ownStock) {
    const externalPct = Object.entries(ownStock.holdings)
      .filter(([holderId]) => holderId !== player.id)
      .reduce((sum, [, pct]) => sum + Math.max(0, pct ?? 0), 0);
    externalDilutionValue = Math.max(
      0,
      externalPct * ownStock.sharePrice * 425 - (ownStock.buybackReserve ?? 0)
    );
  }

  const treasuryBondValue = (player.treasuryBonds ?? []).reduce(
    (sum, tb) => sum + Math.max(0, tb.principal),
    0
  );
  const loanDebt = player.loans.reduce((sum, l) => sum + l.remainingAmount, 0);
  const bondDebt = (player.bonds ?? []).reduce((sum, b) => sum + b.remainingAmount, 0);
  const raw =
    player.cash +
    plotValue +
    buildingValue +
    stockpileValue +
    stockPortfolioValue +
    treasuryBondValue -
    externalDilutionValue -
    loanDebt -
    bondDebt;
  return Number.isFinite(raw) ? Math.round(raw) : Math.round(player.cash);
}

export function getBuildingBookValue(building: Building): number {
  const def = BUILDING_DEFINITIONS[building.type];
  const baseCost = def?.baseCost ?? 120_000;
  let levelInvestment = 0;
  for (let lvl = 1; lvl < Math.max(1, building.level); lvl++) {
    levelInvestment += Math.round(baseCost * (0.45 + (lvl - 1) * 0.25));
  }
  const doneIds = new Set<string>(building.unlockedTechIds ?? []);
  if (Array.isArray(building.techTree)) {
    for (const t of building.techTree) {
      if (t.status === 'done') doneIds.add(t.id);
    }
  }
  const upgradeValue = (def?.internalTechTree ?? [])
    .filter((t) => doneIds.has(t.id))
    .reduce((sum, t) => sum + t.cost * 0.75, 0);
  return Math.round((baseCost + levelInvestment) * 0.75 + upgradeValue);
}

export function getUnifiedDebtStatus(player: Player): {
  loanDebt: number;
  bondDebt: number;
  totalDebt: number;
  maxTotalDebt: number;
} {
  const loanDebt = player.loans.reduce((s, l) => s + Math.max(0, l.remainingAmount), 0);
  const bondDebt = (player.bonds ?? []).reduce((s, b) => s + Math.max(0, b.remainingAmount), 0);
  const totalDebt = loanDebt + bondDebt;
  const maxTotalDebt = Math.max(1_500_000, Math.round(Math.max(0, player.netWorth) * 1.15));
  return { loanDebt, bondDebt, totalDebt, maxTotalDebt };
}

const TRACKED_MONOPOLY_RESOURCES: ResourceType[] = [
  'electricity',
  'steel',
  'copper',
  'gold',
  'jewelry',
  'fuel',
  'semiconductors',
  'coal',
  'oil',
  'uranium',
  'weapons',
];

function getEffectiveProductionUnitValue(state: GameState, res: ResourceType): number {
  const marketPrice = getResourcePrice(state, res) || RESOURCE_DEFINITIONS[res]?.basePrice || 0;
  if (res === 'electricity') return marketPrice * 0.12;
  if (res === 'water') return marketPrice * 0.2;
  return marketPrice;
}

function collectTrackedProduction(state: GameState): {
  prodByPlayer: Record<string, Partial<Record<ResourceType, number>>>;
  totalByRes: Partial<Record<ResourceType, number>>;
  activeRevenueByPlayer: Record<string, number>;
} {
  const prodByPlayer: Record<string, Partial<Record<ResourceType, number>>> = {};
  const totalByRes: Partial<Record<ResourceType, number>> = {};
  const activeRevenueByPlayer: Record<string, number> = {};

  for (const plot of state.plots) {
    const b = plot.building;
    if (!b || !b.isActive || b.destroyedRuins) continue;
    activeRevenueByPlayer[b.ownerId] = (activeRevenueByPlayer[b.ownerId] ?? 0) + Math.max(0, b.revenue ?? 0);
    if (!prodByPlayer[b.ownerId]) prodByPlayer[b.ownerId] = {};
    for (const [resKey, amt] of Object.entries(b.productionPerTick)) {
      const res = resKey as ResourceType;
      const val = Math.max(0, amt ?? 0);
      if (val <= 0) continue;
      prodByPlayer[b.ownerId][res] = (prodByPlayer[b.ownerId][res] ?? 0) + val;
      totalByRes[res] = (totalByRes[res] ?? 0) + val;
    }
  }

  return { prodByPlayer, totalByRes, activeRevenueByPlayer };
}

export function calculateMonopolyShares(state: GameState, currentPlayerId: string): MonopolyShare[] {
  const { prodByPlayer, totalByRes } = collectTrackedProduction(state);

  return TRACKED_MONOPOLY_RESOURCES.map((res) => {
    const def = RESOURCE_DEFINITIONS[res];
    const total = totalByRes[res] ?? 0;

    const rawEntries = state.players
      .map((p) => {
        const amt = prodByPlayer[p.id]?.[res] ?? 0;
        const exact = total > 0 ? (amt / total) * 100 : 0;
        const floored = Math.floor(exact);
        return {
          player: p,
          amt,
          exact,
          floored,
          frac: exact - floored,
          share: floored,
        };
      })
      .filter((e) => e.amt > 0);

    // Największa reszta gwarantuje, że suma udziałów w każdym sektorze nie przekroczy 100%
    if (total > 0 && rawEntries.length > 0) {
      const targetSum = Math.min(100, Math.round(rawEntries.reduce((s, e) => s + e.exact, 0)));
      const currentSum = rawEntries.reduce((s, e) => s + e.share, 0);
      let remaining = Math.max(0, targetSum - currentSum);
      const byFrac = [...rawEntries].sort((a, b) => b.frac - a.frac || b.amt - a.amt);
      for (const entry of byFrac) {
        if (remaining <= 0) break;
        entry.share += 1;
        remaining -= 1;
      }
    }

    const sortedSegments = [...rawEntries].sort((a, b) => b.share - a.share || b.amt - a.amt);
    const segments: MonopolySegment[] = sortedSegments
      .filter((e) => e.share > 0)
      .map((e) => ({
        playerId: e.player.id,
        companyName: e.player.companyName,
        color: e.player.color,
        share: e.share,
      }));

    const shareByPlayerId = new Map(sortedSegments.map((e) => [e.player.id, e.share]));
    const playerShare = shareByPlayerId.get(currentPlayerId) ?? 0;
    const best = sortedSegments[0];

    return {
      resource: res,
      name: def.name,
      emoji: def.emoji,
      playerShare,
      leaderName: best ? best.player.companyName : 'Rynek Rozproszony',
      leaderId: best ? best.player.id : '',
      leaderShare: best ? best.share : 0,
      segments,
    };
  });
}

function computeGroupDominanceScore(state: GameState, activeSet: Set<string>): number {
  if (activeSet.size === 0 || state.players.length <= 1) return 0;

  const { prodByPlayer, totalByRes, activeRevenueByPlayer } = collectTrackedProduction(state);

  let weightedActiveSectors = 0;
  let activeTrackedSectorsCount = 0;
  let weightedShareSum = 0;
  let nonEnergyActiveCount = 0;
  let hasElectricity = false;

  for (const res of TRACKED_MONOPOLY_RESOURCES) {
    const total = totalByRes[res] ?? 0;
    let groupAmt = 0;
    for (const pid of activeSet) {
      groupAmt += prodByPlayer[pid]?.[res] ?? 0;
    }

    if (groupAmt > 0) {
      if (res === 'electricity') hasElectricity = true;
      else nonEnergyActiveCount++;
    }

    if (total <= 0) continue;
    activeTrackedSectorsCount++;
    const weight = res === 'electricity' ? 0.45 : 1.0;
    weightedActiveSectors += weight;
    const sectorShare = Math.min(100, (groupAmt / total) * 100);
    weightedShareSum += sectorShare * weight;
  }

  // Udział w sektorach w skali całej gospodarki (min. 6 sektorów bazowych zapobiega dominacji 1 sektora we wczesnej grze)
  const sectorDenominator = Math.max(6, weightedActiveSectors);
  const sectorSharePct = Math.min(100, weightedShareSum / sectorDenominator);

  // Globalny udział w wartości produkcji wszystkich zasobów wszystkich graczy na mapie
  let groupProdValue = 0;
  let totalGlobalProdValue = 0;
  for (const [resKey, totalAmt] of Object.entries(totalByRes)) {
    const res = resKey as ResourceType;
    const amt = totalAmt ?? 0;
    if (amt <= 0) continue;
    const unitVal = getEffectiveProductionUnitValue(state, res);
    totalGlobalProdValue += amt * unitVal;
    for (const pid of activeSet) {
      groupProdValue += (prodByPlayer[pid]?.[res] ?? 0) * unitVal;
    }
  }
  const rawProdValueShare =
    totalGlobalProdValue > 0 ? Math.min(100, (groupProdValue / totalGlobalProdValue) * 100) : 0;
  const marketMaturityScale = Math.min(1, Math.max(0.3, activeTrackedSectorsCount / 4));
  const prodValueShare = rawProdValueShare * marketMaturityScale;

  // Globalny udział w majątku netto oraz przychodach operacyjnych wszystkich graczy
  const totalNetWorth = state.players.reduce((sum, p) => sum + Math.max(0, p.netWorth), 0);
  let groupNetWorth = 0;
  let totalRevenue = 0;
  let groupRevenue = 0;
  let combinedInf = 0;
  let secretBonusSum = 0;

  for (const p of state.players) {
    const pTickRev = Object.values(p.lastTickRevenueByCategory ?? {}).reduce((s, v) => s + Math.max(0, v), 0);
    const pRev = Math.max(pTickRev, activeRevenueByPlayer[p.id] ?? 0);
    totalRevenue += pRev;
    if (!activeSet.has(p.id)) continue;
    groupNetWorth += Math.max(0, p.netWorth);
    groupRevenue += pRev;
    combinedInf += p.influence.financial + p.influence.military + p.influence.social;
    secretBonusSum += p.secretGoalDominanceBonus ?? 0;
  }

  const wealthShare = totalNetWorth > 0 ? (groupNetWorth / totalNetWorth) * 100 : 0;
  const revShare = totalRevenue > 0 ? (groupRevenue / totalRevenue) * 100 : wealthShare;
  const financialShare = wealthShare * 0.6 + revShare * 0.4;

  // Premie za szeroką obecność w branżach, wpływy i cel ukryty
  const breadthBonus = Math.min(10, nonEnergyActiveCount * 1.45 + (hasElectricity ? 0.5 : 0));
  const infScale = 0.7 + activeSet.size * 0.3;
  const influenceBonus = Math.min(5, combinedInf / (100 * infScale));
  const secretBonus = Math.min(6, secretBonusSum * (activeSet.size > 1 ? 0.45 : 0.6));

  let score = Math.round(
    sectorSharePct * 0.3 +
      prodValueShare * 0.28 +
      financialShare * 0.3 +
      breadthBonus +
      influenceBonus +
      secretBonus
  );

  // Twardy hamulec realizmu: produkcja wyłącznie prądu lub 1 niszy bez przemysłu nie daje monopolu globalnego
  if (nonEnergyActiveCount === 0) {
    score = Math.min(score, 48);
  } else if (nonEnergyActiveCount === 1 && !hasElectricity) {
    score = Math.min(score, 58);
  }

  return Math.max(0, Math.min(100, score));
}

export function getTrackedMonopolyResources(): readonly ResourceType[] {
  return TRACKED_MONOPOLY_RESOURCES;
}

export interface PlayerMonopolyAnalysis {
  playerProdByRes: Partial<Record<ResourceType, number>>;
  totalProdByRes: Partial<Record<ResourceType, number>>;
  playerShareByRes: Partial<Record<ResourceType, number>>;
  leaderByRes: Partial<Record<ResourceType, { playerId: string; share: number }>>;
  nonEnergyActiveCount: number;
  hasElectricity: boolean;
  cyclePhaseByRes: Partial<Record<ResourceType, MarketCyclePhase>>;
}

/**
 * Szybka zbiorcza analiza udziałów w Globalnym Monopol Meterze oraz faz cykli rynkowych (O(N) w jednym przebiegu).
 */
export function getPlayerMonopolyAnalysis(
  state: GameState,
  playerId: string
): PlayerMonopolyAnalysis {
  const { prodByPlayer, totalByRes } = collectTrackedProduction(state);
  const playerProdByRes = prodByPlayer[playerId] ?? {};
  const playerShareByRes: Partial<Record<ResourceType, number>> = {};
  const leaderByRes: Partial<Record<ResourceType, { playerId: string; share: number }>> = {};
  let nonEnergyActiveCount = 0;
  let hasElectricity = false;

  for (const res of TRACKED_MONOPOLY_RESOURCES) {
    const total = totalByRes[res] ?? 0;
    const myAmt = playerProdByRes[res] ?? 0;
    if (myAmt > 0) {
      if (res === 'electricity') hasElectricity = true;
      else nonEnergyActiveCount++;
    }
    if (total <= 0) {
      playerShareByRes[res] = 0;
      continue;
    }
    playerShareByRes[res] = Math.round((myAmt / total) * 100);
    let topId = '';
    let topShare = 0;
    for (const p of state.players) {
      if (p.isEliminated) continue;
      const amt = prodByPlayer[p.id]?.[res] ?? 0;
      if (amt <= 0) continue;
      const pct = Math.round((amt / total) * 100);
      if (pct > topShare) {
        topShare = pct;
        topId = p.id;
      }
    }
    if (topId) {
      leaderByRes[res] = { playerId: topId, share: topShare };
    }
  }

  const cyclePhaseByRes: Partial<Record<ResourceType, MarketCyclePhase>> = {};
  for (const [resKey, sector] of Object.entries(RESOURCE_SECTOR_MAP)) {
    const c = state.marketCycles?.find((mc) => mc.sector === sector);
    if (c) {
      cyclePhaseByRes[resKey as ResourceType] = c.phase;
    }
  }

  return {
    playerProdByRes,
    totalProdByRes: totalByRes,
    playerShareByRes,
    leaderByRes,
    nonEnergyActiveCount,
    hasElectricity,
    cyclePhaseByRes,
  };
}

export interface EstimatedBuildingEconomics {
  buildCost: number;
  grossRevenue: number;
  inputCost: number;
  operatingCost: number;
  netProfit: number;
  paybackRoi: number;
  unmetInputsCount: number;
  hasLocalInputCoverage: boolean;
}

/**
 * Rzeczywista estymacja opłacalności budynku na tick (uwzględnia skalowanie zysków mediów,
 * koszty HR/ZUS, surowców wsadowych, synergii, podatków i kar emisyjnych).
 */
export function estimateBuildingTickEconomics(
  state: GameState,
  player: Player,
  buildingType: BuildingType,
  opts: {
    producedByRes?: Map<ResourceType, number>;
    hasMarketListingByRes?: Set<ResourceType>;
    isClosedMp?: boolean;
    synergyPercent?: number;
    passengerDemandPercent?: number;
    plot?: Plot;
    hasHQ?: boolean;
  } = {}
): EstimatedBuildingEconomics {
  const def = BUILDING_DEFINITIONS[buildingType];
  const entMods = getPlayerEntrepreneurModifiers(state, player);
  const archMods = getArchetypeDefinition(player.archetype).modifiers;
  const preset = DIFFICULTY_PRESETS[state.settings.difficultyPreset ?? 'standard'] ?? DIFFICULTY_PRESETS.standard;
  const isClosedMp = opts.isClosedMp ?? isClosedEconomyMode(state.settings.mode);

  let buildMult = 1.0;
  if (def.category === 'mining' || def.category === 'processing') buildMult *= archMods.heavyBuildCostMult;
  if (
    buildingType === 'coalPowerPlant' ||
    buildingType === 'coalMine' ||
    buildingType === 'wasteIncinerator' ||
    def.category === 'processing'
  ) {
    buildMult *= archMods.coalHeavyCostMult;
  }
  if (buildingType === 'rdLab' || buildingType === 'university' || buildingType === 'dataCenter') {
    buildMult *= archMods.labPatentCostMult;
  }
  if (
    buildingType === 'busDepot' ||
    buildingType === 'metroStation' ||
    buildingType === 'trainStation' ||
    buildingType === 'passengerTerminal' ||
    buildingType === 'warehouse'
  ) {
    buildMult *= archMods.passengerFleetCostMult;
  }
  if (state.government?.currentGov === 'free_market') {
    buildMult *= 0.92;
  }
  const buildCost = Math.round(
    def.baseCost * Math.max(0.55, 1 - entMods.researchDiscount * 0.35) * buildMult
  );

  const isCommercialConsumer =
    def.category === 'real_estate' ||
    def.category === 'attractions' ||
    buildingType === 'jewelryWorkshop' ||
    buildingType === 'jewelryLuxury';
  const synPct = (opts.synergyPercent ?? 0) / 100;
  const demPct = isCommercialConsumer ? ((opts.passengerDemandPercent ?? 100) - 100) / 100 : 0;
  const rawComb = isCommercialConsumer ? synPct + demPct * 0.65 : synPct;
  const cappedSyn = rawComb > 0.55 ? 0.55 + (rawComb - 0.55) * 0.42 : rawComb;
  const synergyFactor = Math.max(0.55, Math.min(1.95, 1 + cappedSyn));

  const plotAttr = opts.plot?.attractiveness ?? 55;
  const realEstateFactor = isCommercialConsumer
    ? Math.max(0.55, Math.min(1.38, (plotAttr / 65) * (1 + state.voterMood / 350)))
    : 1.0;

  let prodMult = synergyFactor * realEstateFactor * (1 + entMods.profitBonus);
  if (def.category === 'mining') prodMult *= archMods.miningYieldMult;
  if (isCommercialConsumer) prodMult *= 1 + archMods.retailMarginDelta;

  const depositRichness =
    def.requiredDeposit && opts.plot
      ? opts.plot.deposits.find((d) => d.type === def.requiredDeposit)?.richness ?? 1
      : 1;

  let grossRevenue = def.baseRevenue * prodMult;
  for (const [resKey, qty] of Object.entries(def.outputs)) {
    const r = resKey as ResourceType;
    const utilScale = r === 'electricity' ? 0.32 : r === 'water' ? 0.36 : 1.0;
    const price = getResourcePrice(state, r) * (1 + entMods.sellPriceBonus);
    grossRevenue += (qty ?? 0) * prodMult * depositRichness * price * utilScale;
  }

  let inputCost = 0;
  let unmetInputsCount = 0;
  let localHits = 0;
  const inputEntries = Object.entries(def.inputs);
  for (const [resKey, rawQty] of inputEntries) {
    const r = resKey as ResourceType;
    const qty = rawQty ?? 0;
    if (qty <= 0) continue;
    if (r === 'water') {
      inputCost += qty * (getResourcePrice(state, 'water') / 5);
      continue;
    }
    const localOut = opts.producedByRes?.get(r) ?? 0;
    const stockAmt = player.warehouseStockpile[r] ?? 0;
    const hasLocal = localOut >= qty * 0.5 || stockAmt >= qty * 5;
    if (hasLocal) {
      localHits++;
      inputCost += qty * getResourcePrice(state, r) * 0.52;
    } else {
      unmetInputsCount++;
      const marketAvailable = !isClosedMp || Boolean(opts.hasMarketListingByRes?.has(r));
      const mult = marketAvailable ? 1.05 : 2.2;
      inputCost += qty * getResourcePrice(state, r) * (1 - entMods.buyPriceDiscount) * mult;
    }
  }

  const shortagePremium = 1 + ((state.laborShortageIndex ?? 10) / 100) * 0.65;
  const wagePerWorker = GAME_CONFIG.baseWagePerWorkerPerTick * shortagePremium * 1.02;
  const hrPayroll = def.maxWorkers * wagePerWorker * (1 + 0.2048 * state.zusMultiplier);
  const energyCost = Math.max(0, def.electricityUsage) * (getResourcePrice(state, 'electricity') / 10);
  const waterCost = Math.max(0, def.waterUsage) * (getResourcePrice(state, 'water') / 5);
  const maint =
    def.baseMaintenance *
    (opts.hasHQ ? 0.9 : 1.0) *
    preset.maintenanceMult *
    (def.category === 'mining' || def.category === 'processing' ? archMods.industrialUpkeepMult : 1.0);
  const ecoFine =
    def.pollutionLevel > 3
      ? def.pollutionLevel * 115 * archMods.pollutionFineMult
      : 0;

  const operatingCost = hrPayroll + energyCost + waterCost + maint + ecoFine;
  const preTaxNet = grossRevenue - inputCost - operatingCost;
  const estTax =
    Math.max(0, preTaxNet) * state.taxRate +
    (def.category === 'processing' ? grossRevenue * GAME_CONFIG.vatExciseRate * 0.25 : 0);
  const netProfit = Math.round(preTaxNet - estTax);
  const paybackRoi = (netProfit / Math.max(85_000, buildCost)) * 1000;

  return {
    buildCost,
    grossRevenue: Math.round(grossRevenue),
    inputCost: Math.round(inputCost),
    operatingCost: Math.round(operatingCost),
    netProfit,
    paybackRoi,
    unmetInputsCount,
    hasLocalInputCoverage: inputEntries.length === 0 || localHits === inputEntries.length,
  };
}

export function getOverallDominanceScore(state: GameState, playerId: string): number {
  const player = state.players.find((p) => p.id === playerId && !p.isEliminated);
  if (!player) return 0;
  return computeGroupDominanceScore(state, new Set([playerId]));
}

export function getCoalitionDominanceScore(state: GameState, memberIds: string[]): number {
  const activeSet = new Set(
    memberIds.filter((id) => state.players.some((p) => p.id === id && !p.isEliminated))
  );
  return computeGroupDominanceScore(state, activeSet);
}

export function getCapitalRaceTarget(state: Pick<GameState, 'settings'>): number {
  const target = state.settings?.netWorthTarget;
  return typeof target === 'number' && Number.isFinite(target) && target > 0
    ? target
    : 1_000_000_000;
}

export function canWinByMarketDomination(
  state: Pick<GameState, 'players' | 'settings'>
): boolean {
  if (state.settings?.victoryMode === 'billionaire') return false;
  return state.players.length > 1;
}

export function getCapitalRaceProgress(
  netWorth: number,
  targetNetWorth: number
): { current: number; target: number; pct: number; reached: boolean } {
  const safeTarget = Math.max(1, Number.isFinite(targetNetWorth) ? targetNetWorth : 1_000_000_000);
  const safeNetWorth = Number.isFinite(netWorth) ? netWorth : 0;
  const current = Math.max(0, safeNetWorth);
  const reached = current >= safeTarget;
  const pct = reached ? 100 : Math.max(0, Math.min(99, Math.floor((current / safeTarget) * 100)));
  return { current, target: safeTarget, pct, reached };
}

export function takeBankLoan(
  state: GameState,
  player: Player,
  amount: number,
  months: number
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (state.settings.mutators?.noLoans) {
    return {
      ok: false,
      error: en
        ? 'No Loans Mutator: bank loans are completely disabled in this match.'
        : 'Mutator "Bez Kredytów": pożyczki bankowe są całkowicie zablokowane w tej rozgrywce.',
    };
  }
  const isMp = state.settings.mode === 'mp_fast' || state.settings.mode === 'mp_long';
  if (isMp && player.loans.length >= GAME_CONFIG.maxMpLoans) {
    return {
      ok: false,
      error: en
        ? 'Reached limit of 3 active loans in Multiplayer. Repay an existing obligation first.'
        : 'Osiągnięto limit 3 aktywnych kredytów w trybie Multiplayer. Spłać istniejące zobowiązanie.',
    };
  }
  if (!Number.isFinite(amount) || !Number.isFinite(months) || amount <= 0 || amount > 5_000_000 || months <= 0) {
    return {
      ok: false,
      error: en
        ? `Loan amount must be between ${formatMoney(1)} and ${formatCompactMoney(5_000_000)}.`
        : 'Kwota kredytu musi wynosić od 1 zł do 5 000 000 zł.',
    };
  }
  const debtStatus = getUnifiedDebtStatus(player);
  if (debtStatus.totalDebt + amount > debtStatus.maxTotalDebt) {
    return {
      ok: false,
      error: en
        ? `Exceeded conglomerate combined credit & bond debt cap (${formatCompactMoney(debtStatus.totalDebt + amount)} / ${formatCompactMoney(debtStatus.maxTotalDebt)}).`
        : `Przekroczono łączny limit zadłużenia (kredyty + obligacje: ${formatCompactMoney(debtStatus.totalDebt + amount)} / ${formatCompactMoney(debtStatus.maxTotalDebt)}).`,
    };
  }

  const mods = getPlayerEntrepreneurModifiers(state, player);
  const archInterestMult = getArchetypeDefinition(player.archetype).modifiers.loanInterestMult;
  const preset = DIFFICULTY_PRESETS[state.settings.difficultyPreset ?? 'standard'] ?? DIFFICULTY_PRESETS.standard;
  const govInterestDelta = state.government ? GOVERNMENT_CONFIGS[state.government.currentGov].interestDelta : 0;
  const hasBank = state.plots.some(
    (p) => p.ownerId === player.id && p.building?.type === 'investmentBank'
  );
  const rawRate =
    (state.baseInterestRate + preset.interestDelta + govInterestDelta - mods.loanInterestReduction - (hasBank ? 0.012 : 0)) *
    archInterestMult;
  const rate = Math.max(0.02, rawRate);
  const ticks = months * GAME_CONFIG.ticksPerGameMonth;
  const totalWithInterest = Math.round(amount * (1 + rate * (months / 12)));
  const paymentPerTick = Math.ceil(totalWithInterest / ticks);

  player.cash += amount;
  player.loans.push({
    id: `loan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    bankName: hasBank
      ? en
        ? 'Own Investment Bank'
        : 'Własny Bank Inwestycyjny'
      : en
        ? 'Banking Consortium'
        : 'Konsorcjum Bankowe',
    principal: amount,
    interestRate: Number((rate * 100).toFixed(2)),
    remainingAmount: totalWithInterest,
    paymentPerTick,
    remainingTicks: ticks,
  });

  return { ok: true };
}

export function repayBankLoan(player: Player, loanId: string): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  const idx = player.loans.findIndex((l) => l.id === loanId);
  if (idx === -1) return { ok: false, error: en ? 'Loan not found.' : 'Nie znaleziono kredytu.' };
  const loan = player.loans[idx];
  if (player.cash < loan.remainingAmount) {
    return {
      ok: false,
      error: en
        ? 'Insufficient funds for full principal loan payoff.'
        : 'Brak środków na pełną spłatę kapitału kredytu.',
    };
  }
  player.cash -= loan.remainingAmount;
  player.loans.splice(idx, 1);
  return { ok: true };
}

export function processLoansTick(player: Player): number {
  let totalPaid = 0;
  for (let i = player.loans.length - 1; i >= 0; i--) {
    const loan = player.loans[i];
    const pay = Math.min(loan.remainingAmount, loan.paymentPerTick);
    player.cash -= pay;
    loan.remainingAmount -= pay;
    loan.remainingTicks -= 1;
    totalPaid += pay;
    if (loan.remainingAmount <= 0 || loan.remainingTicks <= 0) {
      player.loans.splice(i, 1);
    }
  }
  return totalPaid;
}

export function processInsolvencyAndBailiffTick(state: GameState): void {
  const preset = DIFFICULTY_PRESETS[state.settings.difficultyPreset ?? 'standard'] ?? DIFFICULTY_PRESETS.standard;
  for (const player of state.players) {
    if (player.isEliminated) continue;

    const deeplyInsolvent = player.cash < -60_000 || (player.cash < 0 && player.loans.length > 0 && player.netWorth < 0);

    if (!deeplyInsolvent) {
      if ((player.insolvencyGraceTicks ?? 0) > 0 && player.cash >= 0) {
        player.insolvencyGraceTicks = 0;
        player.insolvencyReason = undefined;
      }
      continue;
    }

    if ((player.insolvencyGraceTicks ?? 0) <= 0) {
      player.insolvencyGraceTicks = preset.bailiffGraceTicks;
      player.insolvencyReason = 'Ujemne saldo gotówkowe i zaległe zobowiązania wobec wierzycieli';
      const br = `Spółka odnotowała krytyczny deficyt gotówki (${Math.round(player.cash).toLocaleString('pl-PL')} zł). Za ${preset.bailiffGraceTicks} cykli komornik rozpocznie przymusową licytację działek i majątku!`;
      state.news.unshift({
        id: `bailiff_warn_${state.time.tick}_${player.id}`,
        headline: `⚠️ Ostateczne Wezwanie Komornicze dla ${player.companyName}`,
        brief: br,
        fullText: br,
        analysis: 'Niewypłacalność spółki uruchamia procedurę zajęcia i licytacji majątku.',
        hints: ['Sprzedaj zapasy, weź kredyt lub spienięż zbędną działkę przed upływem ostrzeżenia.'],
        type: 'negative',
        dateLabel: formatGameDate(state.time),
        tick: state.time.tick,
        read: false,
      });
      if (state.news.length > 40) state.news.pop();
      continue;
    }

    player.insolvencyGraceTicks = (player.insolvencyGraceTicks ?? 1) - 1;
    if (player.insolvencyGraceTicks > 0) continue;

    // Egzekucja komornicza majątku!
    const ownedPlots = state.plots.filter((p) => p.ownerId === player.id);
    if (ownedPlots.length === 0) {
      player.isEliminated = true;
      player.insolvencyReason = 'Ogłoszono upadłość likwidacyjną (brak majątku na pokrycie długów)';
      for (const c of state.contracts) {
        if ((c.buyerId === player.id || c.sellerId === player.id) && c.status !== 'completed') {
          c.status = 'cancelled';
        }
      }
      if (state.coalitions) {
        for (const col of state.coalitions) {
          col.memberIds = col.memberIds.filter((id) => id !== player.id);
        }
      }
      const br = `Sąd gospodarczy zamknął działalność firmy ${player.companyName} po bezskutecznej egzekucji długów.`;
      state.news.unshift({
        id: `bankrupt_${state.time.tick}_${player.id}`,
        headline: `💀 UPADŁOŚĆ LIKWIDACYJNA: ${player.companyName}`,
        brief: br,
        fullText: br,
        analysis: 'Podmiot został wykluczony z obrotu giełdowego i umów B2B.',
        hints: ['Utrzymuj dodatnie saldo gotówkowe i bezpieczny limit zadłużenia.'],
        type: 'negative',
        dateLabel: formatGameDate(state.time),
        tick: state.time.tick,
        read: false,
      });
      if (state.news.length > 40) state.news.pop();
      continue;
    }

    // Licytuj najcenniejszy składnik majątku (preferuj nie-HQ, na końcu HQ)
    const sortedForAuction: Plot[] = [...ownedPlots].sort((a, b) => {
      const aIsHq = a.building?.type === 'corporateHQ' ? 1 : 0;
      const bIsHq = b.building?.type === 'corporateHQ' ? 1 : 0;
      if (aIsHq !== bIsHq) return aIsHq - bIsHq;
      const valA = a.price + (a.building ? getBuildingBookValue(a.building) * 0.65 : 0);
      const valB = b.price + (b.building ? getBuildingBookValue(b.building) * 0.65 : 0);
      return valB - valA;
    });

    const targetPlot = sortedForAuction[0];
    const auctionValue = Math.max(
      45_000,
      Math.round((targetPlot.price + (targetPlot.building ? getBuildingBookValue(targetPlot.building) * 0.65 : 0)) * 0.62)
    );
    const seizedName = targetPlot.building ? `${targetPlot.building.name} + działka` : `działka (${targetPlot.gridX},${targetPlot.gridY})`;

    if (player.statsAccum) {
      player.statsAccum.bailiffSeizures = (player.statsAccum.bailiffSeizures ?? 0) + 1;
    }

    // Jeśli działka posiada wartościowy budynek i brak innej aktywnej licytacji, otwórz 30-sekundową Licytację na Żywo
    const seizedBuilding = targetPlot.building && targetPlot.building.type !== 'corporateHQ' && !targetPlot.building.destroyedRuins;
    if (seizedBuilding && !state.liveAuction) {
      targetPlot.ownerId = null;
      targetPlot.purchasable = false; // zablokowana do czasu zakończenia 30s aukcji
      targetPlot.building!.ownerId = 'auction_escrow';
      const now = Date.now();
      state.liveAuction = {
        id: `auc_${state.time.tick}_${targetPlot.id}`,
        plotId: targetPlot.id,
        gridX: targetPlot.gridX,
        gridY: targetPlot.gridY,
        title: `Licytacja Komornicza: ${targetPlot.building!.name}`,
        description: `Zajęty obiekt dłużnika ${player.companyName} na polu (${targetPlot.gridX}, ${targetPlot.gridY}) wraz z wyposażeniem.`,
        startingBid: auctionValue,
        currentBid: auctionValue,
        highestBidderId: null,
        highestBidderName: null,
        minIncrement: Math.max(15_000, Math.round(auctionValue * 0.08 / 1000) * 1000),
        secondsRemaining: 30,
        startedAtMs: now,
        expiresAtMs: now + 30_000,
        bidsCount: 0,
        sellerPlayerId: player.id,
        status: 'active',
      };
    } else {
      targetPlot.ownerId = null;
      targetPlot.building = null;
      targetPlot.hasRoad = false;
      targetPlot.roadType = 'none';
      targetPlot.tollRate = 'free';
      targetPlot.roadBlocked = false;
      targetPlot.blockedPlayers = [];
      targetPlot.isPlayerRoad = false;
      targetPlot.purchasable = targetPlot.terrain !== 'water' && (targetPlot.irradiatedTicks ?? 0) <= 0;
    }

    state.networkRevision = (state.networkRevision ?? 0) + 1;

    player.cash += auctionValue;
    player.insolvencyGraceTicks = player.cash < 0 ? Math.max(4, Math.round(preset.bailiffGraceTicks * 0.5)) : 0;
    if (player.cash >= 0) player.insolvencyReason = undefined;

    const brAuction = `Komornik zlicytował majątek na działce (${targetPlot.gridX}, ${targetPlot.gridY}) za ${auctionValue.toLocaleString('pl-PL')} zł na pokrycie długów.`;
    state.news.unshift({
      id: `bailiff_seize_${state.time.tick}_${player.id}`,
      headline: `🔨 Egzekucja Komornicza: ${player.companyName} straciła ${seizedName}`,
      brief: brAuction,
      fullText: brAuction,
      analysis: 'Kliknij powiadomienie, aby przejść bezpośrednio do zlicytowanej nieruchomości.',
      hints: ['Ogranicz koszty stałe lub wypowiedz nierentowne obiekty zanim komornik zajmie kolejne.'],
      type: 'negative',
      dateLabel: formatGameDate(state.time),
      tick: state.time.tick,
      read: false,
      focusPlotId: targetPlot.id,
    });
    if (state.news.length > 40) state.news.pop();
  }
}

export function calculateCoalitionNetWorthSum(state: GameState, coalitionId: string): number {
  const col = (state.coalitions ?? []).find((c) => c.id === coalitionId);
  if (!col) return 0;
  let sum = 0;
  for (const mId of col.memberIds) {
    const p = state.players.find((pl) => pl.id === mId && !pl.isEliminated);
    if (p) sum += Math.max(0, p.netWorth);
  }
  return sum;
}
