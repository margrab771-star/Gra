import { GAME_CONFIG, GOVERNMENT_CONFIGS, TOLL_RATE_CONFIG } from '../config/gameConfig';
import { getArchetypeDefinition } from '../data/archetypes';
import { BUILDING_DEFINITIONS } from '../data/buildings';
import { getCurrentLanguage } from '../i18n';
import { localizeTollRate } from '../i18n/dataTranslations';
import { formatMoney } from '../utils/formatters';
import { hasBuildingTechDone } from './buildingTechUtils';
import { getPlayerCoalition } from './CoalitionSystem';
import { getPlayerEntrepreneurModifiers } from './EconomyEngine';
import { refreshBuildingsRoadStatus } from './TransportSystem';
import type {
  GameState,
  Player,
  Plot,
  PlotOffer,
  ResourceDeposit,
  ResourceType,
  TerrainType,
  TollRate,
} from './types';

function hash2D(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function generateMap(
  size: number,
  seed = Math.floor(Math.random() * 10000),
  opts?: { goldRush?: boolean; playerCount?: number }
): Plot[] {
  const goldRush = Boolean(opts?.goldRush);
  const playerCount = opts?.playerCount ?? 2;
  const crowdedBonus = playerCount >= 6 ? 0.08 : 0;
  const plots: Plot[] = [];
  const center = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const elevation =
        smoothNoise(x * 0.16, y * 0.16, seed) * 0.7 +
        smoothNoise(x * 0.35, y * 0.35, seed + 17) * 0.3;
      const moisture = smoothNoise(x * 0.18, y * 0.18, seed + 43);

      const riverCurve = Math.sin(x * 0.25 + seed * 0.05) * 2.5 + size * 0.72;
      const distToRiver = Math.abs(y - riverCurve);
      const distFromCenter = Math.hypot(x - center, y - center);

      let terrain: TerrainType = 'grass';
      if (distToRiver < 1.25 || (x === size - 1 && y > size * 0.4)) {
        terrain = 'water';
      } else if (distToRiver < 2.4) {
        terrain = 'coastal';
      } else if (distFromCenter < size * 0.17) {
        terrain = 'urban';
      } else if (elevation > 0.72) {
        terrain = 'mountain';
      } else if (moisture < 0.3 && elevation < 0.65) {
        terrain = 'desert';
      } else if (moisture > 0.56 && elevation > 0.38) {
        terrain = 'forest';
      }

      // Wszystkie złoża na mapie są domyślnie w 100% ukryte — odkrycie wymaga Badania Geologicznego!
      const deposits: ResourceDeposit[] = [];
      const rRoll = hash2D(x, y, seed + 91);
      const rRoll2 = hash2D(x, y, seed + 151);

      if (terrain === 'mountain') {
        if (rRoll > 0.38) {
          const depType: ResourceType =
            rRoll > 0.76 ? 'ironOre' : rRoll > 0.56 ? 'copper' : 'coal';
          deposits.push({
            type: depType,
            amount: Math.round(4500 + rRoll * 6000),
            richness: Number((0.9 + rRoll * 0.6).toFixed(2)),
            discovered: false,
          });
        }
        if (rRoll2 > (goldRush ? 0.34 : 0.8 - crowdedBonus)) {
          deposits.push({
            type: rRoll2 > (goldRush ? 0.78 : 0.9 - crowdedBonus * 0.5) ? 'uranium' : 'gold',
            amount: goldRush ? 4600 : 2600,
            richness: goldRush ? 1.65 : 1.25,
            discovered: false,
          });
        }
        if (hash2D(x, y, seed + 177) > 0.78 - crowdedBonus) {
          deposits.push({
            type: 'rareMetals',
            amount: 2800,
            richness: 1.2,
            discovered: false,
          });
        }
        if (hash2D(x, y, seed + 241) > (goldRush ? 0.44 : 0.87 - crowdedBonus * 0.75)) {
          deposits.push({
            type: 'diamonds',
            amount: Math.round((goldRush ? 2100 : 900) + rRoll2 * 1300),
            richness: goldRush ? 1.6 : 1.15,
            discovered: false,
          });
        }
      } else if (terrain === 'desert') {
        if (rRoll > 0.46) {
          deposits.push({
            type: rRoll > 0.7 ? 'oil' : 'copper',
            amount: Math.round(5000 + rRoll * 7000),
            richness: Number((0.95 + rRoll * 0.55).toFixed(2)),
            discovered: false,
          });
        }
        if (hash2D(x, y, seed + 205) > (goldRush ? 0.42 : 0.82 - crowdedBonus)) {
          deposits.push({
            type: rRoll2 > (goldRush ? 0.28 : 0.5 - crowdedBonus * 0.5) ? 'gold' : 'uranium',
            amount: goldRush ? 4000 : 2300,
            richness: goldRush ? 1.55 : 1.18,
            discovered: false,
          });
        }
        if (hash2D(x, y, seed + 263) > (goldRush ? 0.62 : 0.77 - crowdedBonus * 0.75)) {
          deposits.push({
            type: 'lithium',
            amount: Math.round((goldRush ? 3000 : 2400) + rRoll * 2600),
            richness: goldRush ? 1.35 : 1.22,
            discovered: false,
          });
        }
      } else if (terrain === 'grass' || terrain === 'forest') {
        if (rRoll > 0.74 - crowdedBonus * 0.5) {
          const types: ResourceType[] = ['coal', 'ironOre', 'copper', 'oil', 'rareMetals', 'lithium'];
          const chosen = types[Math.floor(hash2D(x, y, seed + 303) * types.length)];
          deposits.push({
            type: chosen,
            amount: chosen === 'lithium' ? 2800 : 4200,
            richness: 1.08,
            discovered: false,
          });
        }
        if (goldRush && hash2D(x, y, seed + 331) > 0.76) {
          deposits.push({
            type: 'gold',
            amount: 3100,
            richness: 1.42,
            discovered: false,
          });
        }
        if (terrain === 'forest' && hash2D(x, y, seed + 319) > (goldRush ? 0.62 : 0.91 - crowdedBonus * 0.75)) {
          deposits.push({
            type: 'diamonds',
            amount: goldRush ? 1950 : 1050,
            richness: goldRush ? 1.48 : 1.1,
            discovered: false,
          });
        }
      } else if (terrain === 'coastal') {
        if (rRoll > 0.76) {
          deposits.push({
            type: 'oil',
            amount: 4500,
            richness: 1.15,
            discovered: false,
          });
        }
        if (hash2D(x, y, seed + 347) > 0.84 - crowdedBonus * 0.75) {
          deposits.push({
            type: 'lithium',
            amount: 2400,
            richness: 1.15,
            discovered: false,
          });
        }
      }

      const baseAttr =
        terrain === 'coastal'
          ? 82
          : terrain === 'urban'
            ? 78
            : terrain === 'forest'
              ? 68
              : terrain === 'grass'
                ? 55
                : terrain === 'mountain'
                  ? 42
                  : terrain === 'desert'
                    ? 28
                    : 50;

      const basePrice =
        terrain === 'water'
          ? 0
          : terrain === 'urban'
            ? 88_000
            : terrain === 'coastal'
              ? 74_000
              : terrain === 'mountain'
                ? 55_000
                : terrain === 'desert'
                  ? 42_000
                  : 48_000;

      plots.push({
        id: `plot_${x}_${y}`,
        gridX: x,
        gridY: y,
        terrain,
        ownerId: null,
        basePrice,
        price: basePrice,
        deposits,
        surveyed: false,
        surveyedBy: {},
        building: null,
        hasRoad: false,
        roadType: 'none',
        tollRate: 'free',
        roadBlocked: false,
        blockedPlayers: [],
        tollRevenueTotal: 0,
        hasElectricity: terrain === 'urban',
        hasWater: terrain === 'coastal' || terrain === 'urban',
        attractiveness: baseAttr,
        neighborPenalty: 0,
        attractionBonus: 0,
        crimeScore: terrain === 'urban' ? 12 : 4,
        purchasable: terrain !== 'water',
        distanceToRoad: terrain === 'urban' ? 0 : 4,
      });
    }
  }

  recalculateSpatialNetwork(plots);
  return plots;
}

export function hasPlayerSurveyedPlot(plot: Plot, playerId: string): boolean {
  return Boolean(plot.surveyedBy?.[playerId]);
}

export function isPlotBuildingVisibleToViewer(
  plot: Plot,
  viewerId: string,
  viewerPlayer?: Player,
  state?: GameState
): boolean {
  if (!plot.building) return true;
  if (!state?.settings.mutators?.fogOfWar) return true;
  if (plot.building.ownerId === viewerId) return true;
  if (viewerPlayer?.revealedFogPlots?.[plot.id]) return true;
  if (viewerPlayer?.spiedPlayers?.[plot.building.ownerId]) return true;
  if (state) {
    const col = getPlayerCoalition(state, viewerId);
    if (col && col.memberIds.includes(plot.building.ownerId)) return true;
  }
  return false;
}

export function revealFogPlotForPlayer(
  state: GameState,
  player: Player,
  plot: Plot
): { ok: boolean; error?: string; revealedCount: number } {
  const en = getCurrentLanguage() === 'en';
  const hasIntel = state.plots.some(
    (p) =>
      p.ownerId === player.id &&
      p.building?.type === 'intelligenceCenter' &&
      p.building.isActive &&
      !p.building.destroyedRuins
  );
  const cost = hasIntel ? 15_000 : 35_000;
  if (player.cash < cost) {
    return {
      ok: false,
      revealedCount: 0,
      error: en
        ? `Intelligence report costs ${formatMoney(cost)}.`
        : `Raport wywiadowczy kosztuje ${formatMoney(cost)}.`,
    };
  }
  player.cash -= cost;
  player.revealedFogPlots = player.revealedFogPlots ?? {};
  let revealedCount = 0;
  for (const p of state.plots) {
    if (Math.hypot(p.gridX - plot.gridX, p.gridY - plot.gridY) <= 1.5) {
      if (!player.revealedFogPlots[p.id]) {
        player.revealedFogPlots[p.id] = true;
        revealedCount++;
      }
    }
  }
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  return { ok: true, revealedCount };
}

export function hasPlayerDiscoveredPlot(
  plot: Plot,
  viewerId: string,
  viewerPlayer?: Player,
  state?: GameState
): boolean {
  if (hasPlayerSurveyedPlot(plot, viewerId)) return true;
  if (plot.building && plot.building.category === 'mining' && !plot.building.destroyedRuins) return true;
  if (plot.ownerId && viewerPlayer?.spiedPlayers?.[plot.ownerId]) return true;
  if (state) {
    const col = getPlayerCoalition(state, viewerId);
    if (col?.shareGeology) {
      for (const allyId of col.memberIds) {
        if (allyId !== viewerId && hasPlayerSurveyedPlot(plot, allyId)) return true;
      }
    }
  }
  return false;
}

export function recalculateSpatialNetwork(plots: Plot[]): void {
  const n = plots.length;
  const size = Math.round(Math.sqrt(n));
  const totalCells = size * size;
  const waterTerrainGrid = new Uint8Array(totalCells);
  const roadDist = new Int16Array(totalCells);
  roadDist.fill(99);
  const bfsQueue = new Int32Array(totalCells);
  let qHead = 0;
  let qTail = 0;

  const powerGenerators: Plot[] = [];
  const waterPlantSources: Plot[] = [];
  const heavyIndustry: {
    plot: Plot;
    baseWeight: number;
    factor: number;
  }[] = [];
  const attractions: Plot[] = [];
  const parks: Plot[] = [];
  const casinos: Plot[] = [];
  let policePatrolReduction = 0;
  const devBoosters: Plot[] = [];

  for (let i = 0; i < n; i++) {
    const p = plots[i];
    if (p.gridX >= 0 && p.gridX < size && p.gridY >= 0 && p.gridY < size) {
      const idx = p.gridY * size + p.gridX;
      if (p.terrain === 'water' || p.terrain === 'coastal') {
        waterTerrainGrid[idx] = 1;
      }
      if (p.hasRoad) {
        roadDist[idx] = 0;
        bfsQueue[qTail++] = idx;
      }
    }

    const b = p.building;
    if (!b || b.destroyedRuins) continue;

    if (
      b.category === 'real_estate' ||
      b.category === 'attractions' ||
      b.category === 'education'
    ) {
      devBoosters.push(p);
    }

    if (!b.isActive) continue;

    if (
      b.category === 'energy' ||
      b.type === 'copperCablePlant' ||
      b.type === 'wasteIncinerator' ||
      b.type === 'plasmaGasificationPlant'
    ) {
      powerGenerators.push(p);
    }
    if (
      b.type === 'waterPlant' ||
      b.type === 'waterTreatmentPlant' ||
      b.type === 'desalinationPlant' ||
      b.type === 'bioSewagePlant' ||
      b.type === 'closedLoopSewagePlant'
    ) {
      waterPlantSources.push(p);
    }
    if (
      (b.category === 'mining' &&
        b.type !== 'waterPlant' &&
        b.type !== 'waterTreatmentPlant' &&
        b.type !== 'desalinationPlant') ||
      b.type === 'oilRefinery' ||
      b.type === 'steelMill' ||
      b.type === 'chemicalPlant' ||
      b.type === 'coalPowerPlant' ||
      b.type === 'gasPowerPlant' ||
      b.type === 'wasteIncinerator' ||
      b.type === 'wasteLandfill' ||
      b.type === 'uraniumEnrichment' ||
      b.type === 'batteryFactory'
    ) {
      const hasCleanFilter = hasBuildingTechDone(b, (tn) => Boolean(tn.effects.cleanFilter));
      const hazmatLeak =
        b.activeHazard &&
        (b.activeHazard.kind === 'chemical_leak' || b.activeHazard.kind === 'radiation') &&
        !b.activeHazard.contained;
      const baseWeight = b.type === 'wasteLandfill' ? 5.5 : 10;
      const factor = hazmatLeak ? 1.8 : hasCleanFilter ? 0.2 : 1.0;
      heavyIndustry.push({ plot: p, baseWeight, factor });
    }
    if (
      b.type === 'amusementPark' ||
      b.type === 'culturalCenter' ||
      b.type === 'marinaPromenade' ||
      b.type === 'casino' ||
      b.type === 'cityPark' ||
      b.type === 'monumentFountain' ||
      b.type === 'monumentObelisk' ||
      b.type === 'monumentHelipad' ||
      b.type === 'monumentFounder' ||
      b.type === 'season1DominionSpire' ||
      b.type === 'arenaStadium' ||
      b.type === 'gastronomyBoulevard'
    ) {
      attractions.push(p);
    }
    if (
      b.type === 'cityPark' ||
      b.type === 'monumentFountain' ||
      b.type === 'monumentObelisk' ||
      b.type === 'monumentHelipad' ||
      b.type === 'monumentFounder' ||
      b.type === 'season1DominionSpire'
    ) {
      parks.push(p);
    }
    if (b.type === 'casino') {
      casinos.push(p);
    }
    if (b.type === 'policeStation' || b.type === 'militaryBase') {
      const fleet = b.fleetSize ?? 2;
      const patrolFactor = Math.min(45, fleet * 10);
      policePatrolReduction += Math.round(patrolFactor * 0.7);
    }
  }

  const hasAnyRoad = qTail > 0;
  while (qHead < qTail) {
    const cur = bfsQueue[qHead++];
    const nextDist = roadDist[cur] + 1;
    const cx = cur % size;
    const cy = (cur - cx) / size;
    if (cx > 0 && roadDist[cur - 1] > nextDist) {
      roadDist[cur - 1] = nextDist;
      bfsQueue[qTail++] = cur - 1;
    }
    if (cx + 1 < size && roadDist[cur + 1] > nextDist) {
      roadDist[cur + 1] = nextDist;
      bfsQueue[qTail++] = cur + 1;
    }
    if (cy > 0 && roadDist[cur - size] > nextDist) {
      roadDist[cur - size] = nextDist;
      bfsQueue[qTail++] = cur - size;
    }
    if (cy + 1 < size && roadDist[cur + size] > nextDist) {
      roadDist[cur + size] = nextDist;
      bfsQueue[qTail++] = cur + size;
    }
  }

  for (let i = 0; i < n; i++) {
    const plot = plots[i];
    const px = plot.gridX;
    const py = plot.gridY;

    if (plot.hasRoad || plot.terrain === 'urban') {
      plot.distanceToRoad = 0;
    } else if (hasAnyRoad && px >= 0 && px < size && py >= 0 && py < size) {
      plot.distanceToRoad = roadDist[py * size + px];
    } else {
      plot.distanceToRoad = 5;
    }

    let hasPower = plot.terrain === 'urban';
    if (!hasPower) {
      for (let j = 0; j < powerGenerators.length; j++) {
        const gp = powerGenerators[j];
        const range = gp.building?.type === 'nuclearPowerPlant' ? 16 : 9;
        const dx = gp.gridX - px;
        if (dx > range || dx < -range) continue;
        const dy = gp.gridY - py;
        if (dy > range || dy < -range) continue;
        if (dx * dx + dy * dy <= range * range) {
          hasPower = true;
          break;
        }
      }
    }
    plot.hasElectricity = hasPower;

    let hasWater = plot.terrain === 'urban' || plot.terrain === 'coastal';
    if (!hasWater) {
      for (let j = 0; j < waterPlantSources.length; j++) {
        const wp = waterPlantSources[j];
        const wType = wp.building?.type;
        const range =
          wType === 'desalinationPlant'
            ? 22
            : wType === 'waterTreatmentPlant'
              ? 16
              : wType === 'waterPlant'
                ? 11
                : 4;
        const dx = wp.gridX - px;
        if (dx > range || dx < -range) continue;
        const dy = wp.gridY - py;
        if (dy > range || dy < -range) continue;
        if (dx * dx + dy * dy <= range * range) {
          hasWater = true;
          break;
        }
      }
    }
    if (!hasWater) {
      const y0 = Math.max(0, py - 4);
      const y1 = Math.min(size - 1, py + 4);
      const x0 = Math.max(0, px - 4);
      const x1 = Math.min(size - 1, px + 4);
      outerWater: for (let wy = y0; wy <= y1; wy++) {
        const dySq = (wy - py) * (wy - py);
        const rowOff = wy * size;
        for (let wx = x0; wx <= x1; wx++) {
          if (waterTerrainGrid[rowOff + wx] === 1 && (wx - px) * (wx - px) + dySq <= 16) {
            hasWater = true;
            break outerWater;
          }
        }
      }
    }
    plot.hasWater = hasWater;

    let penalty = 0;
    for (let j = 0; j < heavyIndustry.length; j++) {
      const hi = heavyIndustry[j];
      if (hi.plot.id === plot.id) continue;
      const dx = hi.plot.gridX - px;
      if (dx > 3 || dx < -3) continue;
      const dy = hi.plot.gridY - py;
      if (dy > 3 || dy < -3) continue;
      const d = Math.hypot(dx, dy);
      if (d <= 3.6) {
        penalty += Math.round((4.0 - d) * hi.baseWeight * hi.factor);
      }
    }
    let parkMitigation = 0;
    for (let j = 0; j < parks.length; j++) {
      const pk = parks[j];
      const dx = pk.gridX - px;
      if (dx > 2 || dx < -2) continue;
      const dy = pk.gridY - py;
      if (dy > 2 || dy < -2) continue;
      if (dx * dx + dy * dy <= 6.76) parkMitigation += 0.35;
    }
    plot.neighborPenalty = Math.min(75, Math.round(penalty * Math.max(0.35, 1 - parkMitigation)));

    let attrBonus = 0;
    for (let j = 0; j < attractions.length; j++) {
      const ap = attractions[j];
      if (ap.id === plot.id) continue;
      const dx = ap.gridX - px;
      if (dx > 4 || dx < -4) continue;
      const dy = ap.gridY - py;
      if (dy > 4 || dy < -4) continue;
      const d = Math.hypot(dx, dy);
      if (d <= 4.2) {
        attrBonus += Math.round((4.5 - d) * 7);
      }
    }
    plot.attractionBonus = Math.min(35, attrBonus);

    // Przestępczość lokalna (Kasyna / duże centra vs Policja)
    let crime = plot.terrain === 'urban' ? 14 : 5;
    for (let j = 0; j < casinos.length; j++) {
      const cp = casinos[j];
      const dx = cp.gridX - px;
      if (dx > 6 || dx < -6) continue;
      const dy = cp.gridY - py;
      if (dy > 6 || dy < -6) continue;
      const d = Math.hypot(dx, dy);
      if (d <= 6) {
        crime += Math.round((6.5 - d) * 9);
      }
    }
    if (
      plot.building &&
      (plot.building.type === 'jewelryWorkshop' ||
        plot.building.type === 'jewelryLuxury' ||
        plot.building.type === 'investmentBank' ||
        plot.building.type === 'shoppingMall')
    ) {
      crime += 15;
    }
    if (policePatrolReduction > 0) {
      crime = Math.max(0, crime - policePatrolReduction);
    }
    plot.crimeScore = Math.max(0, Math.min(100, crime));

    const baseAttr =
      plot.terrain === 'coastal'
        ? 84
        : plot.terrain === 'urban'
          ? 78
          : plot.terrain === 'forest'
            ? 68
            : plot.terrain === 'grass'
              ? 56
              : plot.terrain === 'mountain'
                ? 42
                : plot.terrain === 'desert'
                  ? 28
                  : 50;

    let devBoost = 0;
    for (let j = 0; j < devBoosters.length; j++) {
      const p2 = devBoosters[j];
      if (p2.id === plot.id) continue;
      const dx = p2.gridX - px;
      if (dx > 3 || dx < -3) continue;
      const dy = p2.gridY - py;
      if (dy > 3 || dy < -3) continue;
      if (dx * dx + dy * dy <= 12.25) devBoost += 6;
    }

    const radPenalty = (plot.irradiatedTicks ?? 0) > 0 ? 50 : 0;
    plot.attractiveness = Math.max(
      5,
      Math.min(
        100,
        baseAttr + Math.min(20, devBoost) + Math.round(plot.attractionBonus * 0.6) - plot.neighborPenalty - radPenalty
      )
    );

    if (plot.terrain === 'water') {
      plot.price = 0;
      plot.purchasable = false;
    } else {
      const roadFactor = plot.distanceToRoad <= 1 ? 1.18 : plot.distanceToRoad <= 3 ? 1.04 : 0.92;
      const visibleMineBonus =
        plot.building && plot.building.category === 'mining' ? 35_000 : 0;
      const devFactor = 1 + Math.min(1.0, (devBoost + plot.attractionBonus) * 0.035);
      const pollutionFactor = Math.max(0.6, 1 - plot.neighborPenalty * 0.004);
      const distCenter = Math.hypot(px - size / 2, py - size / 2);
      const locationBonus = Math.max(0.85, 1.32 - distCenter / (size * 1.15));

      plot.price =
        Math.round(
          (plot.basePrice * roadFactor * devFactor * pollutionFactor * locationBonus +
            visibleMineBonus) /
            500
        ) * 500;
      plot.purchasable = plot.ownerId === null && (plot.irradiatedTicks ?? 0) <= 0;
    }
  }
}

export function getPlayerOwnedPlotCount(state: GameState, playerId: string): number {
  let count = 0;
  for (let i = 0; i < state.plots.length; i++) {
    if (state.plots[i].ownerId === playerId) count++;
  }
  return count;
}

export const SOFT_CAP_PRICE = 1_000_000_000;

/**
 * Oryginalna krzywa ekspansji gruntowej (1.075^ownedCount) z płynnym tłumieniem logarytmicznym
 * wchodzącym wyłącznie po przekroczeniu progu 1 000 000 000 zł (1 mld zł).
 * Gdy podano `basePlotPrice`, zwraca efektywny mnożnik po ewentualnym stłumieniu,
 * tak aby etykieta mnożnika w UI była w 100% spójna z finalną ceną zakupu.
 */
export function getExpansionPriceMultiplier(ownedCount: number, basePlotPrice?: number): number {
  const rawMult = Math.pow(1.075, Math.max(0, ownedCount));
  if (!basePlotPrice || basePlotPrice <= 0) {
    return rawMult;
  }
  const rawPrice = basePlotPrice * rawMult;
  if (rawPrice <= SOFT_CAP_PRICE) {
    return rawMult;
  }
  const finalPrice = Math.round(SOFT_CAP_PRICE * (1 + 0.5 * Math.log(rawPrice / SOFT_CAP_PRICE)));
  return finalPrice / basePlotPrice;
}

export function getPlotPurchasePrice(
  plot: Plot,
  playerOrOwnedCount: Player | number,
  state?: GameState
): number {
  if (plot.terrain === 'water') return 0;
  const ownedCount =
    typeof playerOrOwnedCount === 'number'
      ? playerOrOwnedCount
      : state
        ? getPlayerOwnedPlotCount(state, playerOrOwnedCount.id)
        : (playerOrOwnedCount.ownedPlotCount ?? 0);
  const rawPrice = plot.price * getExpansionPriceMultiplier(ownedCount);
  if (rawPrice <= SOFT_CAP_PRICE) {
    return Math.round(rawPrice);
  }
  return Math.round(SOFT_CAP_PRICE * (1 + 0.5 * Math.log(rawPrice / SOFT_CAP_PRICE)));
}

function executeSinglePlotBuyCore(
  state: GameState,
  player: Player,
  plot: Plot,
  refreshRoads = true
): { ok: boolean; pricePaid: number; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (state.speed === 0) {
    return {
      ok: false,
      pricePaid: 0,
      error: en
        ? 'Unpause the simulation to buy or sell land plots.'
        : 'Wznów symulację (wyłącz pauzę), aby kupować lub sprzedawać działki.',
    };
  }
  if (plot.terrain === 'water') {
    return {
      ok: false,
      pricePaid: 0,
      error: en ? 'Cannot purchase a water tile.' : 'Nie można kupić akwenu wodnego.',
    };
  }
  if ((plot.irradiatedTicks ?? 0) > 0) {
    return {
      ok: false,
      pricePaid: 0,
      error: en
        ? `Plot is inside a nuclear fallout zone (${plot.irradiatedTicks} ticks remaining).`
        : `Działka znajduje się w strefie skażenia nuklearnego (jeszcze ${plot.irradiatedTicks} tur).`,
    };
  }
  if (plot.ownerId !== null) {
    return {
      ok: false,
      pricePaid: 0,
      error: en ? 'This plot already has an owner.' : 'Działka ma już właściciela.',
    };
  }

  const purchasePrice = getPlotPurchasePrice(plot, player, state);
  if (player.cash < purchasePrice) {
    return {
      ok: false,
      pricePaid: 0,
      error: en
        ? `Insufficient cash to purchase plot (${formatMoney(purchasePrice)}).`
        : `Niewystarczająca gotówka na zakup działki (${formatMoney(purchasePrice)}).`,
    };
  }

  player.cash -= purchasePrice;
  plot.ownerId = player.id;
  plot.purchasable = false;
  plot.lastPurchasePrice = purchasePrice;
  player.ownedPlotCount = getPlayerOwnedPlotCount(state, player.id);

  // Wartość sąsiedztwa wynika wyłącznie z realnej zabudowy (recalculateSpatialNetwork),
  // bez trwałego pompowania basePrice pustym kupowaniem i sprzedawaniem działek (anti-flip).
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);
  if (refreshRoads) {
    refreshBuildingsRoadStatus(state);
  }
  return { ok: true, pricePaid: purchasePrice };
}

export function estimateBatchPlotsPurchaseCost(
  state: GameState,
  player: Player,
  candidatePlots: Plot[]
): { count: number; totalCost: number; perPlotPrices: number[] } {
  if (candidatePlots.length === 0) {
    return { count: 0, totalCost: 0, perPlotPrices: [] };
  }
  const simPlots = state.plots.map((p) => ({
    ...p,
    deposits: p.deposits,
  }));
  const simPlotById = new Map<string, Plot>();
  for (const p of simPlots) simPlotById.set(p.id, p);

  let ownedCount = getPlayerOwnedPlotCount(state, player.id);
  let totalCost = 0;
  const perPlotPrices: number[] = [];

  for (const orig of candidatePlots) {
    const plot = simPlotById.get(orig.id);
    if (
      !plot ||
      !plot.purchasable ||
      plot.ownerId !== null ||
      plot.terrain === 'water' ||
      (plot.irradiatedTicks ?? 0) > 0
    ) {
      continue;
    }
    const price = getPlotPurchasePrice(plot, ownedCount);
    perPlotPrices.push(price);
    totalCost += price;
    plot.ownerId = player.id;
    plot.purchasable = false;
    ownedCount++;
  }

  return { count: perPlotPrices.length, totalCost, perPlotPrices };
}

export function buyPlotForPlayer(
  state: GameState,
  player: Player,
  plot: Plot
): { ok: boolean; error?: string } {
  const res = executeSinglePlotBuyCore(state, player, plot, true);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export function sellPlotForPlayer(
  state: GameState,
  player: Player,
  plot: Plot
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (state.speed === 0) {
    return {
      ok: false,
      error: en
        ? 'Unpause the simulation to sell land plots.'
        : 'Wznów symulację (wyłącz pauzę), aby sprzedać działkę.',
    };
  }
  if (plot.ownerId !== player.id) {
    return { ok: false, error: en ? 'You do not own this plot.' : 'Nie jesteś właścicielem tej działki.' };
  }
  if (plot.building) {
    return {
      ok: false,
      error: en ? 'Demolish the facility on this plot first.' : 'Najpierw wyburz budynek stojący na działce.',
    };
  }

  // Sprawiedliwy zwrot bez pętli arbitrażu: maks. 78% z minimum(aktualnej ceny zakupu przy (n-1) działkach, realnie zapłaconej kwoty)
  const ownedBeforeSell = getPlayerOwnedPlotCount(state, player.id);
  const equivBuyPrice = getPlotPurchasePrice(plot, Math.max(0, ownedBeforeSell - 1));
  const paidCap =
    typeof plot.lastPurchasePrice === 'number' && plot.lastPurchasePrice > 0
      ? Math.min(equivBuyPrice, plot.lastPurchasePrice)
      : Math.min(equivBuyPrice, Math.round(plot.price));
  const saleValue = Math.max(0, Math.round(paidCap * 0.78));

  player.cash += saleValue;
  plot.ownerId = null;
  plot.lastPurchasePrice = undefined;
  plot.hasRoad = false;
  plot.roadType = 'none';
  plot.tollRate = 'free';
  plot.roadBlocked = false;
  plot.blockedPlayers = [];
  plot.isPlayerRoad = false;
  plot.purchasable = plot.terrain !== 'water' && (plot.irradiatedTicks ?? 0) <= 0;
  player.ownedPlotCount = getPlayerOwnedPlotCount(state, player.id);
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);
  refreshBuildingsRoadStatus(state);
  return { ok: true };
}

export function getRoadBuildCostForPlot(
  state: GameState,
  player: Player,
  plot: Plot,
  roadClass: 'local' | 'highway' | 'bridge' = 'local'
): number {
  if (roadClass === 'local' && state.settings.mutators?.freeLocalRoads) {
    return 0;
  }
  const archMult = getArchetypeDefinition(player.archetype).modifiers.roadBuildCostMult;
  const govKind = state.government?.currentGov;
  const govDisc = govKind ? GOVERNMENT_CONFIGS[govKind].roadDiscount : 0;
  const baseCash =
    roadClass === 'bridge'
      ? GAME_CONFIG.bridgeCost
      : roadClass === 'highway'
        ? plot.hasRoad
          ? GAME_CONFIG.highwayCost - Math.round(GAME_CONFIG.playerRoadCost * 0.6)
          : GAME_CONFIG.highwayCost
        : GAME_CONFIG.playerRoadCost;

  let cashCost = Math.round(baseCash * archMult * (1 - govDisc));
  if (roadClass === 'highway') {
    for (const [resKey, needed] of Object.entries(GAME_CONFIG.highwayInputs)) {
      const res = resKey as ResourceType;
      const stock = player.warehouseStockpile[res] ?? 0;
      const missing = Math.max(0, needed - stock);
      if (missing > 0) {
        const mktPrice =
          state.resourcePrices.find((p) => p.type === res)?.price ?? 120;
        cashCost += Math.round(missing * mktPrice);
      }
    }
  }
  return Math.max(0, cashCost);
}

export function buildPlayerRoadOnPlot(
  state: GameState,
  player: Player,
  plot: Plot,
  roadClass: 'local' | 'highway' | 'bridge' = 'local'
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if ((plot.irradiatedTicks ?? 0) > 0) {
    return {
      ok: false,
      error: en
        ? `Nuclear fallout zone — road construction blocked for ${plot.irradiatedTicks} ticks.`
        : `Strefa skażenia nuklearnego — zakaz budowy dróg jeszcze przez ${plot.irradiatedTicks} tur.`,
    };
  }
  if (roadClass === 'bridge') {
    if (plot.terrain !== 'water') {
      return {
        ok: false,
        error: en
          ? 'A Road Bridge can only be built on a water tile.'
          : 'Most Drogowy można zbudować wyłącznie na polu wodnym.',
      };
    }
    if (plot.hasRoad) {
      return {
        ok: false,
        error: en ? 'A Road Bridge already exists on this water tile.' : 'Na tym polu wodnym stoi już Most Drogowy.',
      };
    }
  } else {
    if (plot.terrain === 'water') {
      return {
        ok: false,
        error: en
          ? 'On water tiles, you can only build a Road Bridge (or use Freight Ports).'
          : 'Na wodzie można zbudować wyłącznie Most Drogowy (lub użyć Portu Towarowego).',
      };
    }
    if (plot.ownerId !== player.id) {
      return {
        ok: false,
        error: en ? 'Purchase the plot first before building a road on it.' : 'Najpierw kup działkę, aby wybudować na niej drogę.',
      };
    }
  }
  if (plot.building) {
    return {
      ok: false,
      error: en
        ? 'A facility already occupies this tile — roads require empty plots.'
        : 'Na działce stoi już struktura — drogi kładzie się na pustych działkach.',
    };
  }
  if (plot.hasRoad && plot.roadType === 'highway') {
    return {
      ok: false,
      error: en ? 'This plot already has a Toll Highway.' : 'Na tej działce znajduje się już Autostrada Płatna.',
    };
  }
  if (plot.hasRoad && roadClass === 'local') {
    return {
      ok: false,
      error: en
        ? 'A Local Road already exists here. You can upgrade it to a Highway.'
        : 'Na tej działce istnieje już Droga Zwykła. Możesz rozbudować ją do Autostrady.',
    };
  }

  const cashCost = getRoadBuildCostForPlot(state, player, plot, roadClass);

  if (player.cash < cashCost) {
    const label = en
      ? roadClass === 'bridge'
        ? 'Road Bridge'
        : roadClass === 'highway'
          ? 'Highway'
          : 'Road'
      : roadClass === 'bridge'
        ? 'Mostu Drogowego'
        : roadClass === 'highway'
          ? 'Autostrady'
          : 'Drogi';
    return {
      ok: false,
      error: en
        ? `Insufficient funds to build ${label} (${formatMoney(cashCost)}).`
        : `Brak środków na budowę ${label} (${formatMoney(cashCost)}).`,
    };
  }

  if (roadClass === 'highway') {
    for (const [resKey, needed] of Object.entries(GAME_CONFIG.highwayInputs)) {
      const res = resKey as ResourceType;
      const stock = player.warehouseStockpile[res] ?? 0;
      if (stock > 0) {
        player.warehouseStockpile[res] = Math.max(0, stock - needed);
      }
    }
  }

  player.cash -= cashCost;
  if (roadClass === 'bridge' && !plot.ownerId) {
    plot.ownerId = player.id;
    plot.purchasable = false;
  }
  plot.hasRoad = true;
  plot.isPlayerRoad = true;
  plot.roadType = roadClass;
  if (roadClass === 'highway' && plot.tollRate === 'free') {
    plot.tollRate = 'standard';
  }
  if (player.statsAccum) {
    player.statsAccum.roadsBuilt = (player.statsAccum.roadsBuilt ?? 0) + 1;
    if (roadClass === 'bridge') {
      player.statsAccum.bridgesBuilt = (player.statsAccum.bridgesBuilt ?? 0) + 1;
    }
  }
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);
  refreshBuildingsRoadStatus(state);
  return { ok: true };
}

export function setRoadPolicyForPlayer(
  player: Player,
  plot: Plot,
  opts: { tollRate?: TollRate; roadBlocked?: boolean; toggleBlockedPlayerId?: string },
  state?: GameState
): { ok: boolean; message: string } {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  if (plot.ownerId !== player.id || !plot.hasRoad) {
    return {
      ok: false,
      message: en
        ? 'You can manage tolls and roadblocks on your own roads only.'
        : 'Możesz zarządzać mytem i blokadami wyłącznie na własnych drogach.',
    };
  }
  if (opts.tollRate) {
    plot.tollRate = opts.tollRate;
  }
  if (typeof opts.roadBlocked === 'boolean') {
    plot.roadBlocked = opts.roadBlocked;
  }
  if (opts.toggleBlockedPlayerId) {
    const cur = plot.blockedPlayers ?? [];
    if (cur.includes(opts.toggleBlockedPlayerId)) {
      plot.blockedPlayers = cur.filter((id) => id !== opts.toggleBlockedPlayerId);
    } else {
      plot.blockedPlayers = [...cur, opts.toggleBlockedPlayerId];
    }
  }
  if (state) {
    state.networkRevision = (state.networkRevision ?? 0) + 1;
    refreshBuildingsRoadStatus(state);
  }
  const tollLabel = localizeTollRate(plot.tollRate, TOLL_RATE_CONFIG[plot.tollRate].label, lang);
  return {
    ok: true,
    message: en
      ? `Updated segment (${plot.gridX},${plot.gridY}): Toll ${tollLabel}, Roadblock: ${plot.roadBlocked ? 'CLOSED' : 'OPEN'}.`
      : `Zaktualizowano odc. (${plot.gridX},${plot.gridY}): Stawka ${tollLabel}, Blokada: ${plot.roadBlocked ? 'WŁĄCZONA' : 'OTWARTA'}.`,
  };
}

export function surveyPlotForPlayer(
  state: GameState,
  player: Player,
  plot: Plot
): { ok: boolean; foundCount: number; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (plot.terrain === 'water') {
    return {
      ok: false,
      foundCount: 0,
      error: en ? 'Water tiles cannot be geologically surveyed.' : 'Akweny wodne nie podlegają badaniu geologicznemu.',
    };
  }
  if (plot.ownerId !== null && plot.ownerId !== player.id) {
    return {
      ok: false,
      foundCount: 0,
      error: en
        ? 'This plot is owned by a competitor — use intelligence.'
        : 'Działka należy do konkurenta — użyj centrum wywiadu.',
    };
  }
  if (hasPlayerSurveyedPlot(plot, player.id)) {
    return {
      ok: false,
      foundCount: 0,
      error: en ? 'Your company has already surveyed this plot.' : 'Twoja firma już przebadała tę działkę.',
    };
  }

  const hasGeoTech = player.globalTech['ind_geology']?.status === 'done';
  const archGeoMult = getArchetypeDefinition(player.archetype).modifiers.surveyCostMult;
  const goldRushDiscount = state.settings.scenarioId === 'gold_rush' ? 0.55 : 1.0;
  const cost = Math.round(GAME_CONFIG.surveyCost * (hasGeoTech ? 0.7 : 1) * archGeoMult * goldRushDiscount);
  if (player.cash < cost) {
    return {
      ok: false,
      foundCount: 0,
      error: en ? 'Insufficient funds for geological survey.' : 'Brak środków na badanie geologiczne.',
    };
  }

  player.cash -= cost;
  if (!plot.surveyedBy) plot.surveyedBy = {};
  plot.surveyedBy[player.id] = true;
  if (player.id === state.currentPlayerId) {
    plot.surveyed = true;
  }
  state.networkRevision = (state.networkRevision ?? 0) + 1;

  return { ok: true, foundCount: plot.deposits.length };
}

export function surveyAreaForPlayer(
  state: GameState,
  player: Player,
  centerPlot: Plot
): { ok: boolean; scannedPlots: number; foundCount: number; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (player.globalTech['ind_geology']?.status !== 'done') {
    return {
      ok: false,
      scannedPlots: 0,
      foundCount: 0,
      error: en
        ? '3×3 Area Scan requires "Deposit Geophysics & Georadar" tech.'
        : 'Skan Obszarowy 3×3 wymaga technologii "Geofizyka Złożowa i Georadar".',
    };
  }

  const candidates = state.plots.filter(
    (p) =>
      Math.abs(p.gridX - centerPlot.gridX) <= 1 &&
      Math.abs(p.gridY - centerPlot.gridY) <= 1 &&
      p.terrain !== 'water' &&
      (p.ownerId === null || p.ownerId === player.id) &&
      !hasPlayerSurveyedPlot(p, player.id)
  );

  if (candidates.length === 0) {
    return {
      ok: false,
      scannedPlots: 0,
      foundCount: 0,
      error: en
        ? 'All available plots in the 3×3 sector have already been surveyed.'
        : 'Wszystkie dostępne działki w obszarze 3×3 zostały już przez Ciebie zbadane.',
    };
  }

  const archGeoMult = getArchetypeDefinition(player.archetype).modifiers.surveyCostMult;
  const goldRushDiscount = state.settings.scenarioId === 'gold_rush' ? 0.55 : 1.0;
  const totalCost = Math.round(
    GAME_CONFIG.surveyCost * 0.7 * GAME_CONFIG.areaSurveyMultiplier * archGeoMult * goldRushDiscount
  );
  if (player.cash < totalCost) {
    return {
      ok: false,
      scannedPlots: 0,
      foundCount: 0,
      error: en
        ? `Insufficient funds for 3×3 Georadar Scan (${formatMoney(totalCost)}).`
        : `Brak środków na Skan Georadarowy 3×3 (${formatMoney(totalCost)}).`,
    };
  }

  player.cash -= totalCost;
  let foundCount = 0;
  for (const p of candidates) {
    if (!p.surveyedBy) p.surveyedBy = {};
    p.surveyedBy[player.id] = true;
    if (player.id === state.currentPlayerId) {
      p.surveyed = true;
    }
    foundCount += p.deposits.length;
  }
  state.networkRevision = (state.networkRevision ?? 0) + 1;

  return { ok: true, scannedPlots: candidates.length, foundCount };
}

// ─── Oferty wykupu działek od innych graczy (PvP i AI) ────────────────────────

export function getSuggestedPlotBuyoutValuation(plot: Plot, includeBuilding: boolean): number {
  let total = plot.price;
  if (plot.hasRoad) {
    total += plot.roadType === 'highway' ? GAME_CONFIG.highwayCost : GAME_CONFIG.playerRoadCost;
  }
  if (includeBuilding && plot.building) {
    const def = BUILDING_DEFINITIONS[plot.building.type];
    total += Math.round(def.baseCost * (plot.building.condition / 100) * 1.1);
  }
  return Math.round(total / 1000) * 1000;
}

export function proposePlotOfferForPlayer(
  state: GameState,
  buyer: Player,
  plot: Plot,
  offeredPrice: number,
  includeBuilding: boolean
): { ok: boolean; offer?: PlotOffer; message: string } {
  const en = getCurrentLanguage() === 'en';
  if (!plot.ownerId || plot.ownerId === buyer.id) {
    return {
      ok: false,
      message: en
        ? 'You may only submit buyout offers for plots owned by other players.'
        : 'Możesz składać oferty wyłącznie na działki innych graczy.',
    };
  }
  if (offeredPrice <= 0) {
    return { ok: false, message: en ? 'Offered price must be positive.' : 'Oferowana kwota musi być dodatnia.' };
  }
  if (buyer.cash < offeredPrice) {
    return {
      ok: false,
      message: en
        ? 'Insufficient cash to cover this buyout offer.'
        : 'Nie masz wystarczającej gotówki na pokrycie tej oferty.',
    };
  }

  const seller = state.players.find((p) => p.id === plot.ownerId);
  if (!seller) {
    return { ok: false, message: en ? 'Plot owner not found.' : 'Nie znaleziono właściciela działki.' };
  }

  const offer: PlotOffer = {
    id: `poff_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    plotId: plot.id,
    gridX: plot.gridX,
    gridY: plot.gridY,
    fromPlayerId: buyer.id,
    fromName: buyer.companyName,
    toPlayerId: seller.id,
    toName: seller.companyName,
    offeredPrice: Math.round(offeredPrice),
    includeBuilding: Boolean(plot.building && includeBuilding),
    status: 'pending',
    createdTick: state.time.tick,
  };

  if (seller.isAI) {
    const aiEval = evaluateAIPlotOffer(state, buyer, seller, plot, offer);
    if (aiEval.decision === 'accept') {
      executePlotOwnershipTransfer(state, buyer, seller, plot, offer.offeredPrice, offer.includeBuilding);
      offer.status = 'accepted';
      state.plotOffers = [offer, ...state.plotOffers].slice(0, 30);
      return {
        ok: true,
        offer,
        message: en
          ? `${seller.companyName} accepted the buyout offer for (${plot.gridX},${plot.gridY}) at ${formatMoney(offer.offeredPrice)}!`
          : `${seller.companyName} zaakceptowała ofertę wykupu działki (${plot.gridX},${plot.gridY}) za ${formatMoney(offer.offeredPrice)}!`,
      };
    }
    if (aiEval.decision === 'counter' && aiEval.counterPrice) {
      offer.status = 'countered';
      offer.counterPrice = aiEval.counterPrice;
      state.plotOffers = [offer, ...state.plotOffers].slice(0, 30);
      return {
        ok: true,
        offer,
        message: en
          ? `${seller.companyName} sent a counter-offer: ${formatMoney(aiEval.counterPrice)}! Check the B2B / Buyouts tab.`
          : `${seller.companyName} złożyła kontrofertę: ${formatMoney(aiEval.counterPrice)}! Sprawdź w oknie Negocjacji.`,
      };
    }
    offer.status = 'rejected';
    state.plotOffers = [offer, ...state.plotOffers].slice(0, 30);
    return {
      ok: false,
      offer,
      message: en
        ? `${seller.companyName} rejected the offer — considers the plot too strategic or underpriced.`
        : `${seller.companyName} odrzuciła ofertę — uważa działkę za zbyt cenną lub zbyt niską wycenę.`,
    };
  }

  state.plotOffers = [offer, ...state.plotOffers].slice(0, 30);
  return {
    ok: true,
    offer,
    message: en
      ? `Sent buyout offer for plot (${plot.gridX},${plot.gridY}) to ${seller.companyName}.`
      : `Wysłano ofertę wykupu działki (${plot.gridX},${plot.gridY}) do ${seller.companyName}.`,
  };
}

function evaluateAIPlotOffer(
  state: GameState,
  buyer: Player,
  ai: Player,
  plot: Plot,
  offer: PlotOffer
): { decision: 'accept' | 'reject' | 'counter'; counterPrice?: number } {
  const baseVal = getSuggestedPlotBuyoutValuation(plot, offer.includeBuilding);
  const aiKnowsStrategic =
    hasPlayerSurveyedPlot(plot, ai.id) &&
    plot.deposits.some((d) => d.type === 'uranium' || d.type === 'oil' || d.type === 'gold' || d.type === 'rareMetals');
  const strategicMult = aiKnowsStrategic ? 1.75 : plot.building ? 1.32 : plot.hasRoad ? 1.4 : 1.12;
  const buyerNegBonus = getPlayerEntrepreneurModifiers(state, buyer).plotNegotiationBonus;
  const requiredPrice = Math.round(baseVal * strategicMult * Math.max(0.7, 1 - buyerNegBonus));

  if (offer.offeredPrice >= requiredPrice) {
    return { decision: 'accept' };
  }
  if (offer.offeredPrice >= requiredPrice * 0.72) {
    return {
      decision: 'counter',
      counterPrice: Math.round((requiredPrice * 1.05) / 1000) * 1000,
    };
  }
  return { decision: 'reject' };
}

export function respondPlotOfferForPlayer(
  state: GameState,
  responder: Player,
  offerId: string,
  response: 'accept' | 'reject' | 'counter',
  counterPrice?: number
): { ok: boolean; message: string } {
  const en = getCurrentLanguage() === 'en';
  const offer = state.plotOffers.find((o) => o.id === offerId);
  if (!offer) return { ok: false, message: en ? 'Buyout offer not found.' : 'Nie znaleziono oferty wykupu.' };

  const plot = state.plots.find((p) => p.id === offer.plotId);
  const buyer = state.players.find((p) => p.id === offer.fromPlayerId);
  const seller = state.players.find((p) => p.id === offer.toPlayerId);
  if (!plot || !buyer || !seller) {
    return { ok: false, message: en ? 'Offer parties are no longer valid.' : 'Nieaktualne strony transakcji.' };
  }

  if (offer.status === 'countered' && responder.id === buyer.id) {
    if (response === 'reject') {
      offer.status = 'rejected';
      return { ok: true, message: en ? 'Owner’s counter-offer rejected.' : 'Odrzucono kontrofertę właściciela.' };
    }
    if (response === 'accept') {
      const price = offer.counterPrice ?? offer.offeredPrice;
      if (buyer.cash < price) {
        return {
          ok: false,
          message: en ? 'Insufficient funds to accept counter-offer.' : 'Brak środków na przyjęcie kontroferty.',
        };
      }
      executePlotOwnershipTransfer(state, buyer, seller, plot, price, offer.includeBuilding);
      offer.status = 'accepted';
      return {
        ok: true,
        message: en
          ? `Purchased plot (${plot.gridX},${plot.gridY}) after counter-offer for ${formatMoney(price)}!`
          : `Kupiono działkę (${plot.gridX},${plot.gridY}) po kontrofercie za ${formatMoney(price)}!`,
      };
    }
  }

  if (offer.status !== 'pending' || responder.id !== seller.id) {
    return {
      ok: false,
      message: en ? 'Not authorized to respond to this offer.' : 'Nie masz uprawnień do odpowiedzi na tę ofertę.',
    };
  }

  if (response === 'reject') {
    offer.status = 'rejected';
    return { ok: true, message: en ? 'Plot buyout offer rejected.' : 'Odrzucono ofertę wykupu działki.' };
  }

  if (response === 'counter') {
    if (!counterPrice || counterPrice <= 0) {
      return { ok: false, message: en ? 'Enter a valid counter-offer amount.' : 'Podaj poprawną kwotę kontroferty.' };
    }
    offer.status = 'countered';
    offer.counterPrice = Math.round(counterPrice);
    return {
      ok: true,
      message: en
        ? `Counter-offer sent: ${formatMoney(offer.counterPrice)}.`
        : `Wysłano kontrofertę ${formatMoney(offer.counterPrice)}.`,
    };
  }

  if (buyer.cash < offer.offeredPrice) {
    offer.status = 'rejected';
    return {
      ok: false,
      message: en ? 'Buyer no longer has sufficient funds.' : 'Kupujący nie posiada już wystarczających środków.',
    };
  }
  executePlotOwnershipTransfer(state, buyer, seller, plot, offer.offeredPrice, offer.includeBuilding);
  offer.status = 'accepted';
  return {
    ok: true,
    message: en
      ? `Sold plot (${plot.gridX},${plot.gridY}) to ${buyer.companyName} for ${formatMoney(offer.offeredPrice)}!`
      : `Sprzedano działkę (${plot.gridX},${plot.gridY}) do ${buyer.companyName} za ${formatMoney(offer.offeredPrice)}!`,
  };
}

function executePlotOwnershipTransfer(
  state: GameState,
  buyer: Player,
  seller: Player,
  plot: Plot,
  price: number,
  includeBuilding: boolean
): void {
  buyer.cash -= price;
  seller.cash += price;
  plot.ownerId = buyer.id;
  plot.roadBlocked = false;
  plot.blockedPlayers = [];
  if (plot.building) {
    if (includeBuilding) {
      plot.building.ownerId = buyer.id;
    } else {
      const def = BUILDING_DEFINITIONS[plot.building.type];
      seller.cash += Math.round(def.baseCost * 0.35);
      plot.building = null;
    }
  }
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);
  refreshBuildingsRoadStatus(state);
}

// ─── Zbiorcze akcje QoL (v6.0 · Atomowe pakiety pod PeerJS/TURN) ──────────────

export function batchBuyPlotsForPlayer(
  state: GameState,
  player: Player,
  plotIds: string[]
): { ok: boolean; boughtCount: number; totalSpent: number; error?: string } {
  const en = getCurrentLanguage() === 'en';
  const uniqueIds = Array.from(new Set(plotIds));
  const candidates = uniqueIds
    .map((id) => state.plots.find((p) => p.id === id))
    .filter(
      (p): p is Plot =>
        Boolean(p && p.purchasable && p.ownerId === null && p.terrain !== 'water' && (p.irradiatedTicks ?? 0) <= 0)
    );

  if (candidates.length === 0) {
    return {
      ok: false,
      boughtCount: 0,
      totalSpent: 0,
      error: en ? 'No available plots to purchase in the selection.' : 'Brak wolnych działek do zakupu w zaznaczeniu.',
    };
  }

  let boughtCount = 0;
  let totalSpent = 0;
  for (const plot of candidates) {
    const bought = executeSinglePlotBuyCore(state, player, plot, false);
    if (!bought.ok) break;
    totalSpent += bought.pricePaid;
    boughtCount++;
  }

  if (boughtCount === 0) {
    return {
      ok: false,
      boughtCount: 0,
      totalSpent: 0,
      error: en ? 'Insufficient cash to purchase selected plots.' : 'Niewystarczająca gotówka na zakup zaznaczonych działek.',
    };
  }

  refreshBuildingsRoadStatus(state);
  return { ok: true, boughtCount, totalSpent };
}

export function batchSurveyPlotsForPlayer(
  state: GameState,
  player: Player,
  plotIds: string[]
): { ok: boolean; scannedCount: number; foundCount: number; totalCost: number; error?: string } {
  const en = getCurrentLanguage() === 'en';
  const uniqueIds = Array.from(new Set(plotIds));
  const candidates = uniqueIds
    .map((id) => state.plots.find((p) => p.id === id))
    .filter(
      (p): p is Plot =>
        Boolean(
          p &&
            p.terrain !== 'water' &&
            (p.ownerId === null || p.ownerId === player.id) &&
            !hasPlayerSurveyedPlot(p, player.id)
        )
    );

  if (candidates.length === 0) {
    return {
      ok: false,
      scannedCount: 0,
      foundCount: 0,
      totalCost: 0,
      error: en
        ? 'All available plots in the selection have already been surveyed.'
        : 'Wszystkie dostępne działki w zaznaczeniu zostały już zbadane.',
    };
  }

  const hasGeoTech = player.globalTech['ind_geology']?.status === 'done';
  const archGeoMult = getArchetypeDefinition(player.archetype).modifiers.surveyCostMult;
  const perPlotCost = Math.round(GAME_CONFIG.surveyCost * (hasGeoTech ? 0.7 : 1) * archGeoMult * 0.88);
  const fullCost = perPlotCost * candidates.length;

  let scannedCount = 0;
  let foundCount = 0;
  let totalCost = 0;

  for (const p of candidates) {
    if (player.cash < perPlotCost) break;
    player.cash -= perPlotCost;
    totalCost += perPlotCost;
    if (!p.surveyedBy) p.surveyedBy = {};
    p.surveyedBy[player.id] = true;
    if (player.id === state.currentPlayerId) {
      p.surveyed = true;
    }
    foundCount += p.deposits.length;
    scannedCount++;
  }

  if (scannedCount === 0) {
    return {
      ok: false,
      scannedCount: 0,
      foundCount: 0,
      totalCost: 0,
      error: en
        ? `Insufficient funds for batch survey (${formatMoney(fullCost)}).`
        : `Brak środków na hurtową geologię (${formatMoney(fullCost)}).`,
    };
  }

  return { ok: true, scannedCount, foundCount, totalCost };
}

export function batchBuildRoadForPlayer(
  state: GameState,
  player: Player,
  plotIds: string[],
  roadClass: 'local' | 'highway' | 'bridge'
): { ok: boolean; builtCount: number; totalCost: number; error?: string } {
  const uniqueIds = Array.from(new Set(plotIds));
  let builtCount = 0;
  let totalCost = 0;

  for (const id of uniqueIds) {
    const plot = state.plots.find((p) => p.id === id);
    if (!plot || (plot.irradiatedTicks ?? 0) > 0) continue;

    if (plot.terrain === 'water') {
      if (plot.hasRoad || plot.building) continue;
      const cost = getRoadBuildCostForPlot(state, player, plot, 'bridge');
      if (player.cash < cost) break;
      player.cash -= cost;
      totalCost += cost;
      if (!plot.ownerId) {
        plot.ownerId = player.id;
        plot.purchasable = false;
      }
      plot.hasRoad = true;
      plot.isPlayerRoad = true;
      plot.roadType = 'bridge';
      plot.tollRate = 'free';
      if (player.statsAccum) {
        player.statsAccum.roadsBuilt = (player.statsAccum.roadsBuilt ?? 0) + 1;
        player.statsAccum.bridgesBuilt = (player.statsAccum.bridgesBuilt ?? 0) + 1;
      }
      builtCount++;
      continue;
    }

    const effectiveClass: 'local' | 'highway' = roadClass === 'bridge' ? 'local' : roadClass;

    // W trybie Drag-to-Build pozwalamy najpierw automatycznie kupić wolną działkę, jeśli nie ma właściciela,
    // LUB budować bezpośrednio na własnych działkach bez budynku
    if (plot.ownerId === null && plot.purchasable) {
      const roadCost = getRoadBuildCostForPlot(state, player, plot, effectiveClass);
      const landPrice = getPlotPurchasePrice(plot, player, state);
      if (player.cash < landPrice + roadCost) break;
      const bought = executeSinglePlotBuyCore(state, player, plot, false);
      if (!bought.ok) break;
      totalCost += bought.pricePaid;
    }
    if (plot.ownerId !== player.id || plot.building) {
      continue;
    }
    if (plot.hasRoad && (effectiveClass === 'local' || plot.roadType === 'highway')) {
      continue;
    }
    const cost = getRoadBuildCostForPlot(state, player, plot, effectiveClass);
    if (player.cash < cost) break;
    player.cash -= cost;
    totalCost += cost;
    plot.hasRoad = true;
    plot.isPlayerRoad = true;
    plot.roadType = effectiveClass;
    if (effectiveClass === 'highway' && plot.tollRate === 'free') {
      plot.tollRate = 'standard';
    }
    if (player.statsAccum) {
      player.statsAccum.roadsBuilt = (player.statsAccum.roadsBuilt ?? 0) + 1;
    }
    builtCount++;
  }

  if (builtCount === 0) {
    return {
      ok: false,
      builtCount: 0,
      totalCost: 0,
      error:
        getCurrentLanguage() === 'en'
          ? 'No road segments were built (insufficient cash or occupied plots).'
          : 'Nie wybudowano żadnego odcinka (brak środków lub zajęte działki).',
    };
  }

  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);
  refreshBuildingsRoadStatus(state);
  return { ok: true, builtCount, totalCost };
}

export function applyHighwayPolicyToAllForPlayer(
  state: GameState,
  player: Player,
  tollRate: TollRate,
  roadBlocked: boolean
): { ok: boolean; updatedCount: number; message: string } {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  let updatedCount = 0;
  for (const p of state.plots) {
    if (p.ownerId === player.id && p.hasRoad && p.roadType === 'highway') {
      p.tollRate = tollRate;
      p.roadBlocked = roadBlocked;
      updatedCount++;
    }
  }
  if (updatedCount === 0) {
    return {
      ok: false,
      updatedCount: 0,
      message: en ? 'You do not own any Toll Highways yet.' : 'Nie posiadasz jeszcze żadnych autostrad płatnych.',
    };
  }
  state.networkRevision = (state.networkRevision ?? 0) + 1;
  refreshBuildingsRoadStatus(state);
  const tollLabel = localizeTollRate(tollRate, TOLL_RATE_CONFIG[tollRate].label, lang);
  return {
    ok: true,
    updatedCount,
    message: en
      ? `Applied "${tollLabel}" rate and roadblock (${roadBlocked ? 'ON' : 'OFF'}) to ${updatedCount} highway segments.`
      : `Zastosowano stawkę "${tollLabel}" i blokadę (${roadBlocked ? 'WŁ' : 'WYŁ'}) do ${updatedCount} odcinków autostrad.`,
  };
}
