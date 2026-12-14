import assert from 'node:assert/strict';
import { BUILDING_DEFINITIONS } from '../src/data/buildings';
import { buildRanked1hLeagueGameSettings, getRanked1hLeagueSpec } from '../src/data/weeklyChallenge';
import {
  computePlayerUtilityAndResourceBalance,
  computeResourceSupplyDemandTable,
} from '../src/engine/BalanceSystem';
import {
  cloneBuildingOnPlot,
  getPlayerResourceStockCap,
  getPlayerTotalStockCapacity,
  getPlayerTotalStockUsed,
  getRebuildRuinsCost,
  rebuildBuildingFromRuins,
} from '../src/engine/BuildingSystem';
import {
  cancelB2BContract,
  processContractsTick,
  proposeB2BContract,
} from '../src/engine/ContractSystem';
import {
  calculatePlayerNetWorth,
  estimateBuildingTickEconomics,
  getBuildingBookValue,
  getPlayerEntrepreneurModifiers,
  getPlayerGlobalTechModifiers,
  getResourcePrice,
  takeBankLoan,
} from '../src/engine/EconomyEngine';
import { processLiveAuctionTick, placeLiveAuctionBid } from '../src/engine/EventSystem';
import {
  applyPlayerAction,
  getEligibleSpeedVoterIds,
  initializeMultiplayerGame,
  initializeSinglePlayerGame,
  migrateGameStateInPlace,
  prepareStateForSave,
  resolveSpeedVoteIfReadyOrExpired,
  stepGameSimulation,
} from '../src/engine/GameEngine';
import {
  POLICE_SAFE_ETA_TICKS,
  getSafetyCoverageForPlot,
  isPoliceProtectedBuildingType,
  processHazardsTick,
  triggerHazardForBuilding,
} from '../src/engine/HazardSystem';
import { calculateBuildingHRPayroll } from '../src/engine/HRSystem';
import {
  computeForcedBuyoutBreakdown,
  executeInfluenceAction,
} from '../src/engine/InfluenceSystem';
import {
  SOFT_CAP_PRICE,
  batchBuyPlotsForPlayer,
  buyPlotForPlayer,
  estimateBatchPlotsPurchaseCost,
  getExpansionPriceMultiplier,
  getPlotPurchasePrice,
  recalculateSpatialNetwork,
  sellPlotForPlayer,
  surveyPlotForPlayer,
} from '../src/engine/PlotSystem';
import {
  buyTreasuryBondForPlayer,
  executeGreyMarketActionForPlayer,
  issueCorporateBondForPlayer,
  processStockDividendsAndBondsTick,
  tradeCorporateStock,
} from '../src/engine/StockMarketSystem';
import { evaluateSynergyForPlotAndType } from '../src/engine/SynergySystem';
import { consumeRequiredResources } from '../src/engine/RequirementsSystem';
import {
  addPlotWarehouseStock,
  getPlayerLocatedStockForResource,
  getPlayerUnifiedResourceStock,
} from '../src/engine/TransportSystem';
import type { BuildingType, GameSettings, GameState, LobbyState, Player, Plot } from '../src/engine/types';
import { applyStateDelta, buildStateDelta } from '../src/network/multiplayerManager';
import { validateCleanText } from '../src/utils/profanityFilter';

// Polyfill minimal localStorage for Node headless verification
if (typeof globalThis.localStorage === 'undefined') {
  const mem = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return mem.size;
    },
    clear: () => mem.clear(),
    getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => {
      mem.delete(k);
    },
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
}

const SUPPORT_TYPES = new Set<BuildingType>([
  'waterPlant',
  'waterTreatmentPlant',
  'desalinationPlant',
  'coalPowerPlant',
  'hydroPowerPlant',
  'renewableFarm',
  'nuclearPowerPlant',
  'windFarm',
  'solarFarm',
  'gasPowerPlant',
  'geothermalPlant',
  'fusionReactor',
  'warehouse',
  'coldStorage',
  'highSchool',
  'university',
  'rdLab',
  'dataCenter',
  'hospital',
  'fireStation',
  'hazmatBase',
  'policeStation',
  'lobbyOffice',
  'churchFoundation',
  'intelligenceCenter',
  'militaryBase',
  'mediaAgency',
  'prAgency',
  'corporateHQ',
  'sewagePlant',
  'wasteIncinerator',
  'recyclingPlant',
  'wasteLandfill',
  'bioSewagePlant',
  'closedLoopSewagePlant',
  'plasmaGasificationPlant',
  'cityPark',
  'monumentFounder',
  'monumentObelisk',
  'monumentHelipad',
  'monumentFountain',
  'season1DominionSpire',
  'missileSilo',
  'antiMissileShield',
  'weaponsComplex',
  'giantFoundry',
  'giantUtilityCore',
  'giantConglomerateVault',
  'giantResearchSpire',
]);

function prepareRoadCorridor(state: GameState, owner: Player, count: number): Plot[] {
  const size = state.settings.mapSize;
  const gxRoad = Math.max(1, Math.min(size - 2, Math.floor(size / 2) - 1));
  const gxLot = gxRoad + 1;
  const lots: Plot[] = [];
  for (let i = 0; i < count; i++) {
    const gy = 2 + i;
    const roadTile = state.plots.find((pl) => pl.gridX === gxRoad && pl.gridY === gy)!;
    roadTile.terrain = i === 0 ? 'urban' : 'grass';
    roadTile.building = null;
    roadTile.hasRoad = true;
    roadTile.roadType = 'local';
    roadTile.roadBlocked = false;
    roadTile.tollRate = 'free';
    roadTile.ownerId = null;

    const lot = state.plots.find((pl) => pl.gridX === gxLot && pl.gridY === gy)!;
    lot.terrain = 'grass';
    lot.building = null;
    lot.hasRoad = false;
    lot.ownerId = owner.id;
    lots.push(lot);
  }
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);
  return lots;
}

const BASE_SETTINGS: GameSettings = {
  mode: 'endless',
  playerCount: 3,
  aiDifficulty: 2,
  mapSize: 24,
  challengeDurationSeconds: 0,
  economyMultiplier: 1,
  disastersEnabled: false,
  victoryMode: 'solo',
  dominationThreshold: 75,
  netWorthTarget: 1_000_000_000,
  difficultyPreset: 'standard',
  scenarioId: 'sandbox',
};

console.log('1) Auditing ALL Building ROIs...');
const baseState = initializeSinglePlayerGame(BASE_SETTINGS, 'Tester', 'Audit Corp', '#10b981');
const basePlayer = baseState.players[0];
let profitCount = 0;
let fastCount = 0;
let slowCount = 0;
const roiReport: Array<{ type: string; level: number; cost: number; net: number; roi: number }> = [];

for (const def of Object.values(BUILDING_DEFINITIONS)) {
  if (def.hiddenFromBuildMenu) continue;
  const rawSamplePlot =
    baseState.plots.find((pl) => def.requiredTerrain.includes(pl.terrain) && pl.terrain === 'urban') ??
    baseState.plots.find((pl) => def.requiredTerrain.includes(pl.terrain) && pl.terrain === 'coastal') ??
    baseState.plots.find((pl) => def.requiredTerrain.includes(pl.terrain));
  const samplePlot = rawSamplePlot
    ? {
        ...rawSamplePlot,
        attractiveness: rawSamplePlot.terrain === 'urban' ? 75 : rawSamplePlot.terrain === 'coastal' ? 62 : 55,
        deposits: rawSamplePlot.deposits.map((d) => ({ ...d, richness: 1 })),
      }
    : undefined;
  const eco = estimateBuildingTickEconomics(baseState, basePlayer, def.type, {
    plot: samplePlot,
  });
  const totalCost = eco.buildCost;
  const net = eco.netProfit;
  const roi = net > 0 ? Number((totalCost / net).toFixed(1)) : 9999;

  if (!SUPPORT_TYPES.has(def.type)) {
    profitCount++;
    roiReport.push({ type: def.type, level: def.requiredCorpLevel, cost: totalCost, net: Math.round(net), roi });
    if (roi < 10) fastCount++;
    if (roi > 90) slowCount++;
    assert.ok(net > 0, `Profit building ${def.type} must have positive net profit, got ${net}`);
    assert.ok(roi >= 15 && roi <= 60, `Profit building ${def.type} (L${def.requiredCorpLevel}) ROI ${roi}t out of 15-60t band`);
    if (def.requiredCorpLevel === 1) assert.ok(roi <= 29, `L1 ${def.type} ROI ${roi}t > 29t`);
    if (def.requiredCorpLevel === 2) assert.ok(roi >= 22 && roi <= 37, `L2 ${def.type} ROI ${roi}t out of 22-37t`);
    if (def.requiredCorpLevel === 3) assert.ok(roi >= 25 && roi <= 44, `L3 ${def.type} ROI ${roi}t out of 25-44t`);
    if (def.requiredCorpLevel === 4) assert.ok(roi >= 29 && roi <= 50, `L4 ${def.type} ROI ${roi}t out of 29-50t`);
    if (def.requiredCorpLevel === 5) assert.ok(roi >= 35 && roi <= 58, `L5 ${def.type} ROI ${roi}t out of 35-58t`);
  }
}
assert.equal(fastCount, 0, 'Zero profit buildings may pay back in <10 ticks');
assert.equal(slowCount, 0, 'Zero profit buildings may pay back in >90 ticks');
console.log(`   PASS: ${profitCount} profit buildings audited (<10t: 0, >90t: 0).`);

console.log('2) Auditing Pre-v1.4 1.075^n Plot Curve + 1B PLN Damping & Progressive Bulk Buy...');
assert.equal(getExpansionPriceMultiplier(0), 1);
assert.ok(Math.abs(getExpansionPriceMultiplier(29) - Math.pow(1.075, 29)) < 1e-6);

// Verify geological survey does not inflate plot purchase price
const sampleDesert = baseState.plots.find((p) => p.terrain === 'desert' && p.ownerId === null && !p.building)!;
const sampleUrbanCenter =
  [...baseState.plots]
    .filter((p) => p.terrain === 'urban' && p.ownerId === null && !p.building)
    .sort((a, b) => b.price - a.price)[0] ?? baseState.plots.find((p) => p.terrain === 'urban')!;
const priceBeforeSurvey = getPlotPurchasePrice(sampleDesert, 29);
basePlayer.cash = 10_000_000;
const surveyRes = surveyPlotForPlayer(baseState, basePlayer, sampleDesert);
assert.equal(surveyRes.ok, true);
assert.equal(getPlotPurchasePrice(sampleDesert, 29), priceBeforeSurvey, 'Geological survey must NOT increase plot price');

// Audit milestones #1, #30, #60, #100, #140, #180, #220 (showing exact 1B damping onset)
const checkpoints: Array<[number, string]> = [
  [0, '#1'],
  [29, '#30'],
  [59, '#60'],
  [99, '#100'],
  [139, '#140'],
  [179, '#180'],
  [219, '#220'],
];
console.log(
  `   Base tiles -> Desert=${sampleDesert.price.toLocaleString('pl-PL')} zl | City Center=${sampleUrbanCenter.price.toLocaleString('pl-PL')} zl (Soft cap=${SOFT_CAP_PRICE.toLocaleString('pl-PL')} zl)`
);
for (const [ownedN, label] of checkpoints) {
  const rawMult = getExpansionPriceMultiplier(ownedN);
  const dRaw = Math.round(sampleDesert.price * rawMult);
  const uRaw = Math.round(sampleUrbanCenter.price * rawMult);
  const dPrice = getPlotPurchasePrice(sampleDesert, ownedN);
  const uPrice = getPlotPurchasePrice(sampleUrbanCenter, ownedN);
  const dEffMult = getExpansionPriceMultiplier(ownedN, sampleDesert.price);
  const uEffMult = getExpansionPriceMultiplier(ownedN, sampleUrbanCenter.price);

  if (dRaw <= SOFT_CAP_PRICE) {
    assert.equal(dPrice, dRaw, `${label} desert below 1B must preserve exact 1.075^n price`);
  } else {
    assert.ok(dPrice > SOFT_CAP_PRICE && dPrice < dRaw, `${label} desert above 1B must damp smoothly`);
  }
  if (uRaw <= SOFT_CAP_PRICE) {
    assert.equal(uPrice, uRaw, `${label} urban below 1B must preserve exact 1.075^n price`);
  } else {
    assert.ok(uPrice > SOFT_CAP_PRICE && uPrice < uRaw, `${label} urban above 1B must damp smoothly`);
  }
  assert.ok(Math.abs(Math.round(sampleUrbanCenter.price * uEffMult) - uPrice) <= 1, 'Effective UI multiplier must match price');
  assert.ok(uPrice < 10_000_000_000, `Plot ${label} damped price must never explode into tens/hundreds of billions, got ${uPrice}`);

  const dTag = dRaw > SOFT_CAP_PRICE ? ' [damped]' : '';
  const uTag = uRaw > SOFT_CAP_PRICE ? ' [damped]' : '';
  console.log(
    `   ${label.padEnd(4)} (owned=${String(ownedN).padStart(3)}) raw=${rawMult.toFixed(2)}x | Pustkowia=${dPrice.toLocaleString('pl-PL')} zl (${dEffMult.toFixed(2)}x)${dTag} | Centrum=${uPrice.toLocaleString('pl-PL')} zl (${uEffMult.toFixed(2)}x)${uTag}`
  );
}

// Verify progressive bulk pricing (each plot pays escalating ownedCount multiplier, not flat rate)
const bulkState = initializeSinglePlayerGame(BASE_SETTINGS, 'Bulk', 'Bulk Corp', '#38bdf8');
const bp = bulkState.players[0];
bp.cash = 50_000_000;
const bulkTargets = bulkState.plots.filter((p) => p.purchasable && p.ownerId === null && p.terrain !== 'water').slice(0, 6);
assert.equal(bulkTargets.length, 6);
const estBulk = estimateBatchPlotsPurchaseCost(bulkState, bp, bulkTargets);
const flatSum = bulkTargets.reduce((sum, p) => sum + getPlotPurchasePrice(p, 0), 0);
assert.ok(estBulk.totalCost > flatSum, `Progressive bulk price (${estBulk.totalCost}) must exceed flat price (${flatSum})`);
const actualBulk = batchBuyPlotsForPlayer(bulkState, bp, bulkTargets.map((p) => p.id));
assert.equal(actualBulk.ok, true);
assert.equal(actualBulk.boughtCount, 6);
assert.equal(actualBulk.totalSpent, estBulk.totalCost, 'Actual batchBuyPlots spent must match progressive estimate identically');
const firstDampedDesert = Array.from({ length: 250 }, (_, i) => i).find(
  (i) => sampleDesert.price * getExpansionPriceMultiplier(i) > SOFT_CAP_PRICE
);
const firstDampedUrban = Array.from({ length: 250 }, (_, i) => i).find(
  (i) => sampleUrbanCenter.price * getExpansionPriceMultiplier(i) > SOFT_CAP_PRICE
);
console.log(
  `   PASS: 1.075^n preserved <=1B; damping triggers at plot #${(firstDampedUrban ?? 0) + 1} (Urban) / #${(firstDampedDesert ?? 0) + 1} (Desert); progressive bulk verified.`
);

console.log('3) Auditing Science Diminishing Returns (1 vs 3 vs 5 Schools)...');
const testSci = (schoolCount: number): number => {
  const s = initializeSinglePlayerGame(BASE_SETTINGS, 'Sci', 'Sci Corp', '#38bdf8');
  const p = s.players[0];
  p.cash = 50_000_000;
  p.corporationLevel = 5;
  for (const key of Object.keys(p.globalTech)) p.globalTech[key].status = 'done';
  const roadPlots = prepareRoadCorridor(s, p, schoolCount + 2);
  const pwrPlot = roadPlots[0];
  const watPlot = roadPlots[1];
  pwrPlot.terrain = 'mountain';
  watPlot.terrain = 'grass';
  watPlot.hasWater = true;
  const pwrRes = applyPlayerAction(s, { type: 'buildOnPlot', playerId: p.id, plotId: pwrPlot.id, buildingType: 'geothermalPlant' });
  const watRes = applyPlayerAction(s, { type: 'buildOnPlot', playerId: p.id, plotId: watPlot.id, buildingType: 'waterPlant' });
  assert.equal(pwrRes.ok, true, `Power build failed: ${pwrRes.message}`);
  assert.equal(watRes.ok, true, `Water build failed: ${watRes.message}`);
  if (pwrPlot.building) {
    pwrPlot.building.workers = pwrPlot.building.maxWorkers;
    pwrPlot.building.workerSkill = 75;
  }
  if (watPlot.building) {
    watPlot.building.workers = watPlot.building.maxWorkers;
    watPlot.building.workerSkill = 60;
  }
  let placed = 0;
  for (const pl of roadPlots.slice(2)) {
    if (placed >= schoolCount) break;
    pl.terrain = 'grass';
    const r = applyPlayerAction(s, { type: 'buildOnPlot', playerId: p.id, plotId: pl.id, buildingType: 'highSchool' });
    if (r.ok && pl.building) {
      pl.building.workers = pl.building.maxWorkers;
      pl.building.workerSkill = 70;
      placed++;
    }
  }
  assert.equal(placed, schoolCount, `Expected ${schoolCount} schools built`);
  const beforeRP = p.researchPoints;
  stepGameSimulation(s);
  return Number((p.researchPoints - beforeRP).toFixed(3));
};
const rp1 = testSci(1);
const rp3 = testSci(3);
const rp5 = testSci(5);
assert.ok(rp3 < rp1 * 2.0, `3 schools (${rp3} RP) should gain < 2x of 1 school (${rp1} RP) due to diminishing returns`);
assert.ok(rp5 < rp3 * 1.35, `5 schools (${rp5} RP) must strongly diminish beyond 3 schools (${rp3} RP)`);
console.log(`   PASS: High Schools RP/tick: 1=${rp1}, 3=${rp3}, 5=${rp5}.`);

console.log('4) Auditing Corporate & Sovereign Treasury Bonds + Compulsory Buyout...');
const finState = initializeSinglePlayerGame(BASE_SETTINGS, 'Fin', 'Fin Corp', '#f59e0b');
const fp = finState.players[0];
fp.corporationLevel = 2;
fp.netWorth = 2_000_000;
const overCapBond = issueCorporateBondForPlayer(finState, fp, 3_000_000);
assert.equal(overCapBond.ok, false, 'Corp Level 2 bond leverage cap must block 3M bond on 2M net worth');
const okBond = issueCorporateBondForPlayer(finState, fp, 500_000);
assert.equal(okBond.ok, true);
assert.ok(fp.bonds[0].couponRate >= 0.065, 'Bond coupon must be >= 6.5% (no free money)');

const corpDebtRepaid = fp.bonds[0].remainingAmount;
const cashBeforeTreasury = fp.cash;
const okTreasury = buyTreasuryBondForPlayer(finState, fp, 250_000);
assert.equal(okTreasury.ok, true);
for (let i = 0; i < 30; i++) {
  processStockDividendsAndBondsTick(finState);
}
assert.equal(fp.treasuryBonds?.length ?? 0, 0, 'Treasury bond must mature after 30 ticks');
assert.ok(
  fp.cash >= cashBeforeTreasury - corpDebtRepaid + 10_000,
  `Treasury bond must return principal + ~15k yield (cash=${fp.cash}, net vs corp=${fp.cash - (cashBeforeTreasury - corpDebtRepaid)})`
);
assert.ok(
  fp.cash < cashBeforeTreasury - 500_000,
  'Treasury coupon (0.20%/t) must stay strictly below corp bond debt cost (no debt arbitrage)'
);

const rival = finState.players[1];
rival.corporationLevel = 5;
rival.cash = 10_000_000;
for (const k of Object.keys(rival.globalTech)) rival.globalTech[k].status = 'done';
const rivalPlot = finState.plots.find((pl) => pl.terrain === 'urban' && !pl.building)!;
rivalPlot.ownerId = rival.id;
const rivalBuild = applyPlayerAction(finState, { type: 'buildOnPlot', playerId: rival.id, plotId: rivalPlot.id, buildingType: 'hotel' });
assert.equal(rivalBuild.ok, true, `Rival hotel build failed: ${rivalBuild.message}`);
const breakdown = computeForcedBuyoutBreakdown(finState, fp, rival, rivalPlot);
assert.ok(breakdown.baseFee >= 10_000_000 && breakdown.grossTotal > 16_000_000, `Forced buyout too cheap: ${breakdown.grossTotal}`);
fp.corporationLevel = 5;
fp.influence.financial = 220;
fp.cash = 1_000_000;
const poorBuyout = executeInfluenceAction(finState, fp, 'forced_buyout', rival.id, rivalPlot.id);
assert.equal(poorBuyout.ok, false, 'Forced buyout must fail without 16M + 235% asset price');
console.log(`   PASS: Bonds capped cleanly; Forced Buyout requires ${breakdown.effectiveTotal.toLocaleString()} vs cheap exploit.`);

console.log('5) Auditing Police Protection, Unchecked Robbery Ruins & 100% Rebuild...');
assert.equal(isPoliceProtectedBuildingType('jewelryWorkshop'), true);
assert.equal(isPoliceProtectedBuildingType('shoppingMall'), true);
assert.equal(isPoliceProtectedBuildingType('investmentBank'), true);
const secState = initializeSinglePlayerGame(BASE_SETTINGS, 'Sec', 'Sec Corp', '#ef4444');
const sp = secState.players[0];
sp.corporationLevel = 5;
sp.cash = 10_000_000;
for (const key of Object.keys(sp.globalTech)) sp.globalTech[key].status = 'done';
const secPlots = prepareRoadCorridor(secState, sp, 2);
secPlots[0].terrain = 'grass';
applyPlayerAction(secState, { type: 'buildOnPlot', playerId: sp.id, plotId: secPlots[0].id, buildingType: 'highSchool' });
const jewPlot = secPlots[1];
jewPlot.terrain = 'urban';
const jewRes = applyPlayerAction(secState, { type: 'buildOnPlot', playerId: sp.id, plotId: jewPlot.id, buildingType: 'jewelryWorkshop' });
assert.equal(jewRes.ok, true, `Jewelry build failed: ${jewRes.message}`);
assert.ok(jewPlot.building, 'Jewelry workshop constructed');
jewPlot.building.insured = true;
const covNoPolice = getSafetyCoverageForPlot(secState, sp.id, jewPlot);
assert.equal(covNoPolice.hasPolice, false);
triggerHazardForBuilding(jewPlot.building, 'robbery', covNoPolice, secState, jewPlot);
const cashBeforeRuin = sp.cash;
for (let t = 0; t < 6 && !jewPlot.building.destroyedRuins; t++) {
  processHazardsTick(secState);
}
assert.equal(jewPlot.building.destroyedRuins, true, 'Unguarded robbery must destroy luxury facility into ruins');
assert.equal(jewPlot.building.ruinsCause, 'robbery');
assert.ok(sp.cash <= cashBeforeRuin, 'Robbery ruins negligence must grant 0% insurance payout');
const rebuildCost = getRebuildRuinsCost(jewPlot.building, secState, sp);
const baseCostCheck = Math.round(BUILDING_DEFINITIONS.jewelryWorkshop.baseCost * 0.92);
assert.ok(rebuildCost >= baseCostCheck, `Rebuild cost ${rebuildCost} must be 100% of full construction cost`);
const rebRes = rebuildBuildingFromRuins(secState, sp, jewPlot);
assert.equal(rebRes.ok, true);
assert.equal(jewPlot.building.destroyedRuins, false);
console.log(`   PASS: Robbery ruins -> 0% insurance payout -> 100% rebuild (${rebuildCost.toLocaleString()}).`);

console.log('6) Auditing Central Stockpiling ("Magazynuj zapasy") & B2B Standing Orders...');
const logiState = initializeSinglePlayerGame(BASE_SETTINGS, 'Logi', 'Supply Chain SA', '#10b981');
const lp = logiState.players[0];
const rp = logiState.players[1];
lp.cash = 10_000_000;
rp.cash = 10_000_000;
const roadAdj = prepareRoadCorridor(logiState, lp, 4);
const minePlot = roadAdj[0];
minePlot.surveyed = true;
minePlot.surveyedBy = { [lp.id]: true };
minePlot.deposits = [{ type: 'coal', amount: 5000, richness: 1, discovered: true }];
const pwrP = roadAdj[1];
const watP = roadAdj[2];
watP.hasWater = true;
const bPwr = applyPlayerAction(logiState, { type: 'buildOnPlot', playerId: lp.id, plotId: pwrP.id, buildingType: 'renewableFarm' });
const bWat = applyPlayerAction(logiState, { type: 'buildOnPlot', playerId: lp.id, plotId: watP.id, buildingType: 'waterPlant' });
const bCoal = applyPlayerAction(logiState, { type: 'buildOnPlot', playerId: lp.id, plotId: minePlot.id, buildingType: 'coalMine' });
assert.equal(bPwr.ok, true, `Power build failed: ${bPwr.message}`);
assert.equal(bWat.ok, true, `Water build failed: ${bWat.message}`);
assert.equal(bCoal.ok, true, `CoalMine build failed: ${bCoal.message}`);
if (pwrP.building) pwrP.building.workers = pwrP.building.maxWorkers;
if (watP.building) watP.building.workers = watP.building.maxWorkers;
assert.ok(minePlot.building);
minePlot.building.workers = minePlot.building.maxWorkers;
minePlot.building.stockpileOutput = true;
const whCapBefore = getPlayerTotalStockCapacity(logiState, lp);
assert.ok(whCapBefore >= 500);
stepGameSimulation(logiState);
assert.ok((lp.warehouseStockpile.coal ?? 0) > 5, 'Stockpiled coal must flow directly into company warehouse');
assert.ok(getPlayerTotalStockUsed(lp) > 5);

// Test B2B Standing Order even when seller also has unlocated stockpile + 0 penalty cancel
addPlotWarehouseStock(lp, pwrP.id, 'steel', 5); // creates stockLocations key without coal on it
lp.warehouseStockpile.gravel = 40; // unlocated resource not in stockLocations!
const ctrRes = proposeB2BContract(logiState, lp, rp.id, 'gravel', 10, 120, 15, true, { kind: 'standing' });
assert.equal(ctrRes.ok, true);
const ctr = ctrRes.contract!;
if (ctr.status !== 'active') {
  ctr.status = 'active';
}
// Ensure buyer road connectivity
const buyerPlot = roadAdj[3];
buyerPlot.ownerId = rp.id;
const remBefore = ctr.remainingTicks;
processContractsTick(logiState);
assert.ok(ctr.totalValueDelivered > 0, 'B2B Standing Order must deliver unlocated + central stock smoothly');
assert.equal(ctr.remainingTicks, remBefore, 'Standing Order remainingTicks must remain infinite');
const cashPreCancel = lp.cash;
const cancelRes = cancelB2BContract(logiState, lp, ctr.id);
assert.equal(cancelRes.ok, true);
assert.equal(cancelRes.zeroPenalty, true);
assert.equal(lp.cash, cashPreCancel, 'Terminating Standing Order must incur 0 penalty');
// Test missed tick pause + 6-tick auto-cancel
const failCtr = proposeB2BContract(logiState, lp, rp.id, 'diamonds', 5, 5000, 10, true, { kind: 'recurring' }).contract!;
failCtr.status = 'active';
for (let m = 0; m < 6; m++) processContractsTick(logiState);
assert.equal(failCtr.remainingTicks, 10, 'Missed B2B ticks must pause fixed-term countdown');
assert.equal(failCtr.status, 'cancelled', 'Contract must auto-cancel after 6 consecutive missed cycles');
assert.ok(Boolean(failCtr.blockedReason), 'Contract must store explicit failure reason');
console.log('   PASS: Central stockpiling + Standing Order 0-penalty + 6-miss auto-cancel verified.');

console.log('7) Auditing Fallen Giant Mega-Structures Scenario...');
const fgState = initializeSinglePlayerGame(
  { ...BASE_SETTINGS, scenarioId: 'fallen_giant', playerCount: 3 },
  'Mogul',
  'Titan Group',
  '#38bdf8'
);
assert.equal(fgState.players[0].loans.length, 0, 'Fallen Giant must start without oppressive debt grind');
const giantPlots = fgState.plots.filter((p) => p.building?.ownerId === 'fallen_giant_pool');
assert.equal(giantPlots.length, 4, `Expected 4 Syndicate Mega-Structures, found ${giantPlots.length}`);
for (const gp of giantPlots) {
  assert.equal(BUILDING_DEFINITIONS[gp.building!.type].hiddenFromBuildMenu, true);
  assert.ok(gp.distanceToRoad <= 1, `Mega-structure ${gp.building!.type} must sit directly along central boulevard`);
}
fgState.time.tick = 22;
processLiveAuctionTick(fgState);
assert.ok(fgState.liveAuction, 'First Syndicate Mega-Structure auction must open at Tick 22');
const initReserve = fgState.liveAuction!.startingBid;
assert.ok(initReserve >= 3_800_000, `Giant auction reserve too low: ${initReserve}`);
assert.ok(fgState.liveAuction!.secondsRemaining >= 24, 'Auction wall-clock window must be >= 25s');
fgState.liveAuction!.expiresAtMs = Date.now() - 1000;
fgState.liveAuction!.secondsRemaining = 0;
const aucPlotId = fgState.liveAuction!.plotId;
fgState.liveAuction!.bidsCount = 0;
fgState.liveAuction!.highestBidderId = null;
processLiveAuctionTick(fgState);
const reHeldPlot = fgState.plots.find((p) => p.id === aucPlotId)!;
assert.ok(reHeldPlot.building !== null, 'Unsold Mega-Structure must NOT be deleted');
assert.ok((reHeldPlot.auctionReserveMult ?? 1) < 0.9, 'Unsold Mega-Structure reserve must drop -12%');
// Next round: player wins auction with cash bid
fgState.players[0].cash = 10_000_000;
fgState.time.tick = 48;
processLiveAuctionTick(fgState);
assert.ok(fgState.liveAuction, 'Second round auction must launch');
const bidRes = placeLiveAuctionBid(fgState, fgState.players[0], fgState.liveAuction!.id, fgState.liveAuction!.startingBid);
assert.equal(bidRes.ok, true);
fgState.liveAuction!.expiresAtMs = Date.now() - 1000;
fgState.liveAuction!.secondsRemaining = 0;
const wonPlotId = fgState.liveAuction!.plotId;
processLiveAuctionTick(fgState);
const wonPlot = fgState.plots.find((p) => p.id === wonPlotId)!;
assert.equal(wonPlot.ownerId, fgState.players[0].id);
assert.equal(wonPlot.building?.ownerId, fgState.players[0].id);
console.log('   PASS: All 4 Unique Mega-Structures connected, -12% retention & live win transfer verified.');

console.log('8) Auditing Multiplayer Continue & Majority Speed Voting...');
const mpLobby: LobbyState = {
  roomCode: 'TEST88',
  mode: 'mp_fast',
  mapSize: 20,
  aiDifficulty: 2,
  maxPlayers: 8,
  disastersEnabled: false,
  victoryMode: 'solo',
  players: [
    { id: 'p1', peerId: 'p1', name: 'Host', companyName: 'HostCo', color: '#10b981', isHost: true, isAI: false, ready: true, connected: true },
    { id: 'p2', peerId: 'p2', name: 'Bob', companyName: 'BobCo', color: '#38bdf8', isHost: false, isAI: false, ready: true, connected: true },
    { id: 'p3', peerId: 'p3', name: 'Alice', companyName: 'AliceCo', color: '#f59e0b', isHost: false, isAI: false, ready: true, connected: true },
  ],
  gameStarted: true,
};
const mpState = initializeMultiplayerGame(mpLobby, 'p1');
assert.equal(getEligibleSpeedVoterIds(mpState).length, 3);
mpState.speed = 0; // test while paused!
applyPlayerAction(mpState, { type: 'requestSpeedChange', playerId: 'p2', speed: 2 });
assert.ok(mpState.speedRequest);
applyPlayerAction(mpState, { type: 'dismissSpeedRequest', playerId: 'p1' });
assert.ok(mpState.speedVote, 'Dismissing request with 3 humans must start 15s majority vote');
applyPlayerAction(mpState, { type: 'castSpeedVote', playerId: 'p3', voteId: mpState.speedVote!.id, vote: 'for' });
assert.equal(mpState.speedVote, null, '2/3 majority (>50%) must resolve immediately');
assert.equal(mpState.speed, 2, 'Speed must switch to 2x on majority vote pass even from pause');
const cooldownStart = applyPlayerAction(mpState, { type: 'startSpeedVote', playerId: 'p2', speed: 1 });
assert.equal(cooldownStart.ok, false, '30s cooldown must block immediate follow-up vote');
mpState.lastSpeedVoteAtMs = Date.now() - 35_000;
applyPlayerAction(mpState, { type: 'startSpeedVote', playerId: 'p2', speed: 0 });
assert.ok(mpState.speedVote);
mpState.speedVote!.expiresAtMs = Date.now() - 100;
const expChanged = resolveSpeedVoteIfReadyOrExpired(mpState, Date.now());
assert.equal(expChanged, true);
assert.equal(mpState.speedVote, null);
console.log('   PASS: MP 3-player majority speed voting + pause resolution + cooldown verified.');

console.log('9) Auditing v1.4.1 Warehouse -> Nuclear Plant & Large Factory Delivery Throughput + Zero Duplication...');
{
  const nucState = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, playerCount: 1, aiCount: 0, economyMultiplier: 1 },
    'NukeMgr',
    'Atom Logistics SA',
    '#10b981'
  );
  const np = nucState.players[0];
  np.cash = 100_000_000;
  np.corporationLevel = 5;
  for (const key of Object.keys(np.globalTech)) np.globalTech[key].status = 'done';

  const lots = prepareRoadCorridor(nucState, np, 9);
  const whPlot = lots[0];
  const watPlot = lots[1];
  const nucPlot = lots[2];
  const steelPlot = lots[3];
  const minePlot = lots[4];
  const sewPlot = lots[5];
  const hsPlot = lots[6];
  const uniPlot = lots[7];
  const rdPlot = lots[8];

  watPlot.terrain = 'coastal';
  watPlot.hasWater = true;
  const adjWater = nucState.plots.find((pl) => pl.gridX === watPlot.gridX + 1 && pl.gridY === watPlot.gridY);
  if (adjWater) {
    adjWater.terrain = 'water';
    adjWater.building = null;
    adjWater.hasRoad = false;
  }
  recalculateSpatialNetwork(nucState.plots);
  watPlot.hasWater = true;
  nucPlot.hasWater = true;
  nucPlot.terrain = 'grass';
  steelPlot.terrain = 'grass';
  hsPlot.terrain = 'grass';
  uniPlot.terrain = 'urban';
  rdPlot.terrain = 'urban';
  minePlot.terrain = 'mountain';
  minePlot.surveyed = true;
  minePlot.surveyedBy = { [np.id]: true };
  minePlot.deposits = [{ type: 'uranium', amount: 10_000, richness: 1, discovered: true }];

  // Give builder ample construction materials before building advanced utilities/plants
  np.warehouseStockpile.steel = 300;
  np.warehouseStockpile.prefabs = 300;
  np.warehouseStockpile.electronics = 300;
  np.warehouseStockpile.chemicals = 300;
  np.warehouseStockpile.copper = 300;
  np.warehouseStockpile.semiconductors = 100;

  assert.equal(applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: hsPlot.id, buildingType: 'highSchool' }).ok, true);
  assert.equal(applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: uniPlot.id, buildingType: 'university' }).ok, true);
  assert.equal(applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: rdPlot.id, buildingType: 'rdLab' }).ok, true);
  const bWh = applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: whPlot.id, buildingType: 'warehouse' });
  assert.equal(bWh.ok, true, `warehouse build failed: ${bWh.message}`);
  const bWat = applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: watPlot.id, buildingType: 'waterTreatmentPlant' });
  assert.equal(bWat.ok, true, `waterTreatmentPlant build failed: ${bWat.message}`);
  const bSew = applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: sewPlot.id, buildingType: 'closedLoopSewagePlant' });
  assert.equal(bSew.ok, true, `closedLoopSewagePlant build failed: ${bSew.message}`);
  const bNuc = applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: nucPlot.id, buildingType: 'nuclearPowerPlant' });
  assert.equal(bNuc.ok, true, `nuclearPowerPlant build failed: ${bNuc.message}`);
  const bStl = applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: steelPlot.id, buildingType: 'steelMill' });
  assert.equal(bStl.ok, true, `steelMill build failed: ${bStl.message}`);

  // Max out staffing + 100% training + L5 upgrade on Nuclear Plant and L4 on Steel Mill
  for (const pl of [whPlot, watPlot, sewPlot, nucPlot, steelPlot]) {
    const b = pl.building!;
    if (pl === nucPlot) b.level = 5;
    if (pl === steelPlot) b.level = 4;
    b.workers = b.maxWorkers;
    b.workerSkill = 100;
    b.condition = 100;
  }

  // Stock the connected central warehouse heavily (stored at whPlot.id)
  addPlotWarehouseStock(np, whPlot.id, 'uranium', 400);
  addPlotWarehouseStock(np, whPlot.id, 'ironOre', 400);
  addPlotWarehouseStock(np, whPlot.id, 'coal', 400);
  np.warehouseStockpile.uranium = 400;
  np.warehouseStockpile.ironOre = 400;
  np.warehouseStockpile.coal = 400;

  const nucB = nucPlot.building!;
  const steelB = steelPlot.building!;
  const startUranium = np.warehouseStockpile.uranium ?? 0;
  const startFuelBuf = nucB.fuelStored ?? 0;
  let totalUraniumConsumed = 0;

  for (let tick = 0; tick < 10; tick++) {
    const uBefore = (np.warehouseStockpile.uranium ?? 0) + (nucB.fuelStored ?? 0);
    stepGameSimulation(nucState);
    const uAfter = (np.warehouseStockpile.uranium ?? 0) + (nucB.fuelStored ?? 0);
    const deltaU = uBefore - uAfter;
    assert.ok(deltaU > 0.5, `Tick ${tick + 1}: Nuclear Plant must actually burn uranium from warehouse (delta=${deltaU.toFixed(2)})`);
    totalUraniumConsumed += deltaU;
    assert.equal(Boolean(nucB.noFuel), false, `Tick ${tick + 1}: Full-staff L5 Nuclear Plant must NOT starve of fuel with stocked warehouse`);
    assert.ok((nucB.fuelStored ?? 0) > 0, `Tick ${tick + 1}: Nuclear Plant fuel buffer must stay > 0 (got ${nucB.fuelStored})`);
    assert.ok(nucB.efficiency >= 100, `Tick ${tick + 1}: Nuclear Plant efficiency must stay >= 100% (got ${nucB.efficiency}%)`);
    assert.equal(Boolean(steelB.missingInputs), false, `Tick ${tick + 1}: Full-staff L4 Steel Mill must NOT miss inputs with stocked warehouse`);
    assert.ok(steelB.efficiency >= 100, `Tick ${tick + 1}: Steel Mill efficiency must stay >= 100% (got ${steelB.efficiency}%)`);
  }

  const endUranium = np.warehouseStockpile.uranium ?? 0;
  const endFuelBuf = nucB.fuelStored ?? 0;
  const nucEff10t = nucB.efficiency;
  const steelEff10t = steelB.efficiency;
  const netRemovedFromSystem = startUranium + startFuelBuf - (endUranium + endFuelBuf);
  assert.ok(
    Math.abs(netRemovedFromSystem - totalUraniumConsumed) < 0.05,
    `Zero phantom fuel duplication: netRemoved=${netRemovedFromSystem.toFixed(2)} vs consumed=${totalUraniumConsumed.toFixed(2)}`
  );
  assert.ok(endUranium < startUranium - 20, `Warehouse uranium must visibly drop (start=${startUranium}, end=${endUranium.toFixed(1)})`);

  // Also test Priority 1a: non-stockpiled uranium mine feeding Nuclear Plant with stock stored at whPlot.id (no phantom duplication!)
  assert.equal(applyPlayerAction(nucState, { type: 'buildOnPlot', playerId: np.id, plotId: minePlot.id, buildingType: 'uraniumMine' }).ok, true);
  minePlot.building!.workers = minePlot.building!.maxWorkers;
  minePlot.building!.stockpileOutput = false;
  np.warehouseStockpile.uranium = 0;
  if (np.stockLocations) delete np.stockLocations[whPlot.id];
  nucB.fuelStored = 0;
  stepGameSimulation(nucState);
  // Ensure mine output (if transferred internally) does not exceed mine production and leaves no negative stock
  assert.ok((np.warehouseStockpile.uranium ?? 0) >= 0, 'Warehouse uranium stock must never go negative');
  assert.ok((nucB.fuelStored ?? 0) <= 60, 'Priority 1a must not spawn phantom uranium');
  console.log(
    `   PASS: L5 Nuclear (${nucEff10t}% eff, buf=${endFuelBuf.toFixed(1)}t) & L4 Steel Mill (${steelEff10t}% eff) 100% supplied over 10t; ${netRemovedFromSystem.toFixed(1)}t uranium deducted with 0 duplication.`
  );
}

console.log('10) Auditing v1.4.1 Economy Anti-Exploits (P0-ECON-01..06 & 0% P2W)...');
{
  // P0-ECON-01: Plot flipping blocked on pause + arbitrage-proof resale + no neighbor basePrice inflation
  const flipState = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, playerCount: 1, aiCount: 0 },
    'Flipper',
    'Flip Corp',
    '#f59e0b'
  );
  const fp = flipState.players[0];
  fp.cash = 20_000_000;
  const targetPlot = flipState.plots.find(
    (p) => p.purchasable && p.ownerId === null && !p.building && p.terrain === 'grass'
  )!;
  const neighborPlot = flipState.plots.find(
    (p) =>
      p.id !== targetPlot.id &&
      Math.abs(p.gridX - targetPlot.gridX) <= 1 &&
      Math.abs(p.gridY - targetPlot.gridY) <= 1 &&
      p.ownerId === null
  )!;
  const neighborBaseBefore = neighborPlot.basePrice;

  flipState.speed = 0;
  assert.equal(buyPlotForPlayer(flipState, fp, targetPlot).ok, false, 'Buying plots MUST be blocked while paused (speed=0)');

  flipState.speed = 1;
  const cashBeforeFlips = fp.cash;
  const buy1 = buyPlotForPlayer(flipState, fp, targetPlot);
  assert.equal(buy1.ok, true);
  const paid1 = cashBeforeFlips - fp.cash;
  const cashPreSell1 = fp.cash;
  const sell1 = sellPlotForPlayer(flipState, fp, targetPlot);
  assert.equal(sell1.ok, true);
  const received1 = fp.cash - cashPreSell1;
  assert.ok(
    received1 > paid1 * 0.7 && received1 < paid1 * 0.85,
    `Honest plot resale should return ~78% of purchase price (paid=${paid1}, got=${received1})`
  );
  for (let i = 0; i < 14; i++) {
    assert.equal(buyPlotForPlayer(flipState, fp, targetPlot).ok, true);
    assert.equal(sellPlotForPlayer(flipState, fp, targetPlot).ok, true);
  }
  assert.ok(fp.cash < cashBeforeFlips, `15 plot flip cycles must lose money, never profit (before=${cashBeforeFlips}, after=${fp.cash})`);
  assert.equal(neighborPlot.basePrice, neighborBaseBefore, 'Plot buy/sell must NEVER permanently inflate neighbor basePrice');

  // P0-ECON-02: Black Market pause lock, closed MP lock, 18t cooldown & 12t customs spot-sell lock
  flipState.speed = 0;
  assert.equal(executeGreyMarketActionForPlayer(flipState, fp, 'black_arms').ok, false, 'black_arms must fail on pause');
  flipState.speed = 1;
  flipState.settings.mode = 'mp_fast';
  assert.equal(executeGreyMarketActionForPlayer(flipState, fp, 'black_arms').ok, false, 'black_arms must fail in closed MP economy');
  flipState.settings.mode = 'endless';
  const bmLots = prepareRoadCorridor(flipState, fp, 1);
  applyPlayerAction(flipState, { type: 'buildOnPlot', playerId: fp.id, plotId: bmLots[0].id, buildingType: 'warehouse' });
  const bm1 = executeGreyMarketActionForPlayer(flipState, fp, 'black_arms');
  assert.equal(bm1.ok, true, `First black_arms in SP should succeed: ${bm1.message}`);
  const bm2 = executeGreyMarketActionForPlayer(flipState, fp, 'black_arms');
  assert.equal(bm2.ok, false, 'Immediate repeat black_arms must be blocked by 18-tick cooldown');
  const dumpRes = applyPlayerAction(flipState, { type: 'sellWarehouseStock', playerId: fp.id, resource: 'weapons', amount: 1 });
  assert.equal(dumpRes.ok, false, 'Spot-selling black_arms weapons must be blocked during 12-tick customs lock');

  // P0-ECON-04: CIT rate stability over 30 ticks (Standard & Hardcore — no 6%/42% runaway spiral)
  const stdState = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, playerCount: 1, aiCount: 0, difficultyPreset: 'standard' },
    'TaxStd',
    'Std Tax SA',
    '#10b981'
  );
  const hcState = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, playerCount: 1, aiCount: 0, difficultyPreset: 'przetrwanie' },
    'TaxHC',
    'HC Tax SA',
    '#ef4444'
  );
  for (let t = 0; t < 30; t++) {
    stepGameSimulation(stdState);
    stepGameSimulation(hcState);
    // Clear random macro events so we measure pure baseTaxRate + preset + government stability without random tax cut noise
    stdState.activeEvents = [];
    hcState.activeEvents = [];
  }
  assert.equal(stdState.baseTaxRate, 0.19, `Standard baseTaxRate must never drift over 30 ticks, got ${stdState.baseTaxRate}`);
  assert.equal(hcState.baseTaxRate, 0.19, `Hardcore baseTaxRate must never drift over 30 ticks, got ${hcState.baseTaxRate}`);
  assert.ok(
    stdState.taxRate >= 0.15 && stdState.taxRate <= 0.23,
    `Standard CIT rate must stay stable (no 6% floor collapse) over 30 ticks, got ${(stdState.taxRate * 100).toFixed(1)}%`
  );
  assert.ok(
    hcState.taxRate >= 0.19 && hcState.taxRate <= 0.28,
    `Hardcore CIT rate must stay stable (no 42% ceiling spiral) over 30 ticks, got ${(hcState.taxRate * 100).toFixed(1)}%`
  );

  // P0-ECON-05: AI rejects unfair barter (1 coal for 10 gold)
  const barterState = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, playerCount: 2, aiCount: 1 },
    'BarterTester',
    'Trade Co',
    '#38bdf8'
  );
  const bp0 = barterState.players[0];
  const ai1 = barterState.players[1];
  bp0.warehouseStockpile.coal = 500;
  ai1.warehouseStockpile.gold = 500;
  const robberyBarter = proposeB2BContract(barterState, bp0, ai1.id, 'coal', 1, 1, 10, true, {
    kind: 'barter',
    barterResource: 'gold',
    barterQtyPerTick: 10,
  });
  if (robberyBarter.ok && robberyBarter.contract) {
    assert.notEqual(
      robberyBarter.contract.status,
      'active',
      'AI MUST reject grossly unfair barter (1 coal for 10 gold)'
    );
  }

  // P0-ECON-06: Net worth preserves Treasury Bonds, real 75% building book value, unified debt cap, stock drain floor, 0% P2W
  const nwState = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, playerCount: 2, aiCount: 1 },
    'CFO',
    'Capital Audit SA',
    '#a855f7'
  );
  const cp0 = nwState.players[0];
  const cp1 = nwState.players[1];
  cp0.cash = 5_000_000;
  cp0.corporationLevel = 5;
  const nwBeforeBond = calculatePlayerNetWorth(cp0, nwState);
  assert.equal(buyTreasuryBondForPlayer(nwState, cp0, 500_000).ok, true);
  const nwAfterBond = calculatePlayerNetWorth(cp0, nwState);
  assert.ok(
    Math.abs(nwAfterBond - nwBeforeBond) <= 10,
    `Buying 500k Treasury Bond must preserve netWorth (before=${nwBeforeBond}, after=${nwAfterBond})`
  );

  const nwLots = prepareRoadCorridor(nwState, cp0, 4);
  assert.equal(applyPlayerAction(nwState, { type: 'buildOnPlot', playerId: cp0.id, plotId: nwLots[0].id, buildingType: 'cityPark' }).ok, true);
  const parkBookVal = getBuildingBookValue(nwLots[0].building!);
  assert.ok(
    parkBookVal > 50_000 && parkBookVal < 85_000,
    `cityPark book value must be ~75% of 85k (${parkBookVal}), NEVER hardcoded 165k`
  );
  const fakeMegaBookVal = getBuildingBookValue({
    ...nwLots[0].building!,
    type: 'giantConglomerateVault',
    level: 1,
    unlockedTechIds: [],
  });
  assert.ok(
    fakeMegaBookVal >= 4_000_000,
    `giantConglomerateVault book value must reflect ~75% of 5.8M (${fakeMegaBookVal})`
  );

  // Unified debt cap (bank loan + corporate bonds <= 115% NW)
  cp0.netWorth = calculatePlayerNetWorth(cp0, nwState);
  const maxAllowedDebt = Math.floor(cp0.netWorth * 1.15);
  const bigLoan = takeBankLoan(nwState, cp0, Math.floor(cp0.netWorth * 0.9), 24);
  assert.equal(bigLoan.ok, true);
  const overUnifiedBond = issueCorporateBondForPlayer(nwState, cp0, Math.floor(maxAllowedDebt * 0.5));
  assert.equal(overUnifiedBond.ok, false, 'Unified loan + corporate bond debt cap must block excessive stacked leverage');

  // Stock sell cash drain protection (issuer keeps >= 250k operating floor)
  cp0.cash = 300_000;
  cp1.cash = 5_000_000;
  const stockOfCp0 = nwState.stocks.find((s) => s.companyId === cp0.id);
  if (stockOfCp0) {
    stockOfCp0.holdings[cp1.id] = 30;
    stockOfCp0.holdings[cp0.id] = 70;
    const sellStockRes = tradeCorporateStock(nwState, cp1, cp0.id, -20);
    if (sellStockRes.ok) {
      assert.ok(cp0.cash >= 249_000, `Stock sell must not drain issuer cash below protected floor (cash=${cp0.cash})`);
    }
  }

  // 0% P2W verification: season1DominionSpire + monumentFounder share cityPark slot (no stacking +34% / no +5% aura)
  assert.equal(applyPlayerAction(nwState, { type: 'buildOnPlot', playerId: cp0.id, plotId: nwLots[1].id, buildingType: 'hotel' }).ok, true);
  const hotelSyn1 = evaluateSynergyForPlotAndType(nwState.plots, nwLots[1], 'hotel');
  // Add cosmetic monumentFounder & season1DominionSpire beside hotel (which already has cityPark adjacent!)
  nwLots[2].building = { ...nwLots[0].building!, id: 'mon_test', type: 'monumentFounder' };
  nwLots[3].building = { ...nwLots[0].building!, id: 'spire_test', type: 'season1DominionSpire' };
  const hotelSyn2 = evaluateSynergyForPlotAndType(nwState.plots, nwLots[1], 'hotel');
  assert.equal(
    hotelSyn2.netPercent,
    hotelSyn1.netPercent,
    `Cosmetic monuments/Spire must share cityPark slot with 0% P2W bonus stacking (${hotelSyn1.netPercent}% vs ${hotelSyn2.netPercent}%)`
  );
  assert.equal(
    hotelSyn2.items.some((l) => l.kind === 'dominion_spire_aura'),
    false,
    'season1DominionSpire must NOT emit P2W dominion_spire_aura'
  );
  console.log(
    `   PASS: Plot flip/pause locked, black_arms locked, CIT stable (Std=${(stdState.taxRate * 100).toFixed(1)}%, HC=${(hcState.taxRate * 100).toFixed(1)}%), AI barter safe, NW & 0% P2W verified.`
  );
}

console.log('11) Auditing v1.4.1 Profanity Filter (Double-Letter Slurs, Leet, Cyrillic & Zero False Positives)...');
{
  const mustBlock = [
    'nigger',
    'faggot',
    'asshole',
    'bullshit',
    'nigga',
    'pussy',
    'cunt',
    'k.u.r.w.a',
    'k0rw@',
    'je.bac',
    'sh.it',
    'f\u0430gg\u043et', // Cyrillic а + о
    'n\u0456gg\u0435r', // Cyrillic і + е
    'AdminOfficial',
    '<script>alert(1)</script>',
  ];
  for (const bad of mustBlock) {
    const res = validateCleanText(bad, { checkReserved: true });
    assert.equal(res.ok, false, `Profanity filter MUST block "${bad}"`);
  }

  const mustAllow = [
    'Koleje Bałtyckie',
    'Moje Banki',
    'Twoje Badania',
    'Sklep i Zdrowie',
    'Solar System S.A.',
    'Pomoc Drogowa',
    'Polskie Koleje Państwowe',
    'Kraków Tech Holding',
    'Warsaw Energy Group',
  ];
  for (const good of mustAllow) {
    const res = validateCleanText(good, { checkReserved: true });
    assert.equal(res.ok, true, `Profanity filter FALSE POSITIVE on clean name "${good}": ${res.reason}`);
  }
  console.log(`   PASS: ${mustBlock.length} blocked vectors & ${mustAllow.length} clean PL/EN company names passed with 0 false positives.`);
}

console.log('12) Benchmarking v1.4.1 MP Delta Sync (<15 KB), Anti-Maphack, News Order & Slim Save Size...');
{
  const mpLobby4: LobbyState = {
    roomCode: 'DELTA4',
    mode: 'mp_fast',
    mapSize: 24,
    aiDifficulty: 2,
    maxPlayers: 8,
    disastersEnabled: false,
    victoryMode: 'solo',
    players: [
      { id: 'p1', peerId: 'p1', name: 'Host', companyName: 'HostCo', color: '#10b981', isHost: true, isAI: false, ready: true, connected: true },
      { id: 'p2', peerId: 'p2', name: 'Bob', companyName: 'BobCo', color: '#38bdf8', isHost: false, isAI: false, ready: true, connected: true },
      { id: 'p3', peerId: 'p3', name: 'Alice', companyName: 'AliceCo', color: '#f59e0b', isHost: false, isAI: false, ready: true, connected: true },
      { id: 'p4', peerId: 'p4', name: 'Eva', companyName: 'EvaCo', color: '#ec4899', isHost: false, isAI: false, ready: true, connected: true },
    ],
    gameStarted: true,
  };
  const dState = initializeMultiplayerGame(mpLobby4, 'p1');
  for (const pl of dState.players) {
    pl.cash = 50_000_000;
    pl.corporationLevel = 5;
    for (const key of Object.keys(pl.globalTech)) pl.globalTech[key].status = 'done';
  }

  // Construct 48 real mid-game buildings across 4 players
  const buildTypes: BuildingType[] = ['officeTower', 'hotel', 'steelMill', 'prefabFactory', 'highSchool', 'warehouse'];
  let builtTotal = 0;
  const emptyGrass = dState.plots.filter((p) => p.terrain === 'grass' && !p.building && !p.hasRoad);
  for (let i = 0; i < Math.min(48, emptyGrass.length); i++) {
    const owner = dState.players[i % 4];
    const plot = emptyGrass[i];
    plot.ownerId = owner.id;
    const bt = buildTypes[i % buildTypes.length];
    const r = applyPlayerAction(dState, { type: 'buildOnPlot', playerId: owner.id, plotId: plot.id, buildingType: bt });
    if (r.ok && plot.building) {
      assert.equal(plot.building.techTree, undefined, 'New buildings MUST NOT embed static techTree prose');
      plot.building.workers = plot.building.maxWorkers;
      builtTotal++;
    }
  }
  assert.ok(builtTotal >= 40, `Expected >=40 mid-game buildings constructed, got ${builtTotal}`);

  // Place an undiscovered gold deposit on an unsurveyed plot and a secret goal on p1
  const secretPlot = dState.plots.find((p) => !p.surveyed && !p.building && p.ownerId === null)!;
  secretPlot.deposits = [{ type: 'gold', amount: 9000, richness: 1.4, discovered: false }];
  dState.players[0].secretGoals = [
    {
      id: 'sg_1',
      title: 'Top Secret Objective',
      description: 'Hidden from rivals',
      rewardCash: 100_000,
      rewardPrestige: 5,
      completed: false,
      progress: 0,
      target: 10,
    },
  ];

  // Seed 24 news items (index 0 = newest, index 23 = oldest)
  dState.news = Array.from({ length: 24 }, (_, idx) => ({
    id: `n_${idx}`,
    headline: `Article #${idx}`,
    brief: `Brief #${idx}`,
    fullText: `Full #${idx}`,
    analysis: 'Analysis',
    hints: [],
    type: 'neutral' as const,
    dateLabel: 'M1',
    tick: 24 - idx,
    read: false,
  }));

  // Step 1 warm-up tick, snapshot baseline, then step 1 live tick and build delta for viewer 'p2'
  stepGameSimulation(dState);
  const prevSnapshot = structuredClone(dState);

  // Trigger 1 newest breaking article & modify secretPlot's attractiveness to force it into changedPlots for redaction check
  stepGameSimulation(dState);
  dState.news.unshift({
    id: 'n_breaking',
    headline: 'NEWEST_BREAKING_HEADLINE',
    brief: 'Breaking news',
    fullText: 'Breaking',
    analysis: 'Breaking',
    hints: [],
    type: 'positive',
    dateLabel: 'M2',
    tick: dState.time.tick,
    read: false,
  });
  secretPlot.attractiveness = (secretPlot.attractiveness ?? 50) + 1;

  const delta = buildStateDelta(prevSnapshot, dState, 2, 'stable', 'p2');
  const deltaJson = JSON.stringify(delta);
  const deltaBytes = Buffer.byteLength(deltaJson, 'utf8');
  const deltaKb = deltaBytes / 1024;
  if (deltaKb >= 15) {
    const breakdown = Object.entries(delta)
      .map(([k, v]) => `${k}=${(Buffer.byteLength(JSON.stringify(v), 'utf8') / 1024).toFixed(2)}KB`)
      .join(', ');
    const metaBreak = Object.entries(delta.snapshotMeta ?? {})
      .map(([k, v]) => `${k}=${(Buffer.byteLength(JSON.stringify(v), 'utf8') / 1024).toFixed(2)}KB`)
      .filter((s) => !s.endsWith('0.00KB') && !s.endsWith('0.01KB'))
      .join(', ');
    console.log(
      `   [DEBUG DELTA ${deltaKb.toFixed(2)}KB] changedPlots=${delta.changedPlots.length}, metrics=${delta.buildingMetrics?.length ?? 0} | top: ${breakdown} | meta: ${metaBreak}`
    );
  }
  assert.ok(deltaKb < 15, `Mid-game 4P (${builtTotal} buildings) MP Delta Sync must be < 15 KB, got ${deltaKb.toFixed(2)} KB`);

  // Verify newest news order (slice(0, 16), incremental newsAdded)
  const deltaNews = delta.newsAdded ?? delta.snapshotMeta?.news;
  assert.ok(deltaNews && deltaNews.length >= 1 && deltaNews.length <= 16, 'Delta news must be sent incrementally and capped at 16');
  assert.equal(deltaNews![0].headline, 'NEWEST_BREAKING_HEADLINE', 'Delta news must send NEWEST breaking headline first, not oldest');

  // Verify anti-maphack redaction for viewer p2
  const sentSecretPlot = delta.changedPlots.find((p) => p.id === secretPlot.id);
  assert.ok(sentSecretPlot, 'Modified secret plot should be present in delta');
  assert.equal(sentSecretPlot!.deposits.length, 0, 'Undiscovered deposit MUST be redacted for unsurveyed client viewer');

  const mergedForP2 = applyStateDelta(prevSnapshot, delta);
  assert.equal(mergedForP2.time.tick, dState.time.tick, 'Applied delta tick must match host tick');
  assert.equal(mergedForP2.players[0].cash, dState.players[0].cash, 'Applied delta player cash must match host');
  assert.equal(mergedForP2.news[0].headline, 'NEWEST_BREAKING_HEADLINE', 'Merged client news[0] must be newest breaking headline');
  assert.ok(mergedForP2.news.length <= 16, 'Merged client news must stay capped at 16 newest articles');
  const p1Delta = delta.playerDeltas?.find((pd) => pd.id === 'p1');
  if (p1Delta && 'secretGoals' in p1Delta) {
    assert.equal((p1Delta as { secretGoals?: unknown }).secretGoals, undefined, 'Rival secretGoals must never leak in delta');
  }

  // Measure slim localStorage save size via prepareStateForSave
  const slimSaveJson = JSON.stringify(prepareStateForSave(dState));
  const slimSaveKb = Buffer.byteLength(slimSaveJson, 'utf8') / 1024;
  assert.ok(slimSaveKb < 450, `Slim 24x24 (${builtTotal} buildings) localStorage save should stay compact (<450 KB), got ${slimSaveKb.toFixed(1)} KB`);

  console.log(
    `   PASS: 4P mid-game (${builtTotal} bldgs) MP Delta Sync = ${deltaKb.toFixed(2)} KB (<15 KB target!), Anti-Maphack & newest-news verified; Slim Save = ${slimSaveKb.toFixed(1)} KB.`
  );
}

console.log('13) Auditing v1.5 Ranked 1h Hardcore Autarky 1x League (Speed Lock, Read-Only Pause, Weekly Seed & Autarky)...');
{
  const spec = getRanked1hLeagueSpec(new Date('2026-12-14T12:00:00Z'));
  const rankedSettings = buildRanked1hLeagueGameSettings(spec);
  assert.equal(rankedSettings.mode, 'ranked_1h_autarky');
  assert.equal(rankedSettings.difficultyPreset, 'kryzysowy', 'Ranked 1h must force Hard (kryzysowy)');
  assert.equal(rankedSettings.playerCount, 1, 'Ranked 1h must force 0 AI bots (playerCount=1)');
  assert.ok(spec.weekKey.startsWith('LIGA-'), `Expected LIGA-YYYY-WXX weekKey, got ${spec.weekKey}`);

  // Deterministic weekly seed produces 100% identical terrain & deposits on 2 runs
  const runA = initializeSinglePlayerGame(
    { ...rankedSettings, playerCount: 5, difficultyPreset: 'latwy' }, // attempt tampering -> engine must enforce!
    'LigaA',
    'LigaCorp A',
    '#10b981'
  );
  const runB = initializeSinglePlayerGame(rankedSettings, 'LigaB', 'LigaCorp B', '#38bdf8');
  assert.equal(runA.players.length, 1, 'Engine MUST force 0 AI bots in ranked_1h_autarky even if tampered');
  assert.equal(runA.settings.difficultyPreset, 'kryzysowy', 'Engine MUST force Hard preset in ranked_1h_autarky');
  assert.equal(runA.challengeTimeRemaining, 3600, 'Ranked 1h must start at 3600 seconds (60:00)');
  assert.equal(runA.plots.length, runB.plots.length);
  for (let i = 0; i < runA.plots.length; i++) {
    assert.equal(runA.plots[i].terrain, runB.plots[i].terrain, `Weekly seed terrain mismatch at plot ${i}`);
    assert.equal(
      JSON.stringify(runA.plots[i].deposits),
      JSON.stringify(runB.plots[i].deposits),
      `Weekly seed deposit mismatch at plot ${i}`
    );
  }

  // Speed lock: 0 and 1 allowed; 0.5 / 2 / 5 / 10 rejected
  const p = runA.players[0];
  p.cash = 5_000_000;
  for (const forbiddenSpeed of [0.5, 2, 5, 10] as const) {
    const res = applyPlayerAction(runA, { type: 'setSpeed', playerId: p.id, speed: forbiddenSpeed });
    assert.equal(res.ok, false, `Ranked 1h MUST reject speed ${forbiddenSpeed}x`);
  }
  assert.equal(applyPlayerAction(runA, { type: 'setSpeed', playerId: p.id, speed: 0 }).ok, true, 'Read-only pause (0) must be allowed');
  assert.equal(runA.speed, 0);

  // Read-Only Pause: ALL state-mutating actions MUST be blocked while paused
  const freePlot = runA.plots.find((pl) => pl.purchasable && pl.ownerId === null && pl.terrain !== 'water')!;
  assert.equal(
    applyPlayerAction(runA, { type: 'buyPlot', playerId: p.id, plotId: freePlot.id }).ok,
    false,
    'buyPlot MUST be blocked during Ranked 1h Read-Only Pause'
  );
  assert.equal(
    applyPlayerAction(runA, { type: 'takeLoan', playerId: p.id, amount: 250_000, months: 12 }).ok,
    false,
    'takeLoan MUST be blocked during Ranked 1h Read-Only Pause'
  );
  assert.equal(
    applyPlayerAction(runA, { type: 'researchGlobalTech', playerId: p.id, techId: 'ind_geology' }).ok,
    false,
    'researchGlobalTech MUST be blocked during Ranked 1h Read-Only Pause'
  );
  assert.equal(
    applyPlayerAction(runA, { type: 'sellWarehouseStock', playerId: p.id, resource: 'coal', amount: 1 }).ok,
    false,
    'sellWarehouseStock MUST be blocked during Ranked 1h Read-Only Pause'
  );

  // Resume 1x -> buying plot succeeds, but global market spot buy (Autarky!) stays strictly blocked
  assert.equal(applyPlayerAction(runA, { type: 'setSpeed', playerId: p.id, speed: 1 }).ok, true);
  assert.equal(
    applyPlayerAction(runA, { type: 'buyPlot', playerId: p.id, plotId: freePlot.id }).ok,
    true,
    'buyPlot must succeed after resuming 1x in Ranked 1h'
  );
  assert.equal(
    applyPlayerAction(runA, { type: 'buyWarehouseStock', playerId: p.id, resource: 'steel', amount: 10 }).ok,
    false,
    '100% Autarky MUST block global market buyWarehouseStock even when running at 1x'
  );

  // Post-completion 60:00 lock
  runA.challengeCompleted = true;
  assert.equal(
    applyPlayerAction(runA, { type: 'takeLoan', playerId: p.id, amount: 250_000, months: 12 }).ok,
    false,
    'Completed Ranked 1h session must reject further mutations'
  );
  console.log(`   PASS: Ranked 1h (${spec.weekKey}) enforced Hard/0 AI, 1x speed lock, Read-Only Pause, 100% Autarky & deterministic seed.`);
}

console.log('14) Auditing v1.5 7 Fixed Techs/Skills, cloneBuildingOnPlot Security, CEO Caps & Police ETA <= 3T...');
{
  const tState = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, playerCount: 2, mapSize: 20 },
    'TechTester',
    'TechCorp',
    '#10b981'
  );
  const tp = tState.players[0];
  const rival = tState.players[1];
  tp.cash = 50_000_000;
  tp.corporationLevel = 5;
  rival.cash = 50_000_000;
  rival.corporationLevel = 5;

  // 14a. CEO bonus caps even with ALL 40 CEO skills unlocked
  for (const sDef of tState.entrepreneurSkillDefs) {
    tp.entrepreneurSkills[sDef.id] = 'done';
  }
  const maxedEnt = getPlayerEntrepreneurModifiers(tState, tp);
  assert.ok(maxedEnt.sellPriceBonus <= 0.3001, `sellPriceBonus must be capped <= 30%, got ${(maxedEnt.sellPriceBonus * 100).toFixed(1)}%`);
  assert.ok(maxedEnt.buyPriceDiscount <= 0.2501, `buyPriceDiscount must be capped <= 25%, got ${(maxedEnt.buyPriceDiscount * 100).toFixed(1)}%`);
  assert.ok(maxedEnt.taxReduction <= 0.2001, `taxReduction must be capped <= 20%, got ${(maxedEnt.taxReduction * 100).toFixed(1)}%`);
  assert.ok(maxedEnt.profitBonus <= 0.3201, `profitBonus must be capped <= 32%, got ${(maxedEnt.profitBonus * 100).toFixed(1)}%`);

  // 14b. ent_neg_fortress (+35% forced buyout cost & -35% audit risk gain)
  const rivalPlots = prepareRoadCorridor(tState, rival, 3);
  assert.equal(applyPlayerAction(tState, { type: 'buildOnPlot', playerId: rival.id, plotId: rivalPlots[0].id, buildingType: 'hotel' }).ok, true);
  rival.entrepreneurSkills['ent_neg_fortress'] = 'locked';
  const buyoutBase = computeForcedBuyoutBreakdown(tState, tp, rival, rivalPlots[0]).effectiveTotal;
  rival.entrepreneurSkills['ent_neg_fortress'] = 'done';
  const buyoutFortress = computeForcedBuyoutBreakdown(tState, tp, rival, rivalPlots[0]).effectiveTotal;
  assert.ok(
    buyoutFortress >= Math.round(buyoutBase * 1.33),
    `ent_neg_fortress must raise forced buyout cost by ~35% (${buyoutBase} -> ${buyoutFortress})`
  );

  rival.inspectionRisk = 0;
  rival.entrepreneurSkills['ent_neg_fortress'] = 'locked';
  assert.equal(executeGreyMarketActionForPlayer(tState, rival, 'tax_shelter').ok, true);
  const riskWithoutFortress = rival.inspectionRisk;
  rival.inspectionRisk = 0;
  delete rival.actionCooldowns['grey_tax_shelter'];
  rival.entrepreneurSkills['ent_neg_fortress'] = 'done';
  assert.equal(executeGreyMarketActionForPlayer(tState, rival, 'tax_shelter').ok, true);
  const riskWithFortress = rival.inspectionRisk;
  assert.ok(
    riskWithFortress < riskWithoutFortress,
    `ent_neg_fortress must cut audit risk gain by 35% (${riskWithoutFortress} -> ${riskWithFortress})`
  );

  // 14c. mod_grid (+12% power output) & mod_hydro_shield (-20% water draw) in BalanceSystem
  const ownLots = prepareRoadCorridor(tState, tp, 6);
  assert.equal(applyPlayerAction(tState, { type: 'buildOnPlot', playerId: tp.id, plotId: ownLots[0].id, buildingType: 'windFarm' }).ok, true);
  assert.equal(applyPlayerAction(tState, { type: 'buildOnPlot', playerId: tp.id, plotId: ownLots[1].id, buildingType: 'steelMill' }).ok, true);
  tp.globalTech['mod_grid'].status = 'locked';
  tp.globalTech['mod_hydro_shield'].status = 'locked';
  const balBefore = computePlayerUtilityAndResourceBalance(tState, tp);
  tp.globalTech['mod_grid'].status = 'done';
  tp.globalTech['mod_hydro_shield'].status = 'done';
  const balAfter = computePlayerUtilityAndResourceBalance(tState, tp);
  assert.ok(
    balAfter.electricityProduced > balBefore.electricityProduced,
    `mod_grid must boost power production (${balBefore.electricityProduced} -> ${balAfter.electricityProduced})`
  );
  assert.ok(
    balAfter.waterConsumed < balBefore.waterConsumed,
    `mod_hydro_shield must cut water draw by 20% (${balBefore.waterConsumed} -> ${balAfter.waterConsumed})`
  );

  // 14d. ind_clean_heavy, saf_crisis_shield, mil_boarding & lobbying (ZUS -12%)
  tp.globalTech['ind_clean_heavy'].status = 'done';
  tp.globalTech['saf_crisis_shield'].status = 'done';
  tp.globalTech['mil_boarding'].status = 'done';
  const tMods = getPlayerGlobalTechModifiers(tState, tp);
  assert.equal(tMods.hasCleanHeavy, true);
  assert.equal(tMods.hasCrisisShield, true);
  assert.equal(tMods.hasBoardingDoctrine, true);
  assert.ok(tMods.militaryPower >= 40, `mil_boarding must contribute >= 40 militaryPower, got ${tMods.militaryPower}`);

  tp.activeTaxReliefTicks = 0;
  const zusNoLobby = calculateBuildingHRPayroll(ownLots[1].building!, tState, tp).zus;
  tp.activeTaxReliefTicks = 10;
  const zusWithLobby = calculateBuildingHRPayroll(ownLots[1].building!, tState, tp).zus;
  assert.ok(
    zusWithLobby < zusNoLobby * 0.9,
    `Active lobbying tax relief must cut ZUS by 12% (${zusNoLobby.toFixed(0)} -> ${zusWithLobby.toFixed(0)})`
  );

  // 14e. cloneBuildingOnPlot security: blocks unique HQ, blocks unmet tech/skill prereqs & never skips researchTicks
  const hqPlot = ownLots[2];
  assert.equal(applyPlayerAction(tState, { type: 'buildOnPlot', playerId: tp.id, plotId: hqPlot.id, buildingType: 'corporateHQ' }).ok, true);
  const cloneHqRes = cloneBuildingOnPlot(tState, tp, ownLots[4], hqPlot.building!, true);
  assert.equal(cloneHqRes.ok, false, 'cloneBuildingOnPlot MUST reject corporateHQ');

  const srcMill = ownLots[1].building!;
  const millFirstNode = BUILDING_DEFINITIONS[srcMill.type].internalTechTree[0];
  srcMill.unlockedTechIds = [millFirstNode.id];
  const cloneUnmetRes = cloneBuildingOnPlot(tState, tp, ownLots[4], srcMill, true);
  assert.equal(
    cloneUnmetRes.ok,
    false,
    'cloneBuildingOnPlot MUST reject cloning upgrades whose minWorkerSkill/resource prereqs are unmet'
  );

  // Valid clone with met resource prereq (hotel_budget): MUST start activeResearchId at 0% instead of instant unlock!
  assert.equal(applyPlayerAction(tState, { type: 'buildOnPlot', playerId: tp.id, plotId: ownLots[3].id, buildingType: 'hotel' }).ok, true);
  tp.warehouseStockpile.prefabs = 100;
  tp.warehouseStockpile.steel = 100;
  const srcHotel = ownLots[3].building!;
  srcHotel.unlockedTechIds = ['hotel_budget'];
  const cloneHotelRes = cloneBuildingOnPlot(tState, tp, ownLots[4], srcHotel, true);
  assert.equal(cloneHotelRes.ok, true, `cloneBuildingOnPlot should clone valid hotel: ${cloneHotelRes.error}`);
  assert.equal(
    cloneHotelRes.building!.unlockedTechIds?.length ?? 0,
    0,
    'cloneBuildingOnPlot MUST NOT instantly bypass researchTicks!'
  );
  assert.equal(
    cloneHotelRes.building!.activeResearchId,
    'hotel_budget',
    'cloneBuildingOnPlot should start active research at 0% instead of instant unlock'
  );
  assert.equal(cloneHotelRes.building!.activeResearchProgress, 0);

  // 14f. Police ETA consistency (POLICE_SAFE_ETA_TICKS === 3 matching 4-tick robbery ruin)
  assert.equal(POLICE_SAFE_ETA_TICKS, 3, 'POLICE_SAFE_ETA_TICKS must equal 3 ticks');
  const polLot = ownLots[5];
  assert.equal(applyPlayerAction(tState, { type: 'buildOnPlot', playerId: tp.id, plotId: polLot.id, buildingType: 'policeStation' }).ok, true);
  const nearCov = getSafetyCoverageForPlot(tState, tp.id, ownLots[4]);
  assert.equal(nearCov.hasPolice, true, 'Adjacent police station (ETA <= 3T) must provide hasPolice=true');

  console.log(
    `   PASS: CEO caps enforced (sell=${(maxedEnt.sellPriceBonus * 100).toFixed(0)}%, buy=${(maxedEnt.buyPriceDiscount * 100).toFixed(0)}%), all 7 techs/skills active, clone anti-bypass & Police ETA<=3T verified.`
  );
}

console.log('\n15) Auditing v1.5.1 Late-Game Warehouse Per-Resource Caps, Cloning 1:1, Save Migration & Mode Isolation...');
{
  const heavy = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, mode: 'endless', mapSize: 28, playerCount: 1, aiCount: 0, disastersEnabled: false },
    'LateGameCEO',
    'Empire Heavy SA',
    '#38bdf8'
  );
  const hp = heavy.players[0];
  hp.cash = 800_000_000;
  hp.corporationLevel = 5;
  hp.globalTech['ind_logistics'].status = 'done';
  hp.globalTech['log_maritime'].status = 'done';
  hp.globalTech['ind_metallurgy'].status = 'done';
  hp.globalTech['mod_water_works'].status = 'done';
  hp.globalTech['mod_grid'].status = 'done';
  heavy.speed = 1;

  // Zabezpiecz 105 działek i 52 budynki L1–L5
  const grassPlots = heavy.plots.filter((p) => p.terrain === 'grass' && p.purchasable && p.ownerId === null);
  const desertPlots = heavy.plots.filter((p) => p.terrain === 'desert' && p.purchasable && p.ownerId === null);
  const urbanPlots = heavy.plots.filter((p) => p.terrain === 'urban' && p.purchasable && p.ownerId === null);
  const coastalPlots = heavy.plots.filter((p) => p.terrain === 'coastal' && p.purchasable && p.ownerId === null);

  const claimPool = [...grassPlots.slice(0, 80), ...urbanPlots.slice(0, 15), ...desertPlots.slice(0, 10), ...coastalPlots.slice(0, 6)];
  assert.ok(claimPool.length >= 105, `Expected >= 105 plots in 28x28 map, got ${claimPool.length}`);
  for (const pl of claimPool.slice(0, 105)) {
    pl.ownerId = hp.id;
  }
  hp.ownedPlotCount = claimPool.slice(0, 105).length;

  // Sieć spójnych dróg od miasta przez działki przemysłowe (korytarz bez przerw na 6 obiektach bazowych)
  const coreLots = prepareRoadCorridor(heavy, hp, 7);
  const whPlots = [coreLots[0], coreLots[1]];
  const millPlot = coreLots[2];
  const solarPlot = coreLots[3];
  const sewagePlot = coreLots[4];
  const wastePlot = coreLots[5];
  const waterPlot = coreLots[6];
  waterPlot.terrain = 'coastal';
  waterPlot.hasWater = true;
  const wAdj15 = heavy.plots.find((p) => p.gridX === waterPlot.gridX + 1 && p.gridY === waterPlot.gridY);
  if (wAdj15) {
    wAdj15.terrain = 'water';
    wAdj15.building = null;
    wAdj15.hasRoad = false;
  }
  recalculateSpatialNetwork(heavy.plots);
  waterPlot.hasWater = true;

  for (const whP of whPlots) {
    const rWh = applyPlayerAction(heavy, { type: 'buildOnPlot', playerId: hp.id, plotId: whP.id, buildingType: 'warehouse' });
    assert.equal(rWh.ok, true, `Warehouse build failed: ${rWh.message}`);
  }
  const perResCap = getPlayerResourceStockCap(heavy, hp);
  assert.equal(perResCap, 500 + 600 * 2, `Expected 1700 per-resource cap with 2 warehouses, got ${perResCap}`);

  const rSolar = applyPlayerAction(heavy, { type: 'buildOnPlot', playerId: hp.id, plotId: solarPlot.id, buildingType: 'solarFarm' });
  assert.equal(rSolar.ok, true, `solarFarm failed: ${rSolar.message}`);
  const rWater = applyPlayerAction(heavy, { type: 'buildOnPlot', playerId: hp.id, plotId: waterPlot.id, buildingType: 'waterPlant' });
  assert.equal(rWater.ok, true, `waterPlant failed: ${rWater.message}`);
  const rSew = applyPlayerAction(heavy, { type: 'buildOnPlot', playerId: hp.id, plotId: sewagePlot.id, buildingType: 'sewagePlant' });
  assert.equal(rSew.ok, true, `sewagePlant failed: ${rSew.message}`);
  const rWaste = applyPlayerAction(heavy, { type: 'buildOnPlot', playerId: hp.id, plotId: wastePlot.id, buildingType: 'wasteIncinerator' });
  assert.equal(rWaste.ok, true, `wasteIncinerator failed: ${rWaste.message}`);
  const rMill = applyPlayerAction(heavy, { type: 'buildOnPlot', playerId: hp.id, plotId: millPlot.id, buildingType: 'steelMill' });
  assert.equal(rMill.ok, true, `steelMill failed: ${rMill.message}`);

  // Dodaj >= 52 budynków różnych typów (dopasowanych do terenu, bez zużywania stali)
  let builtTotal = heavy.plots.filter((p) => p.ownerId === hp.id && p.building).length;
  for (const op of claimPool) {
    if (builtTotal >= 52) break;
    if (op.building || op.hasRoad || op.terrain === 'water') continue;
    const bType: BuildingType =
      op.terrain === 'urban'
        ? 'apartmentBlock'
        : builtTotal % 4 === 0
          ? 'sewagePlant'
          : builtTotal % 4 === 1
            ? 'wasteIncinerator'
            : 'solarFarm';
    const bRes = applyPlayerAction(heavy, { type: 'buildOnPlot', playerId: hp.id, plotId: op.id, buildingType: bType });
    if (bRes.ok) {
      op.building!.visualTier = builtTotal % 5;
      builtTotal++;
    }
  }
  assert.ok(builtTotal >= 50, `Expected >= 50 buildings in late-game suite, got ${builtTotal}`);

  // 15a. Wstrzyknięcie ogromnych zapasów (18k Cu, 10.9k Li, 8.8k Oil, 0 Steel) + artefaktów starszej wersji save
  hp.warehouseStockpile = {
    copper: 18_000,
    lithium: 10_900,
    oil: 8_800,
    ironOre: 300,
    coal: 120,
    prefabs: 200,
  };
  hp.stockLocations = {
    [whPlots[0].id]: { copper: 18_000, lithium: 10_900, oil: 8_800, ironOre: 300, prefabs: 200, steel: 40 }, // steel:40 = ghost drift!
    nonexistent_plot_999: { ironOre: 50 }, // orphaned!
  };
  // Legacy budynek z osadzonym techTree bez unlockedTechIds
  const legacyBldgPlot = heavy.plots.find(
    (p) => p.ownerId === hp.id && p.building && BUILDING_DEFINITIONS[p.building.type].internalTechTree.length > 0
  )!;
  const legacyBldg = legacyBldgPlot.building!;
  const legacyFirstNode = BUILDING_DEFINITIONS[legacyBldg.type].internalTechTree[0];
  legacyBldg.unlockedTechIds = [];
  legacyBldg.techTree = [{ ...legacyFirstNode, status: 'done', progress: 100 }];

  migrateGameStateInPlace(heavy);
  assert.equal(legacyBldg.techTree, undefined, 'migrateGameStateInPlace must strip legacy techTree');
  assert.ok(legacyBldg.unlockedTechIds?.includes(legacyFirstNode.id), 'migrateGameStateInPlace must preserve done tech IDs');
  assert.equal(hp.stockLocations['nonexistent_plot_999'], undefined, 'Orphaned stockLocations must be purged on migration');
  assert.equal(getPlayerLocatedStockForResource(hp, 'steel'), 0, 'Ghost steel stockLocations drift must be reconciled to 0');
  assert.equal(getPlayerLocatedStockForResource(hp, 'coal'), 120, 'Unlocated coal must attach to an active delivery plot');

  // 15b. Niezależny limit per surowiec: kupno 20 t Stali MUSI zadziałać mimo 37 700+ innych surowców
  const buySteel = applyPlayerAction(heavy, { type: 'buyWarehouseStock', playerId: hp.id, resource: 'steel', amount: 20 });
  assert.equal(buySteel.ok, true, `Buying 20t Steel must succeed despite 18k Copper: ${buySteel.message}`);
  assert.equal(hp.warehouseStockpile.steel, 20);
  assert.equal(getPlayerUnifiedResourceStock(hp, 'steel'), 20);
  assert.equal(getPlayerLocatedStockForResource(hp, 'steel'), 20);

  // Próba kupna Miedzi powyżej własnego limitu (18 000 > 1 700) musi zwrócić czytelny błąd
  const buyCopper = applyPlayerAction(heavy, { type: 'buyWarehouseStock', playerId: hp.id, resource: 'copper', amount: 10 });
  assert.equal(buyCopper.ok, false, 'Buying Copper over per-resource cap must be rejected');
  assert.ok(Boolean(buyCopper.message && buyCopper.message.length > 10), 'Rejected warehouse buy must explain limit');

  // 15c. Huta Stali w trybie stockpileOutput musi produkować Stal do magazynu (bez storageFull!)
  const millB = millPlot.building!;
  millB.stockpileOutput = true;
  millB.workers = millB.maxWorkers;
  millB.workerSkill = 80;
  // Upewnij się że huta i magazyny mają sąsiedztwo drogowe (ustaw wspólną linię drogową jeśli trzeba)
  recalculateSpatialNetwork(heavy.plots);
  const steelBeforeProd = getPlayerUnifiedResourceStock(hp, 'steel');
  stepGameSimulation(heavy);
  stepGameSimulation(heavy);
  stepGameSimulation(heavy);
  const steelAfterProd = getPlayerUnifiedResourceStock(hp, 'steel');
  assert.ok(steelAfterProd > steelBeforeProd, `Steel Mill in stockpileOutput mode must store steel (${steelBeforeProd} -> ${steelAfterProd})`);
  assert.equal(millB.status.storageFull, false, 'Steel Mill storageFull must stay false when Copper is full');

  // 15d. Klonowanie 1:1 z nakładającymi się materiałami budowy i pierwszego ulepszenia (cargoPort: 18 build + 20 port_cranes)
  // Ustaw stal na 20.0 t oraz prefabrykaty na 40 t
  consumeRequiredResources({ requiredResources: { steel: steelAfterProd } }, hp);
  addPlotWarehouseStock(hp, whPlots[0].id, 'steel', 20);
  assert.equal(getPlayerUnifiedResourceStock(hp, 'steel'), 20);
  assert.equal(getPlayerLocatedStockForResource(hp, 'steel'), 20);

  const srcPortPlot = coastalPlots[1];
  const dstPortPlot = coastalPlots[2];
  srcPortPlot.ownerId = hp.id;
  dstPortPlot.ownerId = hp.id;
  srcPortPlot.hasRoad = true;
  dstPortPlot.hasRoad = true;
  const buildSrcPort = applyPlayerAction(heavy, { type: 'buildOnPlot', playerId: hp.id, plotId: srcPortPlot.id, buildingType: 'cargoPort' });
  assert.equal(buildSrcPort.ok, true, `cargoPort src build failed: ${buildSrcPort.message}`);
  // Przywróć dokładnie 20 t Stali na potrzeby klonowania (bo cargoPort ma też buildConstructionInputs.steel=18 i port_cranes=20!)
  const curSteelForClone = getPlayerUnifiedResourceStock(hp, 'steel');
  if (curSteelForClone < 20) addPlotWarehouseStock(hp, whPlots[0].id, 'steel', 20 - curSteelForClone);
  addPlotWarehouseStock(hp, whPlots[0].id, 'prefabs', 40);
  srcPortPlot.building!.unlockedTechIds = ['port_cranes'];

  const clonePortRes = cloneBuildingOnPlot(heavy, hp, dstPortPlot, srcPortPlot.building!, true);
  assert.equal(
    clonePortRes.ok,
    true,
    `cloneBuildingOnPlot MUST queue port_cranes when 20t Steel is reserved from construction inputs: ${clonePortRes.error}`
  );
  assert.equal(clonePortRes.building!.activeResearchId, 'port_cranes');
  assert.equal(clonePortRes.building!.activeResearchProgress, 0);
  // 20 t Stali zużyte równo w warehouseStockpile I stockLocations (0 dryfu!)
  assert.equal(hp.warehouseStockpile.steel ?? 0, 0);
  assert.equal(getPlayerLocatedStockForResource(hp, 'steel'), 0);

  // Przy 0 t Stali klonowanie tego samego portu z ulepszeniami musi zgłosić czytelny błąd
  const dstPortFail = coastalPlots[3];
  dstPortFail.ownerId = hp.id;
  dstPortFail.hasRoad = true;
  const cloneFailRes = cloneBuildingOnPlot(heavy, hp, dstPortFail, srcPortPlot.building!, true);
  assert.equal(cloneFailRes.ok, false, 'cloneBuildingOnPlot must fail when < 20t Steel available for upgrade');
  assert.ok(Boolean(cloneFailRes.error && cloneFailRes.error.length > 5));

  // 15e. Izolacja trybów (Endless / Sandbox nie przejmują restrykcji ranked_1h_autarky)
  applyPlayerAction(heavy, { type: 'setSpeed', playerId: hp.id, speed: 10 });
  assert.equal(heavy.speed, 10, 'Endless mode must allow 10x speed');
  applyPlayerAction(heavy, { type: 'setSpeed', playerId: hp.id, speed: 0 });
  millB.workers = Math.max(1, millB.maxWorkers - 2);
  const pausedHireEndless = applyPlayerAction(heavy, {
    type: 'hireWorkers',
    playerId: hp.id,
    buildingId: millB.id,
    count: 1,
  });
  assert.equal(pausedHireEndless.ok, true, `Endless mode must NOT inherit Ranked 1h Read-Only Pause: ${pausedHireEndless.message}`);

  console.log(
    `   PASS: Per-resource cap (${perResCap}/good), 37.7k+ legacy stock, migration cleanup, Steel Mill storage, 1:1 clone reserve & Endless isolation verified.`
  );
}

console.log('\n16) Auditing v1.5.2 Zero-Input Physics, +35% Emergency Import, Multi-Output Recycling & Supply-Demand Table...');
{
  const s16 = initializeSinglePlayerGame(
    { ...BASE_SETTINGS, mode: 'endless', mapSize: 24, playerCount: 2, aiCount: 1, disastersEnabled: false },
    'ProdAuditor',
    'Physics Chain SA',
    '#10b981'
  );
  const p16 = s16.players[0];
  const r16 = s16.players[1];
  p16.cash = 100_000_000;
  r16.cash = 50_000_000;
  p16.corporationLevel = 5;
  for (const key of Object.keys(p16.globalTech)) p16.globalTech[key].status = 'done';
  s16.speed = 1;

  const lots16 = prepareRoadCorridor(s16, p16, 11);
  const pwrL = lots16[0];
  const watL = lots16[1];
  const sewL = lots16[2];
  const hsL = lots16[3];
  const uniL = lots16[4];
  const rdL = lots16[5];
  const whL = lots16[6];
  const spaceL = lots16[7];
  const recL = lots16[8];
  const rivalL = lots16[9];

  pwrL.terrain = 'mountain';
  watL.terrain = 'coastal';
  watL.hasWater = true;
  const wAdj = s16.plots.find((pl) => pl.gridX === watL.gridX + 1 && pl.gridY === watL.gridY);
  if (wAdj) {
    wAdj.terrain = 'water';
    wAdj.building = null;
    wAdj.hasRoad = false;
  }
  hsL.terrain = 'grass';
  uniL.terrain = 'urban';
  rdL.terrain = 'urban';
  spaceL.terrain = 'desert';
  recL.terrain = 'grass';
  rivalL.ownerId = r16.id;
  recalculateSpatialNetwork(s16.plots);
  watL.hasWater = true;

  p16.warehouseStockpile = { steel: 200, prefabs: 200, electronics: 200, chemicals: 200, semiconductors: 100 };
  assert.equal(applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: pwrL.id, buildingType: 'geothermalPlant' }).ok, true);
  assert.equal(applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: watL.id, buildingType: 'waterPlant' }).ok, true);
  assert.equal(applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: sewL.id, buildingType: 'sewagePlant' }).ok, true);
  assert.equal(applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: hsL.id, buildingType: 'highSchool' }).ok, true);
  assert.equal(applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: uniL.id, buildingType: 'university' }).ok, true);
  assert.equal(applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: rdL.id, buildingType: 'rdLab' }).ok, true);
  assert.equal(applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: whL.id, buildingType: 'warehouse' }).ok, true);
  const rSpace = applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: spaceL.id, buildingType: 'spaceCenter' });
  assert.equal(rSpace.ok, true, `spaceCenter build failed: ${rSpace.message}`);
  const rRec = applyPlayerAction(s16, { type: 'buildOnPlot', playerId: p16.id, plotId: recL.id, buildingType: 'recyclingPlant' });
  assert.equal(rRec.ok, true, `recyclingPlant build failed: ${rRec.message}`);

  for (const pl of [pwrL, watL, sewL, hsL, uniL, rdL, whL, spaceL, recL]) {
    const b = pl.building!;
    b.workers = b.maxWorkers;
    b.workerSkill = 90;
    b.condition = 100;
  }

  const spaceB = spaceL.building!;
  const recB = recL.building!;
  assert.equal(spaceB.emergencyMarketImport, false, 'New factory must default to own-warehouses-only (emergencyMarketImport=false)');
  assert.equal(recB.stockpileOutput, true, 'New Recycling Plant must default to 100% own warehouse mode');

  const zeroSpaceBuffers = () => {
    spaceB.inputBuffers = {
      fuel: { stored: 0, max: 30, sourceMode: 'none' },
      electronics: { stored: 0, max: 20, sourceMode: 'none' },
      semiconductors: { stored: 0, max: 10, sourceMode: 'none' },
      rareMetals: { stored: 0, max: 10, sourceMode: 'none' },
    };
  };

  // 16a. Zero inputs on Space Center -> 0% efficiency, 0 revenue, 0 input cost, missingInputResources named!
  p16.warehouseStockpile = {};
  p16.stockLocations = {};
  zeroSpaceBuffers();
  stepGameSimulation(s16);
  assert.equal(spaceB.efficiency, 0, `Zero-input Space Center MUST halt at 0% efficiency, got ${spaceB.efficiency}%`);
  assert.equal(spaceB.revenue, 0, `Zero-input Space Center MUST yield 0 revenue, got ${spaceB.revenue}`);
  assert.equal(spaceB.costs.inputs, 0, `Zero-input Space Center with emergency import OFF must have 0 input cost, got ${spaceB.costs.inputs}`);
  assert.equal(spaceB.status.missingInputs, true, 'Zero-input Space Center must set missingInputs=true');
  assert.ok(
    spaceB.missingInputResources?.includes('fuel') &&
      spaceB.missingInputResources?.includes('semiconductors') &&
      spaceB.missingInputResources?.includes('electronics'),
    `missingInputResources must list fuel, electronics & semiconductors, got ${JSON.stringify(spaceB.missingInputResources)}`
  );
  assert.ok((spaceB.consumptionPerTick.fuel ?? 0) > 0 && (spaceB.consumptionPerTick.semiconductors ?? 0) > 0, 'Halted Space Center must still publish target demand for Supply & Demand table');

  // Partial input: ONLY semiconductors supplied (fuel=0) -> still 0% AND semiconductors MUST NOT be burned!
  p16.warehouseStockpile = {};
  p16.stockLocations = {};
  addPlotWarehouseStock(p16, whL.id, 'semiconductors', 50);
  zeroSpaceBuffers();
  stepGameSimulation(s16);
  assert.equal(spaceB.efficiency, 0, 'Missing 1 of 4 inputs must halt production at 0%');
  assert.equal(spaceB.revenue, 0, 'Missing 1 of 4 inputs must yield 0 revenue');
  const semiRemaining =
    getPlayerUnifiedResourceStock(p16, 'semiconductors') + (spaceB.inputBuffers?.semiconductors?.stored ?? 0);
  assert.ok(Math.abs(semiRemaining - 50) < 0.05, `Available semiconductors must not be wasted when fuel=0 (left=${semiRemaining})`);

  // Enable emergency market import (+35%) in Open SP -> runs at full efficiency AND deducts exact qty * price * 1.35!
  const toggleRes = applyPlayerAction(s16, { type: 'toggleEmergencyFuelImport', playerId: p16.id, buildingId: spaceB.id });
  assert.equal(toggleRes.ok, true, `toggleEmergencyFuelImport must work on factories too: ${toggleRes.message}`);
  assert.equal(spaceB.emergencyMarketImport, true);
  p16.warehouseStockpile = {};
  p16.stockLocations = {};
  zeroSpaceBuffers();
  // Zapewnij brak rzadkich metali z recyklingu na ten 1 tick (wyłącz tymczasowo recykling) aby wszystkie 4 wsady szły z awaryjnego importu
  recB.isActive = false;
  const pFuel = getResourcePrice(s16, 'fuel');
  const pElec = getResourcePrice(s16, 'electronics');
  const pSemi = getResourcePrice(s16, 'semiconductors');
  const pRare = getResourcePrice(s16, 'rareMetals');
  p16.cash = 50_000_000;
  stepGameSimulation(s16);
  assert.ok(spaceB.efficiency >= 95, `Emergency import ON with cash must restore Space Center efficiency (got ${spaceB.efficiency}%)`);
  assert.ok(spaceB.revenue > 0, 'Emergency import ON must restore revenue');
  const expectedEmergencyCost = Math.round(
    ((spaceB.consumptionPerTick.fuel ?? 0) * pFuel +
      (spaceB.consumptionPerTick.electronics ?? 0) * pElec +
      (spaceB.consumptionPerTick.semiconductors ?? 0) * pSemi +
      (spaceB.consumptionPerTick.rareMetals ?? 0) * pRare) *
      1.35
  );
  assert.ok(
    Math.abs(spaceB.costs.inputs - expectedEmergencyCost) <= 50,
    `Emergency import cost in inspector (${spaceB.costs.inputs}) MUST match exact sum(qty*price*1.35) (${expectedEmergencyCost})`
  );

  // Broke player with emergency import ON -> MUST halt at 0% (no free overdraft production!)
  p16.cash = 100;
  p16.warehouseStockpile = {};
  p16.stockLocations = {};
  zeroSpaceBuffers();
  stepGameSimulation(s16);
  assert.equal(spaceB.efficiency, 0, `Broke player must halt at 0% even with emergency import ON (got ${spaceB.efficiency}%)`);
  assert.equal(spaceB.revenue, 0, 'Broke player must earn 0 revenue');
  assert.equal(spaceB.costs.inputs, 0, 'Broke player must not incur overdraft emergency import cost');

  // Closed Economy (mp_fast) with rich player & emergency import ON -> MUST halt at 0%!
  s16.settings.mode = 'mp_fast';
  p16.cash = 50_000_000;
  p16.warehouseStockpile = {};
  p16.stockLocations = {};
  zeroSpaceBuffers();
  stepGameSimulation(s16);
  assert.equal(spaceB.efficiency, 0, 'Closed MP economy must halt at 0% even if emergencyMarketImport=true');
  assert.equal(spaceB.revenue, 0, 'Closed MP economy with 0 inputs must yield 0 revenue');
  s16.settings.mode = 'endless';
  spaceB.emergencyMarketImport = false;
  recB.isActive = true;

  // 16b. Multi-output Recycling Plant: all 4 metals delivered, 0 zl phantom revenue in 100% own use, cap respected & overflow exported
  // Najpierw sprawdź czysty przepływ do magazynu (bez Space Center pobierającego rareMetals do swojego bufora)
  spaceB.isActive = false;
  p16.warehouseStockpile = {};
  p16.stockLocations = {};
  const cap16 = getPlayerResourceStockCap(s16, p16);
  assert.equal(cap16, 1100, `Expected 1100 per-resource cap with 1 warehouse, got ${cap16}`);
  stepGameSimulation(s16);
  stepGameSimulation(s16);
  const recSteel = getPlayerUnifiedResourceStock(p16, 'steel');
  const recCopper = getPlayerUnifiedResourceStock(p16, 'copper');
  const recRare = getPlayerUnifiedResourceStock(p16, 'rareMetals');
  const recLithium = getPlayerUnifiedResourceStock(p16, 'lithium');
  assert.ok(recSteel > 5, `Recycling must deliver steel to warehouse, got ${recSteel}`);
  assert.ok(recCopper > 2, `Recycling must deliver copper to warehouse, got ${recCopper}`);
  assert.ok(recRare > 1, `Recycling must deliver rareMetals to warehouse, got ${recRare}`);
  assert.ok(recLithium > 1, `Recycling must deliver lithium to warehouse, got ${recLithium}`);
  assert.equal(recB.revenue, 0, `Recycling Plant in 100% own-use mode MUST have 0 zl market revenue (got ${recB.revenue})`);
  assert.equal(recB.status.storageFull, false, 'Recycling Plant under cap must have storageFull=false');

  // Re-aktywuj Space Center i sprawdź, że recyklowane rareMetals trafiają fizycznie do bufora wsadu fabryki (0 zaginionych kg)
  spaceB.isActive = true;
  zeroSpaceBuffers();
  stepGameSimulation(s16);
  assert.ok(
    (spaceB.inputBuffers?.rareMetals?.stored ?? 0) > 0.5,
    `Recycled rareMetals must feed Space Center input buffer automatically (got ${spaceB.inputBuffers?.rareMetals?.stored ?? 0})`
  );

  // Legacy excess (85 941 t Copper > 1 100 cap) in Open SP auto-exports smoothly while Steel still accumulates
  addPlotWarehouseStock(p16, whL.id, 'copper', 85_941);
  const steelBeforeOverflow = getPlayerUnifiedResourceStock(p16, 'steel');
  stepGameSimulation(s16);
  const copperAfter1t = getPlayerUnifiedResourceStock(p16, 'copper');
  const steelAfter1t = getPlayerUnifiedResourceStock(p16, 'steel');
  assert.ok(copperAfter1t < 80_000, `Open SP must auto-export legacy over-cap Copper (got ${copperAfter1t})`);
  assert.ok((p16.lastTickRevenueByCategory['Nadwyżki Magazynowe'] ?? 0) > 0, 'Auto-exported overflow must credit real P&L revenue');
  assert.ok(steelAfter1t > steelBeforeOverflow, 'Over-cap Copper must NEVER block Steel intake from Recycling');
  for (let i = 0; i < 16; i++) stepGameSimulation(s16);
  assert.ok(
    getPlayerUnifiedResourceStock(p16, 'copper') <= cap16 + 0.1,
    `Legacy Copper overflow must converge to per-resource cap (${cap16}), got ${getPlayerUnifiedResourceStock(p16, 'copper')}`
  );

  // Closed Economy cap protection: Recycling at copper cap MUST NOT breach cap or invent cash
  s16.settings.mode = 'mp_fast';
  s16.activeEvents = [];
  for (const pl of [pwrL, watL, sewL, whL, recL]) {
    const b = pl.building!;
    b.activeHazard = null;
    b.strikeTicks = 0;
    b.condition = 100;
    b.damagePercent = 0;
    b.status.onFire = false;
    b.status.hazmatIncident = false;
    b.status.breakdown = false;
  }
  const curCu = getPlayerUnifiedResourceStock(p16, 'copper');
  if (curCu < cap16) addPlotWarehouseStock(p16, whL.id, 'copper', cap16 - curCu);
  const steelBeforeClosedRec = getPlayerUnifiedResourceStock(p16, 'steel');
  stepGameSimulation(s16);
  assert.ok(
    getPlayerUnifiedResourceStock(p16, 'copper') <= cap16 + 0.05,
    `Closed Economy Recycling MUST respect per-resource cap (${cap16}), got ${getPlayerUnifiedResourceStock(p16, 'copper')}`
  );
  assert.equal(recB.revenue, 0, 'Closed Economy Recycling at cap must NOT invent NPC revenue');
  assert.equal(recB.status.storageFull, true, 'Recycling at copper cap must set storageFull=true');
  assert.ok(
    getPlayerUnifiedResourceStock(p16, 'steel') > steelBeforeClosedRec,
    'Closed Economy Recycling must still deliver non-full metals (Steel) even when Copper is full'
  );
  s16.settings.mode = 'endless';

  // 16c. Supply & Demand table accuracy (own production incl. recycling, factory demand, B2B net, deficit & depletion countdown)
  addPlotWarehouseStock(r16, rivalL.id, 'fuel', 500);
  const b2bFuel = proposeB2BContract(s16, r16, p16.id, 'fuel', 2, 300, 20, true, { kind: 'standing' });
  assert.equal(b2bFuel.ok, true);
  if (b2bFuel.contract) b2bFuel.contract.status = 'active';
  p16.warehouseStockpile.fuel = 50;
  p16.warehouseStockpile.semiconductors = 0;
  if (p16.stockLocations) {
    for (const loc of Object.values(p16.stockLocations)) {
      delete loc.fuel;
      delete loc.semiconductors;
    }
  }
  const sdTable = computeResourceSupplyDemandTable(s16, p16);
  assert.equal(sdTable.some((r) => r.resource === 'electricity' || r.resource === 'water'), false, 'Supply & Demand warehouse table must exclude non-storable grid utilities (electricity/water)');
  const sdSteel = sdTable.find((r) => r.resource === 'steel');
  const sdSemi = sdTable.find((r) => r.resource === 'semiconductors');
  const sdFuel = sdTable.find((r) => r.resource === 'fuel');
  assert.ok(sdSteel && sdSteel.producedTotal > 0 && sdSteel.recyclingProducers >= 1 && sdSteel.individualStockpileProducers >= 1, 'SD table must aggregate Recycling steel production & stockpile badge');
  assert.ok(sdSemi && sdSemi.isDeficit && sdSemi.consumedByFactories > 0 && sdSemi.depletionTicks === 0, 'SD table must flag 0-stock semiconductors deficit with 0 depletion ticks');
  assert.ok(
    sdFuel && sdFuel.isDeficit && sdFuel.b2bImport === 2 && sdFuel.b2bNet === 2 && (sdFuel.depletionTicks ?? 0) > 0,
    `SD table must combine B2B +2/T fuel import with Space Center demand & compute depletionTicks (got ${JSON.stringify(sdFuel)})`
  );

  console.log(
    `   PASS: Zero-input 0%/0zl, exact +35% emergency cost (${expectedEmergencyCost} zl), 4-metal Recycling (0 zl own-use), 85.9k->${cap16}t auto-export & Supply-Demand table verified.`
  );
}

console.log('\n=== SUMMARY ROI TABLE BY TIER ===');
for (const row of roiReport.sort((a, b) => a.level - b.level || a.roi - b.roi)) {
  console.log(
    `L${row.level} ${row.type.padEnd(22)} cost=${String(row.cost).padStart(9)} net=${String(row.net).padStart(7)} payback=${row.roi}t`
  );
}
console.log('\nALL v1.5 OPEN BETA HARDENING, RANKED 1H & BALANCE AUDIT CHECKS PASSED SUCCESSFULLY!');
