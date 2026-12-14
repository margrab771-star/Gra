import { SERVICE_VEHICLE_COST } from '../config/gameConfig';
import { getCurrentLanguage } from '../i18n';
import { formatGameDate, formatMoney } from '../utils/formatters';
import { getBuildingDoneTechNodes, hasBuildingTechDone } from './buildingTechUtils';
import { handleBuildingDestructionInsurance } from './BuildingSystem';
import { getPlayerGlobalTechModifiers } from './EconomyEngine';
import { recalculateSpatialNetwork } from './PlotSystem';
import { computeWeightedRoadRouteWithIndex } from './TransportSystem';
import type {
  Building,
  BuildingType,
  EmergencyServiceKind,
  GameState,
  HazardState,
  Player,
  Plot,
  ServiceDispatch,
} from './types';

export const POLICE_SAFE_ETA_TICKS = 3;

export const POLICE_PROTECTED_BUILDING_TYPES: ReadonlySet<BuildingType> = new Set([
  'jewelryWorkshop',
  'jewelryLuxury',
  'investmentBank',
  'casino',
  'resort',
  'shoppingMall',
]);

export function isPoliceProtectedBuildingType(type: BuildingType): boolean {
  return POLICE_PROTECTED_BUILDING_TYPES.has(type);
}

export interface SafetyCoverage {
  hasFireStation: boolean;
  fireStationPlotId?: string;
  fireEta?: number;
  hasHazmat: boolean;
  hazmatPlotId?: string;
  hazmatEta?: number;
  hasHospital: boolean;
  hospitalPlotId?: string;
  hospitalEta?: number;
  hasPolice: boolean;
  policePlotId?: string;
  policeEta?: number;
  policePatrolRatio: number;
}

export function getStationEffectiveMaxFleet(b: Building): number {
  const base = b.maxFleetSize ?? 3;
  const bonus = getBuildingDoneTechNodes(b).reduce(
    (acc, n) => acc + (n.effects.fleetCapacityBonus ?? 0),
    0
  );
  return base + bonus;
}

export function getStationSpeedMultiplier(b: Building): number {
  const bonus = getBuildingDoneTechNodes(b).reduce(
    (acc, n) => acc + (n.effects.fleetSpeedBonus ?? 0),
    0
  );
  return 1 + bonus;
}

export function stationCanHandleKind(b: Building, serviceKind: EmergencyServiceKind): boolean {
  if (!b.isActive) return false;
  if (serviceKind === 'fire') return b.type === 'fireStation';
  if (serviceKind === 'hazmat') {
    return (
      b.type === 'hazmatBase' ||
      (b.type === 'fireStation' &&
        hasBuildingTechDone(b, (t) => Boolean(t.effects.hazmatUnlocked)))
    );
  }
  if (serviceKind === 'medical') return b.type === 'hospital';
  if (serviceKind === 'police') return b.type === 'policeStation';
  return false;
}

export function getServiceKindForHazard(kind: HazardState['kind']): EmergencyServiceKind {
  if (kind === 'fire') return 'fire';
  if (kind === 'chemical_leak' || kind === 'radiation') return 'hazmat';
  if (kind === 'medical_accident') return 'medical';
  return 'police';
}

export function buyServiceVehicleForPlayer(
  building: Building,
  player: Player
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (
    building.type !== 'fireStation' &&
    building.type !== 'hazmatBase' &&
    building.type !== 'hospital' &&
    building.type !== 'policeStation'
  ) {
    return {
      ok: false,
      error: en
        ? 'This facility does not maintain an emergency vehicle fleet.'
        : 'Ten obiekt nie utrzymuje floty pojazdów służb.',
    };
  }
  const kind: EmergencyServiceKind =
    building.type === 'fireStation'
      ? 'fire'
      : building.type === 'hazmatBase'
        ? 'hazmat'
        : building.type === 'hospital'
          ? 'medical'
          : 'police';

  const cur = building.fleetSize ?? 1;
  const cap = getStationEffectiveMaxFleet(building);
  if (cur >= cap) {
    return {
      ok: false,
      error: en
        ? `Garage capacity reached (${cur}/${cap}). Expand garages in the building tech tree!`
        : `Osiągnięto limit garaży (${cur}/${cap}). Rozbuduj garaże w drzewku budynku!`,
    };
  }
  const cost = SERVICE_VEHICLE_COST[kind];
  if (player.cash < cost) {
    return {
      ok: false,
      error: en
        ? `Insufficient cash to purchase vehicle (${formatMoney(cost)}).`
        : `Brak gotówki na zakup pojazdu (${formatMoney(cost)}).`,
    };
  }
  player.cash -= cost;
  building.fleetSize = cur + 1;
  cachedHazardIndexKey = '';
  return { ok: true };
}

export interface HazardTickIndex {
  plotsByCoord: Map<string, Plot>;
  stationPlotsByOwner: Map<string, Plot[]>;
  riskyCountByOwner: Map<string, number>;
  hasHospitalByOwner: Map<string, boolean>;
  policePatrolRatioByOwner: Map<string, number>;
}

let cachedHazardIndexKey = '';
let cachedHazardTickIndex: HazardTickIndex | null = null;
let cachedHazardPlotsById: Map<string, Plot> | null = null;
let cachedHazardPlayersById: Map<string, Player> | null = null;

function getOrBuildHazardTickIndex(state: GameState): {
  tickIndex: HazardTickIndex;
  plotsById: Map<string, Plot>;
  playersById: Map<string, Player>;
} {
  const key = `${state.matchId ?? ''}|${state.time.tick}|${state.networkRevision ?? 0}|${state.plots.length}|${state.players.length}`;
  if (cachedHazardIndexKey === key && cachedHazardTickIndex && cachedHazardPlotsById && cachedHazardPlayersById) {
    return {
      tickIndex: cachedHazardTickIndex,
      plotsById: cachedHazardPlotsById,
      playersById: cachedHazardPlayersById,
    };
  }

  const plotsById = new Map<string, Plot>();
  const plotsByCoord = new Map<string, Plot>();
  const playersById = new Map<string, Player>();
  const stationPlotsByOwner = new Map<string, Plot[]>();
  const riskyCountByOwner = new Map<string, number>();
  const hasHospitalByOwner = new Map<string, boolean>();
  const policeFleetByOwner = new Map<string, number>();

  for (const pl of state.players) {
    playersById.set(pl.id, pl);
  }
  for (const p of state.plots) {
    plotsById.set(p.id, p);
    plotsByCoord.set(`${p.gridX}_${p.gridY}`, p);
    const b = p.building;
    if (p.ownerId && b && b.isActive && !b.destroyedRuins) {
      const t = b.type;
      if (t === 'fireStation' || t === 'hazmatBase' || t === 'hospital' || t === 'policeStation') {
        let arr = stationPlotsByOwner.get(p.ownerId);
        if (!arr) {
          arr = [];
          stationPlotsByOwner.set(p.ownerId, arr);
        }
        arr.push(p);
        if (t === 'hospital') hasHospitalByOwner.set(p.ownerId, true);
        if (t === 'policeStation') {
          policeFleetByOwner.set(p.ownerId, (policeFleetByOwner.get(p.ownerId) ?? 0) + (b.fleetSize ?? 1));
        }
      }
      if (t === 'casino' || t === 'jewelryWorkshop' || t === 'investmentBank' || t === 'resort' || t === 'warehouse') {
        riskyCountByOwner.set(p.ownerId, (riskyCountByOwner.get(p.ownerId) ?? 0) + 1);
      }
    }
  }

  const policePatrolRatioByOwner = new Map<string, number>();
  for (const [oid, fleet] of policeFleetByOwner.entries()) {
    const risky = Math.max(1, riskyCountByOwner.get(oid) ?? 0);
    policePatrolRatioByOwner.set(oid, Math.min(1.5, fleet / risky));
  }

  const tickIndex: HazardTickIndex = {
    plotsByCoord,
    stationPlotsByOwner,
    riskyCountByOwner,
    hasHospitalByOwner,
    policePatrolRatioByOwner,
  };

  cachedHazardIndexKey = key;
  cachedHazardTickIndex = tickIndex;
  cachedHazardPlotsById = plotsById;
  cachedHazardPlayersById = playersById;

  return { tickIndex, plotsById, playersById };
}

/**
 * Służby bez sztywnego zasięgu — działa cała sieć drogowa mapy (Dijkstra)
 * plus śmigłowce LPR / drony po ulepszeniu drzewka budynku.
 */
export function getSafetyCoverageForPlot(
  state: GameState,
  playerId: string,
  targetPlot: Plot,
  tickIndex?: HazardTickIndex
): SafetyCoverage {
  const idx = tickIndex ?? getOrBuildHazardTickIndex(state).tickIndex;
  const plotsByCoord = idx.plotsByCoord;
  const ownerStations = idx.stationPlotsByOwner.get(playerId) ?? [];
  const riskyCount = Math.max(1, idx.riskyCountByOwner.get(playerId) ?? 0);

  let fireStationPlotId: string | undefined;
  let fireEta: number | undefined;
  let hazmatPlotId: string | undefined;
  let hazmatEta: number | undefined;
  let hospitalPlotId: string | undefined;
  let hospitalEta: number | undefined;
  let policePlotId: string | undefined;
  let totalPoliceFleet = 0;

  const findBestForKind = (
    kind: EmergencyServiceKind
  ): { plotId?: string; eta?: number } => {
    let bestId: string | undefined;
    let bestEta = Infinity;

    for (const p of ownerStations) {
      if (!p.building || !stationCanHandleKind(p.building, kind)) {
        continue;
      }
      if (kind === 'police') {
        totalPoliceFleet += p.building.fleetSize ?? 1;
      }
      const hasHeli = hasBuildingTechDone(p.building, (n) => Boolean(n.effects.helicopterDispatch));
      const speedMult = getStationSpeedMultiplier(p.building);

      let eta = Infinity;
      if (p.id === targetPlot.id || Math.abs(p.gridX - targetPlot.gridX) + Math.abs(p.gridY - targetPlot.gridY) <= 1) {
        eta = 1;
      } else {
        const route = computeWeightedRoadRouteWithIndex(p, targetPlot, playerId, plotsByCoord, true);
        if (route) {
          eta = Math.max(1, Math.round(route.etaTicks / speedMult));
        }
        if (hasHeli) {
          const directDist = Math.hypot(p.gridX - targetPlot.gridX, p.gridY - targetPlot.gridY);
          eta = Math.min(eta, Math.max(1, Math.round((directDist * 0.45) / speedMult)));
        }
      }

      if (eta < bestEta) {
        bestEta = eta;
        bestId = p.id;
      }
    }

    return bestId ? { plotId: bestId, eta: bestEta } : {};
  };

  const fireRes = findBestForKind('fire');
  fireStationPlotId = fireRes.plotId;
  fireEta = fireRes.eta;

  const hazRes = findBestForKind('hazmat');
  hazmatPlotId = hazRes.plotId;
  hazmatEta = hazRes.eta;

  const medRes = findBestForKind('medical');
  hospitalPlotId = medRes.plotId;
  hospitalEta = medRes.eta;

  const polRes = findBestForKind('police');
  policePlotId = polRes.plotId;
  const policeEta = polRes.eta;
  // Napad niszczy niechroniony obiekt w 4. turze — Policja daje bezpieczną ochronę WYŁĄCZNIE gdy dotrze w <= 3 tury!
  const hasPoliceWithinReach = Boolean(policePlotId) && (policeEta ?? 99) <= POLICE_SAFE_ETA_TICKS;

  return {
    hasFireStation: Boolean(fireStationPlotId),
    fireStationPlotId,
    fireEta,
    hasHazmat: Boolean(hazmatPlotId),
    hazmatPlotId,
    hazmatEta,
    hasHospital: Boolean(hospitalPlotId),
    hospitalPlotId,
    hospitalEta,
    hasPolice: hasPoliceWithinReach,
    policePlotId,
    policeEta,
    policePatrolRatio: totalPoliceFleet > 0 ? Math.min(1.5, totalPoliceFleet / riskyCount) : 0,
  };
}

function countActiveDispatchesFromStation(
  state: GameState,
  stationPlotId: string
): number {
  return (state.dispatches ?? []).filter(
    (d) => d.stationPlotId === stationPlotId && d.status !== 'queued'
  ).length;
}

export function triggerHazardForBuilding(
  building: Building,
  kind: HazardState['kind'],
  coverage?: SafetyCoverage,
  state?: GameState,
  targetPlot?: Plot
): void {
  if (building.activeHazard) return;

  const serviceKind = getServiceKindForHazard(kind);
  const responderId =
    serviceKind === 'fire'
      ? coverage?.fireStationPlotId
      : serviceKind === 'hazmat'
        ? coverage?.hazmatPlotId
        : serviceKind === 'medical'
          ? coverage?.hospitalPlotId
          : coverage?.hasPolice
            ? coverage?.policePlotId
            : undefined;

  const eta =
    serviceKind === 'fire'
      ? coverage?.fireEta
      : serviceKind === 'hazmat'
        ? coverage?.hazmatEta
        : serviceKind === 'medical'
          ? coverage?.hospitalEta
          : serviceKind === 'police'
            ? coverage?.policeEta
            : undefined;

  let dispatchedStatus: ServiceDispatch['status'] = 'queued';
  let dispatchEta = eta ?? 6;
  let usesHeli = false;

  if (state && targetPlot && responderId) {
    const stPlot = state.plots.find((p) => p.id === responderId);
    if (stPlot?.building) {
      const busyCount = countActiveDispatchesFromStation(state, responderId);
      const fleet = stPlot.building.fleetSize ?? 1;
      usesHeli = hasBuildingTechDone(stPlot.building, (n) => Boolean(n.effects.helicopterDispatch));
      if (busyCount < fleet) {
        dispatchedStatus = dispatchEta <= 1 ? 'on_scene' : 'en_route';
      }
      state.dispatches = state.dispatches ?? [];
      state.dispatches.push({
        id: `disp_${state.time.tick}_${targetPlot.id}`,
        targetPlotId: targetPlot.id,
        incidentKind: kind,
        serviceKind,
        stationPlotId: responderId,
        status: dispatchedStatus,
        etaTicks: dispatchedStatus === 'on_scene' ? 0 : dispatchEta,
        totalEtaTicks: Math.max(1, dispatchEta),
        usesHelicopter: usesHeli,
      });
    }
  } else if (responderId) {
    // Bez stanu (wywołania testowe jednostkowe bez kolejkowania floty)
    dispatchedStatus = 'on_scene';
  }

  const immediatelyContained = dispatchedStatus === 'on_scene';
  building.activeHazard = {
    kind,
    severity: immediatelyContained ? 1 : 2,
    ticksRemaining: immediatelyContained ? 4 : 10,
    contained: immediatelyContained,
    responderBuildingId: responderId,
    destructionProgress: 0,
  };
  building.status.onFire = kind === 'fire';
  building.status.hazmatIncident = kind === 'chemical_leak' || kind === 'radiation';
  building.status.robberyActive = kind === 'robbery';
}

export function processHazardsTick(state: GameState): void {
  if (!state.dispatches) state.dispatches = [];

  const { tickIndex, plotsById, playersById } = getOrBuildHazardTickIndex(state);
  const { plotsByCoord, hasHospitalByOwner, policePatrolRatioByOwner } = tickIndex;

  // 1. Przetwarzanie floty w drodze i kolejki zdarzeń
  const remainingDispatches: ServiceDispatch[] = [];
  for (const d of state.dispatches) {
    const targetPlot = plotsById.get(d.targetPlotId);
    const b = targetPlot?.building;
    if (!targetPlot || !b || !b.activeHazard) continue;

    if (d.status === 'queued') {
      const station = plotsById.get(d.stationPlotId);
      if (station?.building && station.building.isActive) {
        const busy = countActiveDispatchesFromStation(state, d.stationPlotId);
        if (busy < (station.building.fleetSize ?? 1)) {
          d.status = 'en_route';
        }
      }
    }

    if (d.status === 'en_route') {
      d.etaTicks = Math.max(0, d.etaTicks - 1);
      if (d.etaTicks <= 0) {
        d.status = 'on_scene';
        b.activeHazard.contained = true;
        b.activeHazard.ticksRemaining = Math.min(b.activeHazard.ticksRemaining, 3);
      }
    } else if (d.status === 'on_scene') {
      b.activeHazard.contained = true;
    }

    remainingDispatches.push(d);
  }
  state.dispatches = remainingDispatches;

  // 2. Przetwarzanie aktywnych incydentów i generowanie nowych (leniwe wyznaczanie trasy!)
  for (const plot of state.plots) {
    const b = plot.building;
    if (!b || !b.isActive || !b.ownerId || b.destroyedRuins) continue;
    const owner = playersById.get(b.ownerId);
    if (!owner) continue;

    if (b.activeHazard) {
      // Jeśli brakowało wyjazdu, a gracz zbudował/zwolnił pojazd lub stację — przypisz obsługę teraz!
      const sKind = getServiceKindForHazard(b.activeHazard.kind);
      const hasDisp = state.dispatches.some((d) => d.targetPlotId === plot.id);
      if (!hasDisp) {
        const coverage = getSafetyCoverageForPlot(state, owner.id, plot, tickIndex);
        const respId =
          sKind === 'fire'
            ? coverage.fireStationPlotId
            : sKind === 'hazmat'
              ? coverage.hazmatPlotId
              : sKind === 'medical'
                ? coverage.hospitalPlotId
                : coverage.policePlotId;
        if (respId) {
          const stPlot = plotsById.get(respId);
          if (stPlot?.building) {
            const busy = countActiveDispatchesFromStation(state, respId);
            const route = computeWeightedRoadRouteWithIndex(stPlot, plot, owner.id, plotsByCoord, true, state);
            const eta = route ? Math.max(1, Math.round(route.etaTicks / getStationSpeedMultiplier(stPlot.building))) : 3;
            const status = busy < (stPlot.building.fleetSize ?? 1) ? 'en_route' : 'queued';
            state.dispatches.push({
              id: `disp_${state.time.tick}_${plot.id}`,
              targetPlotId: plot.id,
              incidentKind: b.activeHazard.kind,
              serviceKind: sKind,
              stationPlotId: respId,
              status,
              etaTicks: eta,
              totalEtaTicks: eta,
              usesHelicopter: hasBuildingTechDone(stPlot.building, (t) => Boolean(t.effects.helicopterDispatch)),
            });
            b.activeHazard.responderBuildingId = respId;
          }
        }
      }

      if (b.activeHazard.kind === 'fire') {
        const dmg = b.activeHazard.contained ? 1.2 : 8.5;
        b.damagePercent = Math.min(98, b.damagePercent + dmg);
        b.activeHazard.destructionProgress = b.activeHazard.contained
          ? Math.max(0, (b.activeHazard.destructionProgress ?? 0) - 7)
          : Math.min(100, (b.activeHazard.destructionProgress ?? 0) + 14);
      } else if (b.activeHazard.kind === 'chemical_leak' || b.activeHazard.kind === 'radiation') {
        if (!b.activeHazard.contained) {
          const fine = 35_000;
          owner.cash -= fine;
          owner.lastTickTaxes.environmental += fine;
          b.damagePercent = Math.min(98, b.damagePercent + 5.0);
          b.activeHazard.destructionProgress = Math.min(100, (b.activeHazard.destructionProgress ?? 0) + 11);
          state.voterMood = Math.max(-100, state.voterMood - 2.0);
        } else {
          b.damagePercent = Math.min(98, b.damagePercent + 1.0);
          b.activeHazard.destructionProgress = Math.max(0, (b.activeHazard.destructionProgress ?? 0) - 6);
        }
      } else if (b.activeHazard.kind === 'robbery') {
        if (!b.activeHazard.contained) {
          const stolen = Math.min(Math.max(0, owner.cash), Math.round(18_000 + b.revenue * 0.65));
          owner.cash -= stolen;
          owner.lastTickCostsByCategory['Utrzymanie i Kary'] =
            (owner.lastTickCostsByCategory['Utrzymanie i Kary'] ?? 0) + stolen;
          b.damagePercent = Math.min(99, b.damagePercent + 16);
          if (isPoliceProtectedBuildingType(b.type)) {
            b.activeHazard.destructionProgress = Math.min(100, (b.activeHazard.destructionProgress ?? 0) + 28);
          }
        }
      } else if (b.activeHazard.kind === 'medical_accident') {
        if (!b.activeHazard.contained) {
          b.damagePercent = Math.min(95, b.damagePercent + 2.5);
        }
      }

      if ((b.activeHazard.destructionProgress ?? 0) >= 100) {
        const ruinKind = b.activeHazard.kind;
        b.ruinsCause =
          ruinKind === 'robbery'
            ? 'robbery'
            : ruinKind === 'fire'
              ? 'fire'
              : ruinKind === 'chemical_leak' || ruinKind === 'radiation'
                ? 'hazmat'
                : 'disaster';
        handleBuildingDestructionInsurance(b, owner, state);
        b.destroyedRuins = true;
        b.isActive = false;
        b.damagePercent = 100;
        b.condition = 0;
        b.workers = 0;
        b.efficiency = 0;
        b.revenue = 0;
        b.activeHazard = null;
        b.status.onFire = false;
        b.status.hazmatIncident = false;
        b.status.robberyActive = false;
        state.networkRevision = (state.networkRevision ?? 0) + 1;
        recalculateSpatialNetwork(state.plots);

        const en = getCurrentLanguage() === 'en';
        const isRobberyRuin = ruinKind === 'robbery';
        state.news = [
          {
            id: `ruins_${state.time.tick}_${b.id}`,
            headline: isRobberyRuin
              ? en
                ? `🚨 Facility Looted to RUINS: ${b.name} (${owner.companyName})`
                : `🚨 Obiekt Zrabowany i Obrócony w RUINY: ${b.name} (${owner.companyName})`
              : en
                ? `💥 Facility Reduced to RUINS: ${b.name} (${owner.companyName})`
                : `💥 Obiekt obrócił się w RUINY: ${b.name} (${owner.companyName})`,
            brief: isRobberyRuin
              ? en
                ? `Unchecked robbery without Police protection gutted ${b.name} at (${plot.gridX}, ${plot.gridY}). Insurance 0%; full rebuild or rubble clearing required.`
                : `Napad bez ochrony Policji całkowicie zdewastował ${b.name} na (${plot.gridX}, ${plot.gridY}). Polisa nie obowiązuje (0%); wymagana pełna odbudowa lub rozbiórka.`
              : en
                ? `Uncontained hazard completely destroyed the structure at (${plot.gridX}, ${plot.gridY}).`
                : `Nieugaszony incydent całkowicie zniszczył konstrukcję na działce (${plot.gridX}, ${plot.gridY}). Wymagane płatne uprzątnięcie gruzu lub odbudowa.`,
            fullText: isRobberyRuin
              ? en
                ? `Absence of an active Police Station left "${b.name}" defenseless during a major heist. Insurance paid 0% due to missing security.`
                : `Brak posterunku Policji pozostawił "${b.name}" bez ochrony podczas napadu. Ubezpieczyciel odmówił wypłaty (0%).`
              : en
                ? `Lack of emergency response led to the total loss of "${b.name}".`
                : `Brak sprawnej interwencji doprowadził do całkowitej destrukcji obiektu "${b.name}".`,
            analysis: isRobberyRuin
              ? en
                ? 'Build a Police Station covering jewelry, bank, casino, resort and mall districts.'
                : 'Zbuduj Posterunek Policji w zasięgu jubilerów, banków, kasyn, kurortów i galerii.'
              : en
                ? 'Build Fire/HAZMAT stations and upgrade roads or rescue choppers.'
                : 'Zbuduj remizy lub bazy HAZMAT oraz inwestuj w drogi i śmigłowce ratownicze.',
            hints: [
              en
                ? 'Use "Rebuild (100%)" or "Clear Ruins" in the building panel.'
                : 'Użyj przycisku "Odbuduj (100%)" lub "Uprzątnij Ruiny" w panelu działki.',
            ],
            type: 'negative' as const,
            dateLabel: formatGameDate(state.time),
            tick: state.time.tick,
            read: false,
            focusPlotId: plot.id,
          },
          ...state.news,
        ].slice(0, 35);
        continue;
      }

      b.condition = Math.max(5, 100 - b.damagePercent);
      b.activeHazard.ticksRemaining -= 1;

      if (b.activeHazard.ticksRemaining <= 0) {
        b.activeHazard = null;
        b.status.onFire = false;
        b.status.hazmatIncident = false;
        b.status.robberyActive = false;
      }
      continue;
    }

    if (state.time.tick < 12) continue;

    // Rzadsze pożary i skażenia HAZMAT — wyłącznie w obiektach wysokiego ryzyka
    const fireProne =
      b.type === 'coalPowerPlant' ||
      b.type === 'gasPowerPlant' ||
      b.type === 'wasteIncinerator' ||
      b.type === 'oilRefinery' ||
      b.type === 'steelMill' ||
      b.type === 'chemicalPlant' ||
      b.type === 'semiconductorFab' ||
      b.type === 'batteryFactory' ||
      b.type === 'weaponsComplex';
    const hazmatProne =
      b.type === 'chemicalPlant' ||
      b.type === 'oilRefinery' ||
      b.type === 'semiconductorFab' ||
      b.type === 'uraniumMine' ||
      b.type === 'uraniumEnrichment' ||
      b.type === 'nuclearPowerPlant' ||
      b.type === 'fusionReactor' ||
      b.type === 'batteryFactory';
    const heistProne = isPoliceProtectedBuildingType(b.type);

    const techMods = getPlayerGlobalTechModifiers(state, owner);
    const safetyReduction =
      Math.max(0.2, 1 - techMods.safetyBonus * 0.5) * (techMods.hasCrisisShield ? 0.65 : 1);
    const damageRisk = b.damagePercent > 45 ? 1.8 : 1.0;

    if (hazmatProne && Math.random() < 0.0022 * safetyReduction * damageRisk) {
      const coverage = getSafetyCoverageForPlot(state, owner.id, plot, tickIndex);
      const kind =
        b.type === 'uraniumMine' ||
        b.type === 'uraniumEnrichment' ||
        b.type === 'nuclearPowerPlant' ||
        b.type === 'fusionReactor'
          ? 'radiation'
          : 'chemical_leak';
      triggerHazardForBuilding(b, kind, coverage, state, plot);
      if (owner.id === state.currentPlayerId) {
        pushHazardNews(state, plot, owner, kind, Boolean(coverage.hazmatPlotId));
      }
    } else if (fireProne && Math.random() < 0.0028 * safetyReduction * damageRisk) {
      const coverage = getSafetyCoverageForPlot(state, owner.id, plot, tickIndex);
      triggerHazardForBuilding(b, 'fire', coverage, state, plot);
      if (owner.id === state.currentPlayerId) {
        pushHazardNews(state, plot, owner, 'fire', Boolean(coverage.fireStationPlotId));
      }
    } else if (heistProne) {
      const coverage = getSafetyCoverageForPlot(state, owner.id, plot, tickIndex);
      const crimeFactor = 0.4 + plot.crimeScore / 60;
      const patrolShield = coverage.hasPolice
        ? Math.max(0.18, 1 - (policePatrolRatioByOwner.get(owner.id) ?? 0) * 0.58)
        : 1.35;
      const crisisShieldRobberyMult = techMods.hasCrisisShield ? 0.72 : 1;
      if (Math.random() < 0.009 * crimeFactor * patrolShield * crisisShieldRobberyMult) {
        triggerHazardForBuilding(b, 'robbery', coverage, state, plot);
        if (owner.id === state.currentPlayerId) {
          pushHazardNews(state, plot, owner, 'robbery', coverage.hasPolice);
        }
      }
    } else if (
      (b.category === 'mining' || b.category === 'processing') &&
      Math.random() < (hasHospitalByOwner.get(owner.id) ? 0.002 : 0.005) * damageRisk
    ) {
      const coverage = getSafetyCoverageForPlot(state, owner.id, plot, tickIndex);
      triggerHazardForBuilding(b, 'medical_accident', coverage, state, plot);
    }
  }
}

function pushHazardNews(
  state: GameState,
  plot: Plot,
  owner: Player,
  kind: HazardState['kind'],
  hasStation: boolean
): void {
  const b = plot.building!;
  const label =
    kind === 'fire'
      ? 'Pożar w zakładzie'
      : kind === 'radiation'
        ? 'Incydent radiacyjny'
        : kind === 'robbery'
          ? 'Napad na obiekt wysokiego ryzyka'
          : kind === 'medical_accident'
            ? 'Wypadek przy pracy'
            : 'Wyciek chemiczny';

  state.news = [
    {
      id: `haz_${state.time.tick}_${b.id}`,
      headline: `${label}: ${b.name} (${owner.companyName})`,
      brief: hasStation
        ? `Najbliższa jednostka ze stacji ruszyła po sieci dróg na miejsce zdarzenia.`
        : `Brak odpowiedniej służby ratunkowej / policji! Zdarzenie generuje pełne straty.`,
      fullText: hasStation
        ? `System dyspozytorski wysłał wolny pojazd ratunkowy lub patrol na działkę (${plot.gridX}, ${plot.gridY}). Im lepsza sieć autostrad i większa flota, tym szybsza interwencja.`
        : `Brak wolnych pojazdów lub brak dróg utrudnia dotarcie na działkę (${plot.gridX}, ${plot.gridY}). Rozważ budowę Remizy, Szpitala, Policji, HAZMAT lub odblokowanie śmigłowców.`,
      analysis: 'Służby działają na całej mapie w oparciu o faktyczną sieć dróg i liczebność floty.',
      hints: ['Dokup pojazdy w panelu służby i łącz zakłady autostradami, aby skrócić czas dojazdu.'],
      type: hasStation ? ('neutral' as const) : ('negative' as const),
      dateLabel: formatGameDate(state.time),
      tick: state.time.tick,
      read: false,
      focusPlotId: plot.id,
    },
    ...state.news,
  ].slice(0, 35);
}
