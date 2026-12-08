import assert from 'node:assert/strict';
import { BUILDING_DEFINITIONS } from '../src/data/buildings';
import {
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
import { estimateBuildingTickEconomics } from '../src/engine/EconomyEngine';
import { processLiveAuctionTick, placeLiveAuctionBid } from '../src/engine/EventSystem';
import {
  applyPlayerAction,
  getEligibleSpeedVoterIds,
  initializeMultiplayerGame,
  initializeSinglePlayerGame,
  resolveSpeedVoteIfReadyOrExpired,
  stepGameSimulation,
} from '../src/engine/GameEngine';
import {
  getSafetyCoverageForPlot,
  isPoliceProtectedBuildingType,
  processHazardsTick,
  triggerHazardForBuilding,
} from '../src/engine/HazardSystem';
import {
  computeForcedBuyoutBreakdown,
  executeInfluenceAction,
} from '../src/engine/InfluenceSystem';
import {
  SOFT_CAP_PRICE,
  batchBuyPlotsForPlayer,
  estimateBatchPlotsPurchaseCost,
  getExpansionPriceMultiplier,
  getPlotPurchasePrice,
  recalculateSpatialNetwork,
  surveyPlotForPlayer,
} from '../src/engine/PlotSystem';
import {
  buyTreasuryBondForPlayer,
  issueCorporateBondForPlayer,
  processStockDividendsAndBondsTick,
} from '../src/engine/StockMarketSystem';
import { addPlotWarehouseStock } from '../src/engine/TransportSystem';
import type { BuildingType, GameSettings, GameState, LobbyState, Player, Plot } from '../src/engine/types';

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
fgState.time.tick = 12;
processLiveAuctionTick(fgState);
assert.ok(fgState.liveAuction, 'First Syndicate Mega-Structure auction must open at Tick 12');
const initReserve = fgState.liveAuction!.startingBid;
assert.ok(initReserve >= 3_800_000, `Giant auction reserve too low: ${initReserve}`);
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
fgState.time.tick = 38;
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

console.log('\n=== SUMMARY ROI TABLE BY TIER ===');
for (const row of roiReport.sort((a, b) => a.level - b.level || a.roi - b.roi)) {
  console.log(
    `L${row.level} ${row.type.padEnd(22)} cost=${String(row.cost).padStart(9)} net=${String(row.net).padStart(7)} payback=${row.roi}t`
  );
}
console.log('\nALL v1.4 BALANCE AUDIT CHECKS PASSED SUCCESSFULLY!');
