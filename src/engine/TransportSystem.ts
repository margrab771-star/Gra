import { TOLL_RATE_CONFIG } from '../config/gameConfig';
import { getArchetypeDefinition } from '../data/archetypes';
import { getCurrentLanguage } from '../i18n';
import { hasBuildingTechDone } from './buildingTechUtils';
import { arePlayersAllied, hasActiveEmbargo } from './CoalitionSystem';
import type {
  Building,
  BuildingType,
  GameState,
  Player,
  Plot,
  ResourceType,
  TransportRouteLine,
  Vehicle,
} from './types';

const ROAD_EXEMPT_BUILDINGS = new Set<BuildingType>([
  'corporateHQ',
  'cityPark',
  'monumentFountain',
  'monumentObelisk',
  'monumentHelipad',
  'monumentFounder',
  'season1DominionSpire',
]);

export function isRoadExemptBuilding(type: BuildingType): boolean {
  return ROAD_EXEMPT_BUILDINGS.has(type);
}

/**
 * Twarda zasada dostępu do drogi:
 * Budynek ma dostęp do drogi wtedy, gdy na przynajmniej jednym z 4 sąsiednich pól (N/S/E/W)
 * znajduje się przejezdna droga lub autostrada (albo pole graniczy z aktywną Siedzibą Główną HQ właściciela).
 * Wyjątki: corporateHQ i cityPark.
 */
export type PlotRoadAccessDetail = 'connected' | 'no_adjacent_road' | 'isolated_road';

const COHERENT_ROAD_ANCHOR_TYPES = new Set<BuildingType>([
  'corporateHQ',
  'cargoPort',
  'cargoAirport',
  'trainStation',
  'passengerTerminal',
]);

const MINING_LOGISTICS_ANCHOR_TYPES = new Set<BuildingType>([
  'warehouse',
  'coldStorage',
]);

function resolvePlotActorId(plot: Plot, fallbackPlayerId?: string): string {
  if (plot.building && !plot.building.destroyedRuins && plot.building.ownerId) {
    return plot.building.ownerId;
  }
  return fallbackPlayerId ?? plot.ownerId ?? '';
}

let coherentRoadCacheKey = '';
const coherentRoadCacheByOwner = new Map<string, Set<string>>();

function getCoherentRoadPlotIds(
  state: GameState,
  ownerId: string,
  plotsByCoord: Map<string, Plot>,
  includeMiningLogistics = false
): Set<string> {
  let roadCount = 0;
  let policySig = 0;
  let anchorSig = 0;
  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (p.hasRoad) {
      roadCount++;
      if (p.roadBlocked) policySig += (i + 1) * 3;
      if (p.roadType === 'highway') policySig += (i + 1) * 7;
      if (p.roadType === 'bridge') policySig += (i + 1) * 11;
      if (p.blockedPlayers && p.blockedPlayers.length > 0) {
        policySig += (i + 1) * (p.blockedPlayers.length + 13);
      }
      if (p.ownerId) policySig += (i + 1) * 5;
    }
    if ((p.irradiatedTicks ?? 0) > 0) policySig += (i + 1) * 17;
    if (p.building && !p.building.destroyedRuins) {
      if (COHERENT_ROAD_ANCHOR_TYPES.has(p.building.type)) {
        anchorSig += (i + 1) * 19;
      } else if (MINING_LOGISTICS_ANCHOR_TYPES.has(p.building.type)) {
        anchorSig += (i + 1) * 23;
      }
    }
  }
  const coalitionMemberSig = state.coalitions?.reduce((sum, c) => sum + c.memberIds.length, 0) ?? 0;
  const revKey = `${state.matchId ?? ''}|${state.networkRevision ?? 0}|${state.plots.length}|${state.coalitions?.length ?? 0}|${coalitionMemberSig}|${state.embargoes?.length ?? 0}|${roadCount}|${policySig}|${anchorSig}`;
  if (revKey !== coherentRoadCacheKey) {
    coherentRoadCacheKey = revKey;
    coherentRoadCacheByOwner.clear();
  }
  const cacheSubKey = `${ownerId}|${includeMiningLogistics ? 1 : 0}`;
  const cached = coherentRoadCacheByOwner.get(cacheSubKey);
  if (cached) return cached;

  const coherent = new Set<string>();
  const visited = new Set<string>();

  for (let i = 0; i < state.plots.length; i++) {
    const start = state.plots[i];
    if (!start.hasRoad || visited.has(start.id) || (start.irradiatedTicks ?? 0) > 0) continue;
    if (!isRoadPassableFor(start, ownerId, state)) continue;

    const component: Plot[] = [];
    const queue: Plot[] = [start];
    visited.add(start.id);
    let touchesCoherentAnchor = false;

    while (queue.length > 0) {
      const cur = queue.shift()!;
      component.push(cur);
      if (cur.terrain === 'urban') {
        touchesCoherentAnchor = true;
      }
      if (cur.building && !cur.building.destroyedRuins) {
        const curBuildingOwner = cur.building.ownerId || cur.ownerId || '';
        const sameOrAlliedCur =
          !ownerId || curBuildingOwner === ownerId || arePlayersAllied(state, curBuildingOwner, ownerId);
        if (COHERENT_ROAD_ANCHOR_TYPES.has(cur.building.type) && sameOrAlliedCur) {
          touchesCoherentAnchor = true;
        }
        if (
          includeMiningLogistics &&
          MINING_LOGISTICS_ANCHOR_TYPES.has(cur.building.type) &&
          (!ownerId || curBuildingOwner === ownerId)
        ) {
          touchesCoherentAnchor = true;
        }
      }
      for (const [dx, dy] of DIRS) {
        const nb = plotsByCoord.get(`${cur.gridX + dx}_${cur.gridY + dy}`);
        if (!nb || (nb.irradiatedTicks ?? 0) > 0) continue;
        if (nb.terrain === 'urban') {
          touchesCoherentAnchor = true;
        }
        if (nb.building && !nb.building.destroyedRuins) {
          const nbBuildingOwner = nb.building.ownerId || nb.ownerId || '';
          const sameOrAlliedNb =
            !ownerId || nbBuildingOwner === ownerId || arePlayersAllied(state, nbBuildingOwner, ownerId);
          if (COHERENT_ROAD_ANCHOR_TYPES.has(nb.building.type) && sameOrAlliedNb) {
            touchesCoherentAnchor = true;
          }
          if (
            includeMiningLogistics &&
            MINING_LOGISTICS_ANCHOR_TYPES.has(nb.building.type) &&
            (!ownerId || nbBuildingOwner === ownerId)
          ) {
            touchesCoherentAnchor = true;
          }
        }
        if (!visited.has(nb.id) && nb.hasRoad && isRoadPassableFor(nb, ownerId, state)) {
          visited.add(nb.id);
          queue.push(nb);
        }
      }
    }

    if (touchesCoherentAnchor) {
      for (let j = 0; j < component.length; j++) {
        coherent.add(component[j].id);
      }
    }
  }

  coherentRoadCacheByOwner.set(cacheSubKey, coherent);
  return coherent;
}

export function getPlotRoadAccessDetail(
  state: GameState,
  plot: Plot,
  playerId?: string
): PlotRoadAccessDetail {
  if (plot.building && ROAD_EXEMPT_BUILDINGS.has(plot.building.type)) {
    return 'connected';
  }
  if ((plot.irradiatedTicks ?? 0) > 0) return 'no_adjacent_road';

  const ownerId = resolvePlotActorId(plot, playerId);
  const includeMiningLogistics = Boolean(
    plot.building && !plot.building.destroyedRuins && plot.building.category === 'mining'
  );
  const plotsByCoord = getPlotsByCoordCached(state);
  const coherentRoads = getCoherentRoadPlotIds(state, ownerId, plotsByCoord, includeMiningLogistics);

  let hasPassableAdjacentRoad = false;
  if (plot.hasRoad && isRoadPassableFor(plot, ownerId, state)) {
    hasPassableAdjacentRoad = true;
    if (coherentRoads.has(plot.id)) {
      return 'connected';
    }
  }

  for (const [dx, dy] of DIRS) {
    const nb = plotsByCoord.get(`${plot.gridX + dx}_${plot.gridY + dy}`);
    if (!nb || (nb.irradiatedTicks ?? 0) > 0) continue;
    if (nb.hasRoad && isRoadPassableFor(nb, ownerId, state)) {
      hasPassableAdjacentRoad = true;
      if (coherentRoads.has(nb.id)) {
        return 'connected';
      }
    }
    if (nb.building && !nb.building.destroyedRuins) {
      const nbOwner = nb.building.ownerId || nb.ownerId || '';
      const sameOrAllied = !ownerId || nbOwner === ownerId || arePlayersAllied(state, nbOwner, ownerId);
      if (nb.building.type === 'corporateHQ' && sameOrAllied) {
        return 'connected';
      }
      if (
        includeMiningLogistics &&
        MINING_LOGISTICS_ANCHOR_TYPES.has(nb.building.type) &&
        (!ownerId || nbOwner === ownerId)
      ) {
        return 'connected';
      }
    }
  }

  return hasPassableAdjacentRoad ? 'isolated_road' : 'no_adjacent_road';
}

export function hasRoadAccess(
  state: GameState,
  plot: Plot,
  playerId?: string
): boolean {
  return getPlotRoadAccessDetail(state, plot, playerId) === 'connected';
}

export function refreshBuildingsRoadStatus(state: GameState): void {
  for (const plot of state.plots) {
    const b = plot.building;
    if (!b || b.destroyedRuins) continue;
    const ownerId = b.ownerId || plot.ownerId || '';
    const roadOk = isRoadExemptBuilding(b.type) || hasRoadAccess(state, plot, ownerId);
    const logiMode = evaluatePlotLogisticsMode(state, ownerId, plot);
    b.hasRoadConnection = roadOk;
    b.status.noRoadLink = !roadOk;
    b.logisticsMode = !roadOk ? 'isolated' : logiMode === 'isolated' ? 'road' : logiMode;
  }
}

const DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

let cachedStamp = '';
let cachedCoordMap = new Map<string, Plot>();
const cachedRoutes = new Map<string, DijkstraRouteResult | null>();
const cachedEtaByPlayer = new Map<string, Record<string, number>>();

function getNetworkStamp(state: GameState): string {
  return `${state.matchId ?? ''}_${state.networkRevision ?? 0}_${state.plots.length}_${state.coalitions?.length ?? 0}_${state.embargoes?.length ?? 0}`;
}

function getPlotsByCoordCached(state: GameState): Map<string, Plot> {
  const stamp = getNetworkStamp(state);
  if (stamp !== cachedStamp || cachedCoordMap.size !== state.plots.length) {
    cachedStamp = stamp;
    cachedCoordMap = new Map<string, Plot>();
    for (const p of state.plots) cachedCoordMap.set(`${p.gridX}_${p.gridY}`, p);
    cachedRoutes.clear();
    cachedEtaByPlayer.clear();
  }
  return cachedCoordMap;
}

export function isRoadPassableFor(p: Plot | undefined, travelerId: string, state?: GameState): boolean {
  if (!p || !p.hasRoad) return false;
  if ((p.irradiatedTicks ?? 0) > 0) return false;
  if (!p.ownerId || p.ownerId === travelerId) return true;
  if (p.roadBlocked) return false;
  if (state && hasActiveEmbargo(state, p.ownerId, travelerId)) return false;
  if (state && arePlayersAllied(state, p.ownerId, travelerId)) return true;
  if (p.blockedPlayers && p.blockedPlayers.includes(travelerId)) return false;
  return true;
}

export function getRoadStepCost(
  p: Plot,
  travelerId: string,
  ignoreTolls = false,
  state?: GameState
): number {
  const speedWeight = p.roadType === 'highway' ? 1.0 : 2.2;
  if (ignoreTolls || !p.ownerId || p.ownerId === travelerId) {
    return speedWeight;
  }
  if (state && arePlayersAllied(state, p.ownerId, travelerId)) {
    return speedWeight;
  }
  const tollPenalty = TOLL_RATE_CONFIG[p.tollRate ?? 'free']?.weightPenalty ?? 0;
  return speedWeight + tollPenalty;
}

function isWaterPlot(p: Plot | undefined): boolean {
  return Boolean(p && p.terrain === 'water');
}

function getAdjacentPassableRoads(
  plot: Plot,
  plotsByCoord: Map<string, Plot>,
  travelerId: string,
  state?: GameState
): Plot[] {
  const out: Plot[] = [];
  for (const [dx, dy] of DIRS) {
    const nb = plotsByCoord.get(`${plot.gridX + dx}_${plot.gridY + dy}`);
    if (isRoadPassableFor(nb, travelerId, state)) out.push(nb!);
  }
  return out;
}

export interface DijkstraRouteResult {
  path: string[];
  weight: number;
  etaTicks: number;
  rivalTollPlots: Plot[];
  usesHighway: boolean;
}

/**
 * Ważony algorytm Dijkstry uwzględniający klasę drogi (Zwykła vs Autostrada),
 * wysokość myta oraz ewentualne blokady tranzytu dla danego gracza.
 */
export function computeWeightedRoadRoute(
  src: Plot,
  dst: Plot,
  travelerId: string,
  state: GameState,
  ignoreTolls = false
): DijkstraRouteResult | null {
  const plotsByCoord = getPlotsByCoordCached(state);
  const cacheKey = `${travelerId}|${src.id}|${dst.id}|${ignoreTolls ? 1 : 0}`;
  if (cachedRoutes.has(cacheKey)) {
    return cachedRoutes.get(cacheKey) ?? null;
  }

  const res = computeWeightedRoadRouteWithIndex(src, dst, travelerId, plotsByCoord, ignoreTolls, state);
  if (cachedRoutes.size > 600) cachedRoutes.clear();
  cachedRoutes.set(cacheKey, res);
  return res;
}

export function computeWeightedRoadRouteWithIndex(
  src: Plot,
  dst: Plot,
  travelerId: string,
  plotsByCoord: Map<string, Plot>,
  ignoreTolls = false,
  state?: GameState
): DijkstraRouteResult | null {
  if (src.id === dst.id) {
    return { path: [src.id], weight: 0, etaTicks: 1, rivalTollPlots: [], usesHighway: false };
  }

  if (state) {
    getPlotsByCoordCached(state);
    const cacheKey = `${travelerId}|${src.id}|${dst.id}|${ignoreTolls ? 1 : 0}`;
    if (cachedRoutes.has(cacheKey)) {
      return cachedRoutes.get(cacheKey) ?? null;
    }
  }

  const startRoads = isRoadPassableFor(src, travelerId, state)
    ? [src]
    : getAdjacentPassableRoads(src, plotsByCoord, travelerId, state);
  const endRoads = isRoadPassableFor(dst, travelerId, state)
    ? [dst]
    : getAdjacentPassableRoads(dst, plotsByCoord, travelerId, state);

  if (startRoads.length === 0 || endRoads.length === 0) return null;

  const endSet = new Set(endRoads.map((r) => r.id));
  const dist = new Map<string, number>();
  const parent = new Map<string, string | null>();
  const plotRef = new Map<string, Plot>();
  const queue: { plot: Plot; cost: number }[] = [];

  for (const sr of startRoads) {
    const c = getRoadStepCost(sr, travelerId, ignoreTolls, state);
    dist.set(sr.id, c);
    parent.set(sr.id, null);
    plotRef.set(sr.id, sr);
    queue.push({ plot: sr, cost: c });
  }

  let reached: Plot | null = null;
  let finalCost = 0;

  while (queue.length > 0) {
    let minIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].cost < queue[minIdx].cost) minIdx = i;
    }
    const { plot: cur, cost: curCost } = queue.splice(minIdx, 1)[0];
    if (curCost > (dist.get(cur.id) ?? Infinity)) continue;

    if (endSet.has(cur.id)) {
      reached = cur;
      finalCost = curCost;
      break;
    }

    for (const [dx, dy] of DIRS) {
      const nb = plotsByCoord.get(`${cur.gridX + dx}_${cur.gridY + dy}`);
      if (!nb || !isRoadPassableFor(nb, travelerId, state)) continue;
      const stepCost = curCost + getRoadStepCost(nb, travelerId, ignoreTolls, state);
      if (stepCost < (dist.get(nb.id) ?? Infinity)) {
        dist.set(nb.id, stepCost);
        parent.set(nb.id, cur.id);
        plotRef.set(nb.id, nb);
        queue.push({ plot: nb, cost: stepCost });
      }
    }
  }

  if (!reached) {
    if (state) cachedRoutes.set(`${travelerId}|${src.id}|${dst.id}|${ignoreTolls ? 1 : 0}`, null);
    return null;
  }

  const chain: string[] = [];
  const rivalTollPlots: Plot[] = [];
  let usesHighway = false;
  let curId: string | null = reached.id;
  let rawRoadTime = 0;

  while (curId !== null) {
    chain.unshift(curId);
    const rp = plotRef.get(curId);
    if (rp) {
      if (rp.roadType === 'highway') {
        usesHighway = true;
        rawRoadTime += 0.32;
      } else {
        rawRoadTime += 0.72;
      }
      if (
        rp.ownerId &&
        rp.ownerId !== travelerId &&
        rp.tollRate !== 'free' &&
        !(state && arePlayersAllied(state, rp.ownerId, travelerId))
      ) {
        rivalTollPlots.push(rp);
      }
    }
    curId = parent.get(curId) ?? null;
  }

  const full: string[] = [];
  if (src.id !== chain[0]) full.push(src.id);
  full.push(...chain);
  if (dst.id !== chain[chain.length - 1]) full.push(dst.id);

  const out: DijkstraRouteResult = {
    path: full.length >= 2 ? full : [src.id, dst.id],
    weight: finalCost,
    etaTicks: Math.max(1, Math.round(rawRoadTime)),
    rivalTollPlots,
    usesHighway,
  };
  if (state) {
    if (cachedRoutes.size > 600) cachedRoutes.clear();
    cachedRoutes.set(`${travelerId}|${src.id}|${dst.id}|${ignoreTolls ? 1 : 0}`, out);
  }
  return out;
}

let cachedLogiStamp = '';
let cachedAirByPlayer = new Map<string, Set<number>>();
let cachedPortsByPlayer = new Map<string, Map<number, Plot[]>>();

function getLogisticsHubIndex(
  state: GameState,
  clusters: NetworkClusterMap
): { airByPlayer: Map<string, Set<number>>; portsByPlayer: Map<string, Map<number, Plot[]>> } {
  const stamp = `${getNetworkStamp(state)}|${clusters.clusterCount}`;
  if (stamp === cachedLogiStamp) {
    return { airByPlayer: cachedAirByPlayer, portsByPlayer: cachedPortsByPlayer };
  }
  const airByPlayer = new Map<string, Set<number>>();
  const portsByPlayer = new Map<string, Map<number, Plot[]>>();
  for (const p of state.plots) {
    const b = p.building;
    if (!p.ownerId || !b || !b.isActive || b.destroyedRuins) continue;
    if (b.type !== 'cargoAirport' && b.type !== 'cargoPort') continue;
    const cid = clusters.clusterByPlotId.get(p.id) ?? 0;
    if (cid === 0) continue;
    if (b.type === 'cargoAirport') {
      let set = airByPlayer.get(p.ownerId);
      if (!set) {
        set = new Set<number>();
        airByPlayer.set(p.ownerId, set);
      }
      set.add(cid);
    } else {
      let byCid = portsByPlayer.get(p.ownerId);
      if (!byCid) {
        byCid = new Map<number, Plot[]>();
        portsByPlayer.set(p.ownerId, byCid);
      }
      let arr = byCid.get(cid);
      if (!arr) {
        arr = [];
        byCid.set(cid, arr);
      }
      arr.push(p);
    }
  }
  cachedLogiStamp = stamp;
  cachedAirByPlayer = airByPlayer;
  cachedPortsByPlayer = portsByPlayer;
  return { airByPlayer, portsByPlayer };
}

export function evaluatePlotLogisticsMode(
  state: GameState,
  playerId: string,
  plot: Plot
): Building['logisticsMode'] {
  if ((plot.irradiatedTicks ?? 0) > 0) return 'isolated';
  if (plot.building && ROAD_EXEMPT_BUILDINGS.has(plot.building.type)) {
    return 'road';
  }

  const actorId = resolvePlotActorId(plot, playerId);
  const plotsByCoord = getPlotsByCoordCached(state);

  // Twarde sprawdzenie spójności połączenia drogowego (z uwzględnieniem wyjątku wydobycia + magazynu)
  if (!hasRoadAccess(state, plot, actorId)) {
    return 'isolated';
  }

  const clusters = computeNetworkClusters(state);
  const plotCluster = clusters.clusterByPlotId.get(plot.id) ?? 0;

  const startRoads = isRoadPassableFor(plot, actorId, state)
    ? [plot]
    : getAdjacentPassableRoads(plot, plotsByCoord, actorId, state);

  if (startRoads.length === 0) {
    return 'road';
  }

  const { airByPlayer, portsByPlayer } = getLogisticsHubIndex(state, clusters);

  // Lotnisko Cargo dodaje tryb lotniczy TYLKO w obrębie tego samego klastra lądowo-mostowego
  if (plotCluster !== 0 && airByPlayer.get(actorId)?.has(plotCluster)) {
    return 'air';
  }

  // Port Towarowy obsługuje ładunki w tym samym klastrze sieciowym (bez teleportacji przez wodę)
  const clusterPorts = plotCluster !== 0 ? portsByPlayer.get(actorId)?.get(plotCluster) : undefined;
  if (
    clusterPorts &&
    clusterPorts.some(
      (p) =>
        plot.terrain === 'coastal' ||
        plot.hasWater ||
        Math.hypot(p.gridX - plot.gridX, p.gridY - plot.gridY) <= 4 ||
        computeWeightedRoadRouteWithIndex(plot, p, actorId, plotsByCoord, true, state) !== null
    )
  ) {
    return 'sea';
  }

  return 'road';
}

// ─── Network Connectivity Clusters (Zero Teleportation Over Water) ────────────

export interface NetworkClusterMap {
  clusterByPlotId: Map<string, number>;
  clusterPlots: Map<number, Plot[]>;
  clusterCount: number;
}

export interface CargoRouteCheckResult {
  reachable: boolean;
  mode: 'road' | 'sea' | 'air' | 'blocked';
  fromPlotId: string;
  toPlotId: string;
  routePlotIds?: string[];
  reason?: string;
}

let cachedClustersRevisionKey = '';
let cachedClustersMap: NetworkClusterMap | null = null;

export function isClusterNodePlot(p: Plot): boolean {
  if ((p.irradiatedTicks ?? 0) > 0) return false;
  if (p.terrain === 'water') {
    return Boolean(p.hasRoad && p.roadType === 'bridge');
  }
  return Boolean(p.hasRoad || p.building !== null || p.ownerId !== null || p.terrain === 'urban');
}

/**
 * Grupuje połączone lądowo / mostowo klastry sieci (prąd, woda, ścieki i transport kołowy).
 * Woda bez Mostu Drogowego ('bridge') zawsze izoluje wyspy i brzegi rzek.
 */
export function computeNetworkClusters(state: GameState): NetworkClusterMap {
  let structuralSig = 0;
  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (p.hasRoad) structuralSig += p.roadType === 'bridge' ? 7 : 3;
    if (p.ownerId) structuralSig += 5;
    if (p.building) structuralSig += 11;
  }
  const key = `${state.matchId ?? ''}|${state.networkRevision ?? 0}|${state.plots.length}|${structuralSig}`;
  if (cachedClustersMap && cachedClustersRevisionKey === key) {
    return cachedClustersMap;
  }

  const plotsByCoord = getPlotsByCoordCached(state);
  const clusterByPlotId = new Map<string, number>();
  const clusterPlots = new Map<number, Plot[]>();
  let nextClusterId = 1;

  for (const startPlot of state.plots) {
    if (clusterByPlotId.has(startPlot.id)) continue;
    if (!isClusterNodePlot(startPlot)) continue;

    const cid = nextClusterId++;
    const group: Plot[] = [];
    const queue: Plot[] = [startPlot];
    clusterByPlotId.set(startPlot.id, cid);

    while (queue.length > 0) {
      const cur = queue.shift()!;
      group.push(cur);

      for (const [dx, dy] of DIRS) {
        const nb = plotsByCoord.get(`${cur.gridX + dx}_${cur.gridY + dy}`);
        if (!nb || clusterByPlotId.has(nb.id) || !isClusterNodePlot(nb)) continue;
        clusterByPlotId.set(nb.id, cid);
        queue.push(nb);
      }
    }

    clusterPlots.set(cid, group);
  }

  const res: NetworkClusterMap = {
    clusterByPlotId,
    clusterPlots,
    clusterCount: nextClusterId - 1,
  };
  cachedClustersRevisionKey = key;
  cachedClustersMap = res;
  return res;
}

export function getPlotClusterId(state: GameState, plot: Plot): number {
  return computeNetworkClusters(state).clusterByPlotId.get(plot.id) ?? 0;
}

function canUseClusterFacility(
  facilityOwnerId: string | null,
  ownerId: string,
  partnerId: string | undefined,
  state: GameState
): boolean {
  if (!facilityOwnerId) return false;
  if (facilityOwnerId === ownerId || arePlayersAllied(state, facilityOwnerId, ownerId)) return true;
  if (partnerId && (facilityOwnerId === partnerId || arePlayersAllied(state, facilityOwnerId, partnerId))) {
    return true;
  }
  return false;
}

/**
 * Sprawdza realną fizyczną trasę ładunku pomiędzy dwoma działkami:
 * 1) droga / most w tym samym klastrze, 2) para Portów Towarowych nad wodą, 3) para Lotnisk Cargo.
 */
export function canTransportGoodsBetweenPlots(
  state: GameState,
  srcPlot: Plot,
  dstPlot: Plot,
  ownerId: string,
  partnerId?: string
): CargoRouteCheckResult {
  const clusters = computeNetworkClusters(state);
  const c1 = clusters.clusterByPlotId.get(srcPlot.id) ?? 0;
  const c2 = clusters.clusterByPlotId.get(dstPlot.id) ?? 0;
  const plotsByCoord = getPlotsByCoordCached(state);

  if (c1 !== 0 && c1 === c2) {
    if (
      srcPlot.id === dstPlot.id ||
      Math.abs(srcPlot.gridX - dstPlot.gridX) + Math.abs(srcPlot.gridY - dstPlot.gridY) <= 1
    ) {
      return {
        reachable: true,
        mode: 'road',
        fromPlotId: srcPlot.id,
        toPlotId: dstPlot.id,
        routePlotIds: srcPlot.id === dstPlot.id ? [srcPlot.id] : [srcPlot.id, dstPlot.id],
      };
    }

    const r1 = computeWeightedRoadRouteWithIndex(srcPlot, dstPlot, ownerId, plotsByCoord, true, state);
    if (r1) {
      return {
        reachable: true,
        mode: 'road',
        fromPlotId: srcPlot.id,
        toPlotId: dstPlot.id,
        routePlotIds: r1.path,
      };
    }
    if (partnerId && partnerId !== ownerId) {
      const r2 = computeWeightedRoadRouteWithIndex(srcPlot, dstPlot, partnerId, plotsByCoord, true, state);
      if (r2) {
        return {
          reachable: true,
          mode: 'road',
          fromPlotId: srcPlot.id,
          toPlotId: dstPlot.id,
          routePlotIds: r2.path,
        };
      }
    }
  }

  // Droga morska (para Portów Towarowych)
  if (c1 !== 0 && c2 !== 0) {
    const srcPorts = (clusters.clusterPlots.get(c1) ?? []).filter(
      (p) =>
        p.building?.type === 'cargoPort' &&
        p.building.isActive &&
        !p.building.destroyedRuins &&
        canUseClusterFacility(p.ownerId, ownerId, undefined, state)
    );
    const dstPorts = (clusters.clusterPlots.get(c2) ?? []).filter(
      (p) =>
        p.building?.type === 'cargoPort' &&
        p.building.isActive &&
        !p.building.destroyedRuins &&
        canUseClusterFacility(p.ownerId, partnerId ?? ownerId, partnerId ? ownerId : undefined, state)
    );

    for (const sp of srcPorts) {
      for (const dp of dstPorts) {
        if (sp.id === dp.id) continue;
        const seaPath = computeSeaRoute(sp, dp, plotsByCoord);
        if (seaPath.length >= 2) {
          return {
            reachable: true,
            mode: 'sea',
            fromPlotId: sp.id,
            toPlotId: dp.id,
            routePlotIds: seaPath,
          };
        }
      }
    }

    // Droga lotnicza (para Lotnisk Cargo)
    const srcAir = (clusters.clusterPlots.get(c1) ?? []).find(
      (p) =>
        p.building?.type === 'cargoAirport' &&
        p.building.isActive &&
        !p.building.destroyedRuins &&
        canUseClusterFacility(p.ownerId, ownerId, undefined, state)
    );
    const dstAir = (clusters.clusterPlots.get(c2) ?? []).find(
      (p) =>
        p.building?.type === 'cargoAirport' &&
        p.building.isActive &&
        !p.building.destroyedRuins &&
        canUseClusterFacility(p.ownerId, partnerId ?? ownerId, partnerId ? ownerId : undefined, state)
    );
    if (srcAir && dstAir && srcAir.id !== dstAir.id) {
      return {
        reachable: true,
        mode: 'air',
        fromPlotId: srcAir.id,
        toPlotId: dstAir.id,
        routePlotIds: [srcAir.id, dstAir.id],
      };
    }
  }

  const en = getCurrentLanguage() === 'en';
  return {
    reachable: false,
    mode: 'blocked',
    fromPlotId: srcPlot.id,
    toPlotId: dstPlot.id,
    reason:
      c1 !== c2
        ? en
          ? 'Water blocks the connection — build a Road Bridge, Cargo Ports, or Cargo Airports.'
          : 'Woda odcina połączenie — wybuduj Most Drogowy, parę Portów Towarowych lub Lotnisk Cargo.'
        : en
          ? 'No passable road route (roadblock or isolated plot).'
          : 'Brak przejezdnej drogi (blokada przejazdu lub odizolowana działka).',
  };
}

/**
 * Wyznacza fizyczną trasę dla kontraktu B2B pomiędzy sprzedającym a kupującym.
 */
export function getCargoTransportModeBetweenPlayers(
  state: GameState,
  sellerId: string,
  buyerId: string,
  resource?: ResourceType
): CargoRouteCheckResult {
  const sellerActive = state.plots.filter(
    (p) =>
      p.ownerId === sellerId &&
      p.building &&
      p.building.isActive &&
      !p.building.destroyedRuins &&
      !p.building.status?.noRoadLink
  );
  const buyerActive = state.plots.filter(
    (p) =>
      p.ownerId === buyerId &&
      p.building &&
      p.building.isActive &&
      !p.building.destroyedRuins &&
      !p.building.status?.noRoadLink
  );

  const sellerPlayer = state.players.find((p) => p.id === sellerId);
  const sellerPlotsWithSupply =
    resource != null
      ? state.plots.filter((p) => {
          const hasLocStock = (sellerPlayer?.stockLocations?.[p.id]?.[resource] ?? 0) > 0.01;
          const isSellerMineOrFactory =
            p.ownerId === sellerId &&
            p.building &&
            p.building.isActive &&
            !p.building.destroyedRuins &&
            !p.building.status?.noRoadLink &&
            ((p.building.productionPerTick?.[resource] ?? 0) > 0 ||
              (p.building.storage?.[resource] ?? 0) > 0.01 ||
              (resource === 'electricity' && p.building.category === 'energy') ||
              (resource === 'water' &&
                (p.building.type === 'waterPlant' ||
                  p.building.type === 'waterTreatmentPlant' ||
                  p.building.type === 'desalinationPlant')));
          return hasLocStock || Boolean(isSellerMineOrFactory);
        })
      : [];

  const sellerPool = sellerPlotsWithSupply.length > 0 ? sellerPlotsWithSupply : sellerActive;
  const buyerPool =
    resource != null
      ? buyerActive
          .slice()
          .sort(
            (a, b) =>
              ((b.building?.consumptionPerTick?.[resource] ?? 0) > 0 || b.building?.fuelResource === resource ? 1 : 0) -
              ((a.building?.consumptionPerTick?.[resource] ?? 0) > 0 || a.building?.fuelResource === resource ? 1 : 0)
          )
      : buyerActive;

  const fallbackSeller = sellerPool.length > 0 ? sellerPool : state.plots.filter((p) => p.ownerId === sellerId);
  const fallbackBuyer = buyerPool.length > 0 ? buyerPool : state.plots.filter((p) => p.ownerId === buyerId);

  if (fallbackSeller.length === 0 || fallbackBuyer.length === 0) {
    return {
      reachable: false,
      mode: 'blocked',
      fromPlotId: fallbackSeller[0]?.id ?? '',
      toPlotId: fallbackBuyer[0]?.id ?? '',
      reason:
        getCurrentLanguage() === 'en'
          ? 'No active plots on one of the sides.'
          : 'Brak aktywnych działek po jednej ze stron.',
    };
  }

  let bestSeaAir: CargoRouteCheckResult | null = null;
  for (const sPlot of fallbackSeller.slice(0, 6)) {
    for (const bPlot of fallbackBuyer.slice(0, 6)) {
      const check = canTransportGoodsBetweenPlots(state, sPlot, bPlot, sellerId, buyerId);
      if (check.reachable && check.mode === 'road') return check;
      if (check.reachable && !bestSeaAir) bestSeaAir = check;
    }
  }

  if (bestSeaAir) return bestSeaAir;
  return {
    reachable: false,
    mode: 'blocked',
    fromPlotId: fallbackSeller[0].id,
    toPlotId: fallbackBuyer[0].id,
    reason:
      getCurrentLanguage() === 'en'
        ? 'No land bridge, sea port, or cargo air link between shores.'
        : 'Brak połączenia lądowego (mostu), morskiego lub lotniczego między brzegami.',
  };
}

/**
 * Sprawdza, czy budynek ma fizyczne wyjście na Rynek Centralny / strefę miejską
 * (własnym klastrem z miastem lub przez aktywny Port Towarowy / Lotnisko Cargo).
 */
export function hasExternalMarketAccess(state: GameState, plot: Plot, playerId: string): boolean {
  if (!hasRoadAccess(state, plot, playerId)) return false;
  const clusters = computeNetworkClusters(state);
  const cid = clusters.clusterByPlotId.get(plot.id) ?? 0;
  if (cid === 0) return false;
  const group = clusters.clusterPlots.get(cid) ?? [];
  for (const p of group) {
    if (p.terrain === 'urban') return true;
    if (
      p.building &&
      p.building.isActive &&
      !p.building.destroyedRuins &&
      (p.building.type === 'cargoPort' || p.building.type === 'cargoAirport') &&
      canUseClusterFacility(p.ownerId, playerId, undefined, state)
    ) {
      return true;
    }
  }
  return false;
}

export function addPlotWarehouseStock(
  player: Player,
  plotId: string,
  resource: ResourceType,
  qty: number
): void {
  if (qty <= 0) return;
  player.warehouseStockpile[resource] = Number(((player.warehouseStockpile[resource] ?? 0) + qty).toFixed(2));
  if (!player.stockLocations) player.stockLocations = {};
  if (!player.stockLocations[plotId]) player.stockLocations[plotId] = {};
  player.stockLocations[plotId][resource] = Number(
    ((player.stockLocations[plotId][resource] ?? 0) + qty).toFixed(2)
  );
}

/**
 * Zwraca jednolity, zsynchronizowany stan zapasu danego surowca gracza (nie gubi zapasu zlokalizowanego ani niezlokalizowanego).
 */
export function getPlayerUnifiedResourceStock(
  player: Player,
  resource: ResourceType
): number {
  const wh = Math.max(0, player.warehouseStockpile?.[resource] ?? 0);
  const loc = getPlayerLocatedStockForResource(player, resource);
  return Number(Math.max(wh, loc).toFixed(2));
}

export function resolvePlayerDeliveryPlot(
  state: GameState,
  player: Player
): Plot | undefined {
  return (
    state.plots.find(
      (p) =>
        p.ownerId === player.id &&
        p.building &&
        !p.building.destroyedRuins &&
        (p.building.type === 'warehouse' ||
          p.building.type === 'coldStorage' ||
          p.building.type === 'corporateHQ') &&
        hasExternalMarketAccess(state, p, player.id)
    ) ??
    state.plots.find(
      (p) =>
        p.ownerId === player.id &&
        p.building &&
        !p.building.destroyedRuins &&
        hasExternalMarketAccess(state, p, player.id)
    ) ??
    state.plots.find(
      (p) =>
        p.ownerId === player.id &&
        p.building &&
        !p.building.destroyedRuins &&
        (p.building.type === 'warehouse' ||
          p.building.type === 'coldStorage' ||
          p.building.type === 'corporateHQ')
    ) ??
    state.plots.find((p) => p.ownerId === player.id && p.building && !p.building.destroyedRuins) ??
    state.plots.find((p) => p.ownerId === player.id)
  );
}

/**
 * Dodaje surowiec do centralnego magazynu gracza, utrzymując pełną spójność warehouseStockpile i stockLocations.
 */
export function addPlayerWarehouseStock(
  state: GameState,
  player: Player,
  resource: ResourceType,
  qty: number,
  preferredPlotId?: string
): void {
  if (qty <= 0) return;
  const targetPlotId = preferredPlotId ?? resolvePlayerDeliveryPlot(state, player)?.id;
  if (targetPlotId) {
    addPlotWarehouseStock(player, targetPlotId, resource, qty);
    return;
  }
  player.warehouseStockpile[resource] = Number(((player.warehouseStockpile[resource] ?? 0) + qty).toFixed(2));
}

/**
 * Uzgadnia `warehouseStockpile` i `stockLocations` podczas migracji zapisów:
 * usuwa osierocone działki oraz „duchy” w stockLocations i przypina niezlokalizowane zapasy do działki bazowej.
 */
export function reconcilePlayerWarehouseStock(
  player: Player,
  validPlotIds: Set<string>,
  anchorPlotId?: string
): void {
  if (!player.warehouseStockpile) player.warehouseStockpile = {};
  if (!player.stockLocations) player.stockLocations = {};

  for (const locPlotId of Object.keys(player.stockLocations)) {
    if (!validPlotIds.has(locPlotId)) {
      delete player.stockLocations[locPlotId];
    }
  }

  const allRes = new Set<ResourceType>(Object.keys(player.warehouseStockpile) as ResourceType[]);
  for (const locMap of Object.values(player.stockLocations)) {
    for (const rk of Object.keys(locMap)) {
      allRes.add(rk as ResourceType);
    }
  }

  for (const res of allRes) {
    const whRaw = Number((player.warehouseStockpile[res] ?? 0).toFixed(2));
    const whAmt = whRaw > 0.001 ? whRaw : 0;
    if (whAmt <= 0) {
      delete player.warehouseStockpile[res];
    } else {
      player.warehouseStockpile[res] = whAmt;
    }

    let locAmt = getPlayerLocatedStockForResource(player, res);
    if (locAmt > whAmt + 0.01) {
      let excess = Number((locAmt - whAmt).toFixed(2));
      for (const [locPlotId, locMap] of Object.entries(player.stockLocations)) {
        if (excess <= 0.001) break;
        const avail = locMap[res] ?? 0;
        if (avail <= 0) continue;
        const cut = Math.min(avail, excess);
        const nextLoc = Number((avail - cut).toFixed(2));
        if (nextLoc <= 0.001) {
          delete locMap[res];
        } else {
          locMap[res] = nextLoc;
        }
        excess = Number((excess - cut).toFixed(2));
        if (Object.keys(locMap).length === 0) {
          delete player.stockLocations[locPlotId];
        }
      }
      locAmt = getPlayerLocatedStockForResource(player, res);
    }

    if (whAmt > locAmt + 0.01 && anchorPlotId) {
      const diff = Number((whAmt - locAmt).toFixed(2));
      if (!player.stockLocations[anchorPlotId]) player.stockLocations[anchorPlotId] = {};
      player.stockLocations[anchorPlotId][res] = Number(
        ((player.stockLocations[anchorPlotId][res] ?? 0) + diff).toFixed(2)
      );
    }
  }
}

export function consumePlotWarehouseStock(
  player: Player,
  plotId: string,
  resource: ResourceType,
  qty: number
): number {
  if (qty <= 0) return 0;
  const totalStock = player.warehouseStockpile[resource] ?? 0;
  const locAvail = player.stockLocations?.[plotId]?.[resource] ?? 0;
  const take = Math.min(qty, totalStock, locAvail);
  if (take <= 0) return 0;
  player.warehouseStockpile[resource] = Math.max(0, Number((totalStock - take).toFixed(2)));
  if (player.stockLocations?.[plotId]) {
    const remLoc = Math.max(0, Number((locAvail - take).toFixed(2)));
    if (remLoc <= 0.001) {
      delete player.stockLocations[plotId][resource];
    } else {
      player.stockLocations[plotId][resource] = remLoc;
    }
  }
  return take;
}

export function getPlayerLocatedStockForResource(
  player: Player,
  resource: ResourceType
): number {
  let sum = 0;
  if (player.stockLocations) {
    for (const locMap of Object.values(player.stockLocations)) {
      const amt = locMap[resource] ?? 0;
      if (amt > 0) sum += amt;
    }
  }
  return Number(sum.toFixed(2));
}

export function getPlayerUnlocatedStock(player: Player, resource: ResourceType): number {
  const total = player.warehouseStockpile[resource] ?? 0;
  const located = getPlayerLocatedStockForResource(player, resource);
  return Math.max(0, Number((total - located).toFixed(2)));
}

export function consumeUnlocatedWarehouseStock(
  player: Player,
  resource: ResourceType,
  qty: number
): number {
  if (qty <= 0) return 0;
  const unlocated = getPlayerUnlocatedStock(player, resource);
  const take = Math.min(qty, unlocated);
  if (take <= 0.0001) return 0;
  player.warehouseStockpile[resource] = Math.max(
    0,
    Number(((player.warehouseStockpile[resource] ?? 0) - take).toFixed(2))
  );
  return Number(take.toFixed(2));
}

export function consumePlayerWarehouseStockAny(
  player: Player,
  resource: ResourceType,
  qty: number
): number {
  if (qty <= 0) return 0;
  let remaining = qty;
  let consumed = 0;
  if (player.stockLocations) {
    for (const locId of Object.keys(player.stockLocations)) {
      if (remaining <= 0.001) break;
      const taken = consumePlotWarehouseStock(player, locId, resource, remaining);
      if (taken > 0) {
        remaining -= taken;
        consumed += taken;
      }
    }
  }
  if (remaining > 0.001) {
    const takenUnlocated = consumeUnlocatedWarehouseStock(player, resource, remaining);
    if (takenUnlocated > 0) {
      remaining -= takenUnlocated;
      consumed += takenUnlocated;
    }
  }
  if (remaining > 0.001 && (player.warehouseStockpile[resource] ?? 0) > 0) {
    const legacy = Math.min(remaining, player.warehouseStockpile[resource] ?? 0);
    player.warehouseStockpile[resource] = Math.max(
      0,
      Number(((player.warehouseStockpile[resource] ?? 0) - legacy).toFixed(2))
    );
    consumed += legacy;
  }
  return Number(consumed.toFixed(2));
}

export function countReachableWarehousesForPlot(
  state: GameState,
  playerId: string,
  dstPlot: Plot
): number {
  let count = 0;
  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (
      p.ownerId === playerId &&
      p.building &&
      p.building.isActive &&
      !p.building.destroyedRuins &&
      (p.building.type === 'warehouse' || p.building.type === 'coldStorage')
    ) {
      const route = canTransportGoodsBetweenPlots(state, p, dstPlot, playerId);
      if (route.reachable && route.mode !== 'blocked') {
        count++;
      }
    }
  }
  return count;
}

export function getReachableWarehouseAvailableStock(
  state: GameState,
  player: Player,
  dstPlot: Plot,
  resource: ResourceType,
  partnerId?: string
): number {
  const totalStockpile = Math.max(0, player.warehouseStockpile?.[resource] ?? 0);
  if (totalStockpile <= 0.001) return 0;

  const locs: Record<string, Partial<Record<ResourceType, number>>> = player.stockLocations ?? {};
  const plotsById = new Map<string, Plot>();
  for (const p of state.plots) plotsById.set(p.id, p);

  let reachableSum = 0;
  for (const [locPlotId, stockMap] of Object.entries(locs)) {
    const avail = stockMap[resource] ?? 0;
    if (avail <= 0.001) continue;
    const srcPlot = plotsById.get(locPlotId);
    if (!srcPlot) continue;
    const route = canTransportGoodsBetweenPlots(state, srcPlot, dstPlot, player.id, partnerId);
    if (!route.reachable || route.mode === 'blocked') continue;
    reachableSum += avail;
  }

  reachableSum += getPlayerUnlocatedStock(player, resource);
  return Number(Math.min(totalStockpile, reachableSum).toFixed(2));
}

export function consumeReachableWarehouseStock(
  state: GameState,
  player: Player,
  dstPlot: Plot,
  resource: ResourceType,
  needed: number,
  partnerId?: string
): {
  consumed: number;
  deliveries: { fromPlotId: string; mode: 'road' | 'sea' | 'air'; qty: number }[];
} {
  if (needed <= 0) return { consumed: 0, deliveries: [] };
  const locs: Record<string, Partial<Record<ResourceType, number>>> = player.stockLocations ?? {};
  const plotsById = new Map<string, Plot>();
  for (const p of state.plots) plotsById.set(p.id, p);

  // Usuń osierocone wpisy z stockLocations (nieistniejące działki), aby zapas nie był trwale uwięziony
  for (const locPlotId of Object.keys(locs)) {
    if (!plotsById.has(locPlotId)) {
      delete locs[locPlotId];
    }
  }

  let remaining = needed;
  let totalConsumed = 0;
  const deliveries: { fromPlotId: string; mode: 'road' | 'sea' | 'air'; qty: number }[] = [];

  // Sortuj osiągalne magazyny od najbliższych (preferując faktyczne magazyny i bezpośrednie drogi)
  const candidates: { locPlotId: string; srcPlot: Plot; dist: number; isWh: boolean }[] = [];
  for (const [locPlotId, stockMap] of Object.entries(locs)) {
    const avail = stockMap[resource] ?? 0;
    if (avail <= 0.001) continue;
    const srcPlot = plotsById.get(locPlotId);
    if (!srcPlot) continue;
    const isWh =
      srcPlot.building?.type === 'warehouse' || srcPlot.building?.type === 'coldStorage';
    const dist = Math.hypot(srcPlot.gridX - dstPlot.gridX, srcPlot.gridY - dstPlot.gridY);
    candidates.push({ locPlotId, srcPlot, dist, isWh });
  }
  candidates.sort((a, b) => {
    if (a.isWh !== b.isWh) return a.isWh ? -1 : 1;
    return a.dist - b.dist;
  });

  for (const cand of candidates) {
    if (remaining <= 0.001) break;
    const route = canTransportGoodsBetweenPlots(state, cand.srcPlot, dstPlot, player.id, partnerId);
    if (!route.reachable || route.mode === 'blocked') continue;

    const take = consumePlotWarehouseStock(player, cand.locPlotId, resource, remaining);
    if (take > 0) {
      remaining -= take;
      totalConsumed += take;
      deliveries.push({
        fromPlotId: route.fromPlotId || cand.locPlotId,
        mode: route.mode,
        qty: take,
      });
    }
  }

  if (remaining > 0.001) {
    const unlocatedTake = consumeUnlocatedWarehouseStock(player, resource, remaining);
    if (unlocatedTake > 0) {
      remaining -= unlocatedTake;
      totalConsumed += unlocatedTake;
      deliveries.push({
        fromPlotId: dstPlot.id,
        mode: 'road',
        qty: unlocatedTake,
      });
    }
  }

  return { consumed: Number(totalConsumed.toFixed(2)), deliveries };
}

function appendLogisticsDispatchVehicles(
  state: GameState,
  plotsByCoord: Map<string, Plot>,
  vehicles: Vehicle[],
  routeLines: TransportRouteLine[]
): void {
  const plotsById = new Map<string, Plot>();
  for (const p of state.plots) plotsById.set(p.id, p);

  const seenRoutes = new Set<string>();

  for (const fd of (state.fuelDeliveries ?? []).slice(0, 20)) {
    const src = plotsById.get(fd.fromPlotId);
    const dst = plotsById.get(fd.toPlotId);
    if (!src || !dst) continue;
    const key = `fuel|${fd.fromPlotId}|${fd.toPlotId}|${fd.resource}`;
    if (seenRoutes.has(key)) continue;
    seenRoutes.add(key);

    if (fd.mode === 'road') {
      const roadRoute = computeWeightedRoadRouteWithIndex(src, dst, fd.ownerId, plotsByCoord, true, state);
      if (roadRoute && roadRoute.path.length >= 2) {
        vehicles.push({
          id: `fuel_trk_${fd.fromPlotId}_${fd.toPlotId}`,
          sourcePlotId: src.id,
          destinationPlotId: dst.id,
          routePlotIds: roadRoute.path,
          routeSegment: (state.time.tick + vehicles.length) % Math.max(1, roadRoute.path.length - 1),
          progress: 0.25,
          speed: roadRoute.usesHighway ? 1.85 : 1.4,
          type: 'truck',
          cargo: fd.resource,
          ownerId: fd.ownerId,
        });
      }
    } else if (fd.mode === 'sea') {
      const seaPath = computeSeaRoute(src, dst, plotsByCoord);
      if (seaPath.length >= 2) {
        vehicles.push({
          id: `fuel_ship_${fd.fromPlotId}_${fd.toPlotId}`,
          sourcePlotId: src.id,
          destinationPlotId: dst.id,
          routePlotIds: seaPath,
          routeSegment: 0,
          progress: 0.2,
          speed: 1.05,
          type: 'ship',
          cargo: fd.resource,
          ownerId: fd.ownerId,
        });
      }
    } else if (fd.mode === 'air') {
      vehicles.push({
        id: `fuel_air_${fd.fromPlotId}_${fd.toPlotId}`,
        sourcePlotId: src.id,
        destinationPlotId: dst.id,
        routePlotIds: [src.id, dst.id],
        routeSegment: 0,
        progress: 0.35,
        speed: 3.1,
        type: 'plane',
        cargo: fd.resource,
        ownerId: fd.ownerId,
      });
    }

    if (fd.ownerId === state.currentPlayerId) {
      routeLines.push({
        fromPlotId: src.id,
        toPlotId: dst.id,
        mode: fd.mode,
        ownerId: fd.ownerId,
      });
    }
  }

  for (const br of (state.b2bRoutes ?? []).slice(0, 10)) {
    const src = plotsById.get(br.fromPlotId);
    const dst = plotsById.get(br.toPlotId);
    if (!src || !dst) continue;
    const key = `b2b|${br.contractId}`;
    if (seenRoutes.has(key)) continue;
    seenRoutes.add(key);

    if (br.mode === 'road') {
      const roadRoute = computeWeightedRoadRouteWithIndex(src, dst, br.ownerId, plotsByCoord, true, state);
      if (roadRoute && roadRoute.path.length >= 2) {
        vehicles.push({
          id: `b2b_trk_${br.contractId}`,
          sourcePlotId: src.id,
          destinationPlotId: dst.id,
          routePlotIds: roadRoute.path,
          routeSegment: 0,
          progress: 0.4,
          speed: roadRoute.usesHighway ? 1.8 : 1.35,
          type: 'truck',
          cargo: br.resource,
          ownerId: br.ownerId,
        });
      }
    } else if (br.mode === 'sea') {
      const seaPath = computeSeaRoute(src, dst, plotsByCoord);
      if (seaPath.length >= 2) {
        vehicles.push({
          id: `b2b_ship_${br.contractId}`,
          sourcePlotId: src.id,
          destinationPlotId: dst.id,
          routePlotIds: seaPath,
          routeSegment: 0,
          progress: 0.25,
          speed: 1.0,
          type: 'ship',
          cargo: br.resource,
          ownerId: br.ownerId,
        });
      }
    } else if (br.mode === 'air') {
      vehicles.push({
        id: `b2b_air_${br.contractId}`,
        sourcePlotId: src.id,
        destinationPlotId: dst.id,
        routePlotIds: [src.id, dst.id],
        routeSegment: 0,
        progress: 0.45,
        speed: 3.1,
        type: 'plane',
        cargo: br.resource,
        ownerId: br.ownerId,
      });
    }

    routeLines.push({
      fromPlotId: src.id,
      toPlotId: dst.id,
      mode: br.mode,
      ownerId: br.ownerId,
    });
  }
}

/**
 * Rozlicza myto drogowe w czasie rzeczywistym, gdy transport graczy i botów AI
 * przejeżdża przez drogi i płatne autostrady innych właścicieli.
 */
export function processTollsAndLogisticsTick(state: GameState): void {
  if (state.plots.length === 0) return;

  const plotsByCoord = getPlotsByCoordCached(state);
  const livePlotsById = new Map<string, Plot>();
  for (const pl of state.plots) livePlotsById.set(pl.id, pl);
  const playerById = new Map<string, Player>();
  for (const pl of state.players) playerById.set(pl.id, pl);

  let urbanAnchor: Plot | undefined;
  const hqOrWarehouseAnchor = new Map<string, Plot>();
  const supplyByOwner = new Map<string, Plot[]>();

  for (const p of state.plots) {
    if (!urbanAnchor && p.terrain === 'urban') urbanAnchor = p;
    if (!p.ownerId || !p.building || !p.building.isActive || p.building.destroyedRuins) continue;
    const b = p.building;
    if (b.type === 'corporateHQ' || b.type === 'warehouse') {
      const prev = hqOrWarehouseAnchor.get(p.ownerId);
      if (!prev || b.type === 'corporateHQ') hqOrWarehouseAnchor.set(p.ownerId, p);
    }
    if (
      b.logisticsMode === 'road' &&
      (Object.keys(b.productionPerTick).length > 0 || Object.keys(b.consumptionPerTick).length > 0)
    ) {
      let arr = supplyByOwner.get(p.ownerId);
      if (!arr) {
        arr = [];
        supplyByOwner.set(p.ownerId, arr);
      }
      arr.push(p);
    }
  }
  if (!urbanAnchor) return;

  for (const player of state.players) {
    if (player.isEliminated) continue;
    const targetAnchor = hqOrWarehouseAnchor.get(player.id) ?? urbanAnchor;
    const supplyBuildings = supplyByOwner.get(player.id);
    if (!supplyBuildings || supplyBuildings.length === 0) continue;

    const roadPassesThisTick = new Map<string, number>();
    for (const srcPlot of supplyBuildings.slice(0, 8)) {
      const route = computeWeightedRoadRouteWithIndex(
        srcPlot,
        targetAnchor,
        player.id,
        plotsByCoord,
        false,
        state
      );
      if (!route || route.rivalTollPlots.length === 0) continue;

      for (const rp of route.rivalTollPlots) {
        const passes = roadPassesThisTick.get(rp.id) ?? 0;
        if (passes >= 3) continue;
        roadPassesThisTick.set(rp.id, passes + 1);

        const owner = rp.ownerId ? playerById.get(rp.ownerId) : undefined;
        if (!owner || owner.id === player.id || owner.isEliminated) continue;
        if (arePlayersAllied(state, player.id, owner.id)) continue;
        const tollCfg = TOLL_RATE_CONFIG[rp.tollRate ?? 'free'];
        const tollArchMult = getArchetypeDefinition(owner.archetype).modifiers.tollRevenueMult;
        const fee = Math.round((tollCfg?.feePerPass ?? 0) * tollArchMult);
        if (fee <= 0) continue;

        const actualFee = Math.min(Math.max(0, player.cash), fee);
        if (actualFee > 0) {
          player.cash -= actualFee;
          owner.cash += actualFee;
          owner.totalRevenueEarned += actualFee;
          const livePlot = livePlotsById.get(rp.id) ?? rp;
          livePlot.tollRevenueTotal = (livePlot.tollRevenueTotal ?? 0) + actualFee;
          if (owner.statsAccum) {
            owner.statsAccum.tollEarned = (owner.statsAccum.tollEarned ?? 0) + actualFee;
          }

          owner.lastTickRevenueByCategory['Opłaty Drogowe (Myto)'] =
            (owner.lastTickRevenueByCategory['Opłaty Drogowe (Myto)'] ?? 0) + actualFee;
          player.lastTickCostsByCategory['Logistyka i Media'] =
            (player.lastTickCostsByCategory['Logistyka i Media'] ?? 0) + actualFee;
        }
      }
    }
  }
}

/**
 * Oblicza czas reakcji służb (w cyklach) dla każdej działki na potrzeby heatmapy
 * "Czas Reakcji Służb" (z użyciem Dijkstry po drogach i autostradach + śmigłowców).
 */
export function computeEmergencyResponseEtaGrid(
  state: GameState,
  playerId: string
): void {
  const plotsByCoord = getPlotsByCoordCached(state);
  const etaCached = cachedEtaByPlayer.get(playerId);
  if (etaCached) {
    for (const p of state.plots) p.responseEta = etaCached[p.id] ?? 99;
    return;
  }

  const stations = state.plots.filter(
    (p) =>
      p.ownerId === playerId &&
      p.building &&
      p.building.isActive &&
      (p.building.type === 'fireStation' ||
        p.building.type === 'hospital' ||
        p.building.type === 'hazmatBase' ||
        p.building.type === 'policeStation')
  );

  if (stations.length === 0) {
    for (const p of state.plots) p.responseEta = 99;
    return;
  }

  const heliStations = stations.filter((s) =>
    hasBuildingTechDone(s.building, (n) => Boolean(n.effects.helicopterDispatch))
  );

  // Dijkstra z wielu stacji jednocześnie dla sieci dróg
  const roadEta = new Map<string, number>();
  const q: { plot: Plot; eta: number }[] = [];

  for (const st of stations) {
    const startRoads = isRoadPassableFor(st, playerId, state)
      ? [st]
      : getAdjacentPassableRoads(st, plotsByCoord, playerId, state);
    for (const sr of startRoads) {
      const baseCost = sr.roadType === 'highway' ? 0.35 : 0.75;
      if (baseCost < (roadEta.get(sr.id) ?? Infinity)) {
        roadEta.set(sr.id, baseCost);
        q.push({ plot: sr, eta: baseCost });
      }
    }
  }

  while (q.length > 0) {
    let minIdx = 0;
    for (let i = 1; i < q.length; i++) {
      if (q[i].eta < q[minIdx].eta) minIdx = i;
    }
    const { plot: cur, eta: curEta } = q.splice(minIdx, 1)[0];
    if (curEta > (roadEta.get(cur.id) ?? Infinity)) continue;

    for (const [dx, dy] of DIRS) {
      const nb = plotsByCoord.get(`${cur.gridX + dx}_${cur.gridY + dy}`);
      if (!nb || !isRoadPassableFor(nb, playerId, state)) continue;
      const step = nb.roadType === 'highway' ? 0.35 : 0.75;
      const nextEta = curEta + step;
      if (nextEta < (roadEta.get(nb.id) ?? Infinity)) {
        roadEta.set(nb.id, nextEta);
        q.push({ plot: nb, eta: nextEta });
      }
    }
  }

  const savedEta: Record<string, number> = {};
  for (const p of state.plots) {
    if (p.terrain === 'water') {
      p.responseEta = 99;
      savedEta[p.id] = 99;
      continue;
    }

    let bestEta = 99;
    // Bezpośrednia obecność stacji na działce lub obok niej
    for (const st of stations) {
      if (Math.abs(st.gridX - p.gridX) + Math.abs(st.gridY - p.gridY) <= 1) {
        bestEta = 1;
        break;
      }
    }

    if (bestEta > 1) {
      const ownRoadEta = roadEta.get(p.id);
      if (ownRoadEta !== undefined) {
        bestEta = Math.min(bestEta, Math.max(1, Math.round(ownRoadEta)));
      }
      for (const [dx, dy] of DIRS) {
        const nb = plotsByCoord.get(`${p.gridX + dx}_${p.gridY + dy}`);
        if (nb) {
          const nbEta = roadEta.get(nb.id);
          if (nbEta !== undefined) {
            bestEta = Math.min(bestEta, Math.max(1, Math.round(nbEta + 0.5)));
          }
        }
      }
    }

    // Jeśli którakolwiek stacja ma śmigłowce/drony — dolot nad brakami dróg!
    for (const hs of heliStations) {
      const d = Math.hypot(hs.gridX - p.gridX, hs.gridY - p.gridY);
      bestEta = Math.min(bestEta, Math.max(1, Math.round(d * 0.45)));
    }

    p.responseEta = bestEta;
    savedEta[p.id] = bestEta;
  }
  cachedEtaByPlayer.set(playerId, savedEta);
}

function computeSeaRoute(
  srcPort: Plot,
  dstWaterOrPort: Plot,
  plotsByCoord: Map<string, Plot>
): string[] {
  const findWaterAdj = (p: Plot) => {
    for (const [dx, dy] of DIRS) {
      const nb = plotsByCoord.get(`${p.gridX + dx}_${p.gridY + dy}`);
      if (isWaterPlot(nb)) return nb!;
    }
    return null;
  };

  const wStart = findWaterAdj(srcPort);
  const wEnd = isWaterPlot(dstWaterOrPort) ? dstWaterOrPort : findWaterAdj(dstWaterOrPort);
  if (!wStart || !wEnd) return [srcPort.id, dstWaterOrPort.id];

  const q: Plot[] = [wStart];
  const parent = new Map<string, string | null>();
  parent.set(wStart.id, null);
  let found = wStart.id === wEnd.id;

  while (q.length > 0 && !found) {
    const cur = q.shift()!;
    for (const [dx, dy] of DIRS) {
      const nb = plotsByCoord.get(`${cur.gridX + dx}_${cur.gridY + dy}`);
      if (!nb || !isWaterPlot(nb) || parent.has(nb.id)) continue;
      parent.set(nb.id, cur.id);
      if (nb.id === wEnd.id) {
        found = true;
        break;
      }
      q.push(nb);
    }
  }

  if (!found) return [srcPort.id, dstWaterOrPort.id];

  const chain: string[] = [];
  let cur: string | null = wEnd.id;
  while (cur !== null) {
    chain.unshift(cur);
    cur = parent.get(cur) ?? null;
  }
  return [srcPort.id, ...chain, dstWaterOrPort.id];
}

export function syncVehiclesForWorld(state: GameState): void {
  const activePlots = state.plots.filter((p) => p.building && p.building.isActive);
  const roadPlots = state.plots.filter((p) => p.hasRoad);
  const waterPlots = state.plots.filter((p) => isWaterPlot(p));

  const plotsByCoord = getPlotsByCoordCached(state);

  const vehicles: Vehicle[] = [];
  const routeLines: TransportRouteLine[] = [];

  // 1. Aktywne wyjazdy alarmowe służb (Straż, HAZMAT, Karetki, Policja, Śmigłowce)
  for (const disp of state.dispatches ?? []) {
    if (disp.status === 'queued') continue;
    const stPlot = state.plots.find((p) => p.id === disp.stationPlotId);
    const targetPlot = state.plots.find((p) => p.id === disp.targetPlotId);
    if (!stPlot || !targetPlot) continue;

    const ownerId = stPlot.ownerId ?? 'neutral';
    const vehType: Vehicle['type'] = disp.usesHelicopter
      ? 'helicopter'
      : disp.serviceKind === 'fire'
        ? 'fireTruck'
        : disp.serviceKind === 'hazmat'
          ? 'hazmatTruck'
          : disp.serviceKind === 'medical'
            ? 'ambulance'
            : 'policeCar';

    const routeRes = disp.usesHelicopter
      ? null
      : computeWeightedRoadRouteWithIndex(stPlot, targetPlot, ownerId, plotsByCoord, true, state);

    const routePath = routeRes ? routeRes.path : [stPlot.id, targetPlot.id];
    const progressRatio =
      disp.status === 'on_scene'
        ? 0.95
        : Math.max(0.08, Math.min(0.92, 1 - disp.etaTicks / Math.max(1, disp.totalEtaTicks)));

    vehicles.push({
      id: `disp_${disp.id}`,
      sourcePlotId: stPlot.id,
      destinationPlotId: targetPlot.id,
      routePlotIds: routePath,
      routeSegment: Math.min(routePath.length - 2, Math.floor(progressRatio * (routePath.length - 1))),
      progress: progressRatio,
      speed: disp.usesHelicopter ? 1.8 : 2.6,
      type: vehType,
      cargo: null,
      ownerId,
    });
  }

  // 2. Patrole prewencyjne Policji PPP na całej sieci dróg
  const policeStations = activePlots.filter((p) => p.building?.type === 'policeStation');
  for (const ps of policeStations.slice(0, 6)) {
    if (roadPlots.length < 2) break;
    const ownerId = ps.ownerId ?? 'neutral';
    const patrolCount = Math.min(2, ps.building?.fleetSize ?? 1);
    for (let i = 0; i < patrolCount; i++) {
      const dst = roadPlots[(i * 7 + state.time.tick) % roadPlots.length];
      if (!dst || dst.id === ps.id) continue;
      const routeRes = computeWeightedRoadRouteWithIndex(ps, dst, ownerId, plotsByCoord, true, state);
      if (!routeRes) continue;
      vehicles.push({
        id: `patrol_${ps.id}_${i}`,
        sourcePlotId: ps.id,
        destinationPlotId: dst.id,
        routePlotIds: routeRes.path,
        routeSegment: 0,
        progress: (i * 0.33) % 1,
        speed: 1.65,
        type: 'policeCar',
        cargo: null,
        ownerId,
      });
    }
  }

  // 3. Statki towarowe z Portów Towarowych
  const ports = activePlots.filter((p) => p.building?.type === 'cargoPort');
  for (const port of ports) {
    if (waterPlots.length === 0) break;
    const remoteWater = waterPlots[Math.floor(waterPlots.length * 0.7)] ?? waterPlots[0];
    const targetPort = ports.find((p) => p.id !== port.id && p.ownerId === port.ownerId) ?? remoteWater;
    const seaRoute = computeSeaRoute(port, targetPort, plotsByCoord);
    vehicles.push({
      id: `ship_${port.id}`,
      sourcePlotId: port.id,
      destinationPlotId: targetPort.id,
      routePlotIds: seaRoute,
      routeSegment: 0,
      progress: Math.random() * 0.5,
      speed: 1.15,
      type: 'ship',
      cargo: 'ironOre',
      ownerId: port.ownerId ?? 'neutral',
    });
    routeLines.push({
      fromPlotId: port.id,
      toPlotId: targetPort.id,
      mode: 'sea',
      ownerId: port.ownerId ?? 'neutral',
    });
  }

  // 4. Samoloty Cargo i Pasażerskie VIP z Lotnisk
  const airports = activePlots.filter(
    (p) => p.building?.type === 'cargoAirport' || p.building?.type === 'passengerTerminal'
  );
  for (const ap of airports) {
    const targets = activePlots.filter((p) => p.id !== ap.id && p.ownerId === ap.ownerId);
    const dst = targets[0] ?? activePlots.find((p) => p.id !== ap.id);
    if (!dst) continue;
    const isPassengerVip = ap.building?.type === 'passengerTerminal';
    vehicles.push({
      id: `plane_${ap.id}`,
      sourcePlotId: ap.id,
      destinationPlotId: dst.id,
      routePlotIds: [ap.id, dst.id],
      routeSegment: 0,
      progress: Math.random() * 0.6,
      speed: isPassengerVip ? 0.5 : 0.42,
      type: 'plane',
      cargo: isPassengerVip ? null : 'semiconductors',
      ownerId: ap.ownerId ?? 'neutral',
    });
    routeLines.push({
      fromPlotId: ap.id,
      toPlotId: dst.id,
      mode: 'air',
      ownerId: ap.ownerId ?? 'neutral',
    });
  }

  // 4b. Zajezdnie Autobusowe, Stacje Metra i Dworce Kolejowe — gwarantowane animowane kursy pasażerskie
  const busDepots = activePlots.filter((p) => p.building?.type === 'busDepot');
  for (const bd of busDepots.slice(0, 6)) {
    if (roadPlots.length < 2) break;
    const ownerId = bd.ownerId ?? 'neutral';
    const commercialTargets = activePlots.filter(
      (p) =>
        p.id !== bd.id &&
        (p.building?.category === 'real_estate' ||
          p.building?.category === 'attractions' ||
          p.building?.type === 'officeTower')
    );
    const dstPool = commercialTargets.length > 0 ? commercialTargets : roadPlots;
    const dst = dstPool[state.time.tick % dstPool.length];
    if (!dst || dst.id === bd.id) continue;
    const routeRes = computeWeightedRoadRouteWithIndex(bd, dst, ownerId, plotsByCoord, true, state);
    if (routeRes) {
      vehicles.push({
        id: `pax_bus_${bd.id}`,
        sourcePlotId: bd.id,
        destinationPlotId: dst.id,
        routePlotIds: routeRes.path,
        routeSegment: 0,
        progress: Math.random() * 0.5,
        speed: 1.9,
        type: 'bus',
        cargo: null,
        ownerId,
      });
    }
  }

  const railStations = activePlots.filter(
    (p) => p.building?.type === 'metroStation' || p.building?.type === 'trainStation'
  );
  for (const rs of railStations.slice(0, 6)) {
    const targets = activePlots.filter(
      (p) =>
        p.id !== rs.id &&
        (p.building?.type === 'metroStation' ||
          p.building?.type === 'trainStation' ||
          p.building?.category === 'real_estate' ||
          p.building?.category === 'attractions')
    );
    const dst = targets[0] ?? activePlots.find((p) => p.id !== rs.id);
    if (!dst) continue;
    const isMetro = rs.building?.type === 'metroStation';
    vehicles.push({
      id: `rail_${rs.id}`,
      sourcePlotId: rs.id,
      destinationPlotId: dst.id,
      routePlotIds: [rs.id, dst.id],
      routeSegment: 0,
      progress: Math.random() * 0.5,
      speed: isMetro ? 1.4 : 1.0,
      type: isMetro ? 'metro' : 'train',
      cargo: null,
      ownerId: rs.ownerId ?? 'neutral',
    });
  }

  // 5. Ciężarówki i autobusy po ważonych trasach Dijkstry (z pominięciem zablokowanych dróg!)
  const roadConnectedBuildings = activePlots.filter((p) => p.building?.hasRoadConnection);
  const maxRoadVehicles = Math.min(14, Math.max(2, roadConnectedBuildings.length * 2));
  let attempts = 0;

  while (
    vehicles.length < maxRoadVehicles + ports.length + airports.length + Math.min(6, policeStations.length) &&
    attempts < 36 &&
    roadConnectedBuildings.length > 0 &&
    roadPlots.length >= 2
  ) {
    attempts++;
    const src = roadConnectedBuildings[Math.floor(Math.random() * roadConnectedBuildings.length)];
    const ownerId = src.ownerId ?? 'neutral';
    const sameOwner = roadConnectedBuildings.filter((p) => p.id !== src.id && p.ownerId === src.ownerId);
    const dstPool = sameOwner.length > 0 ? sameOwner : roadPlots;
    const dst = dstPool[Math.floor(Math.random() * dstPool.length)];
    if (!dst || dst.id === src.id) continue;

    const routeRes = computeWeightedRoadRouteWithIndex(src, dst, ownerId, plotsByCoord, false, state);
    if (!routeRes) continue;

    const producedKeys = Object.keys(src.building?.productionPerTick ?? {}) as ResourceType[];
    const isBus = producedKeys.length === 0 || Math.random() < 0.3;

    vehicles.push({
      id: `veh_${attempts}_${src.id}`,
      sourcePlotId: src.id,
      destinationPlotId: dst.id,
      routePlotIds: routeRes.path,
      routeSegment: Math.floor(Math.random() * Math.max(1, routeRes.path.length - 1)),
      progress: Math.random() * 0.5,
      speed: (isBus ? 1.75 : 1.3) * (routeRes.usesHighway ? 1.45 : 1.0),
      type: isBus ? 'bus' : 'truck',
      cargo: isBus ? null : producedKeys[0] ?? 'steel',
      ownerId,
    });

    if (src.ownerId === state.currentPlayerId && sameOwner.length > 0) {
      routeLines.push({
        fromPlotId: src.id,
        toPlotId: dst.id,
        mode: 'road',
        ownerId: src.ownerId,
      });
    }
  }

  appendLogisticsDispatchVehicles(state, plotsByCoord, vehicles, routeLines);

  state.vehicles = vehicles.slice(0, 32);
  state.transportLines = routeLines.slice(0, 18);
}

export function stepVehiclePositions(
  vehicles: Vehicle[],
  deltaSeconds: number,
  speedMultiplier: number
): void {
  if (speedMultiplier <= 0) return;
  const effMult = Math.min(3.5, Math.max(0.7, Math.sqrt(speedMultiplier)));

  for (const v of vehicles) {
    const route = v.routePlotIds;
    if (!route || route.length < 2) continue;
    v.progress += v.speed * deltaSeconds * effMult;
    while (v.progress >= 1) {
      v.progress -= 1;
      v.routeSegment += 1;
      if (v.routeSegment >= route.length - 1) {
        v.routePlotIds = [...route].reverse();
        v.routeSegment = 0;
        const tmp = v.sourcePlotId;
        v.sourcePlotId = v.destinationPlotId;
        v.destinationPlotId = tmp;
      }
    }
  }
}
