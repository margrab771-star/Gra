import { GAME_CONFIG } from '../config/gameConfig';
import { BUILDING_DEFINITIONS } from '../data/buildings';
import { getBuildingDoneTechNodes, hasBuildingTechDone } from './buildingTechUtils';
import { INFLUENCE_ACTIONS } from '../data/influenceActions';
import { RESOURCE_DEFINITIONS } from '../data/resources';
import { getCurrentLanguage } from '../i18n';
import { BUILDINGS_EN } from '../i18n/buildingsEn';
import { formatGameDate, formatMoney } from '../utils/formatters';
import { arePlayersAllied, hasActiveNAP } from './CoalitionSystem';
import { handleBuildingDestructionInsurance } from './BuildingSystem';
import { getPlayerEntrepreneurModifiers, getPlayerGlobalTechModifiers } from './EconomyEngine';
import { recalculateSpatialNetwork } from './PlotSystem';
import type { GameState, InfluenceAction, Player, Plot, ResourceType } from './types';

export const ANTI_MISSILE_SHIELD_RADIUS = 5.2;

export interface SiloMissileSpec {
  kind: 'tactical_emp' | 'strategic_ballistic';
  cashCost: number;
  resources: Partial<Record<ResourceType, number>>;
  cooldownTicks: number;
  cooldownKey: 'silo_tactical_emp' | 'silo_strategic_ballistic';
  blastRadiusTiles: 1 | 2;
  baseInterceptChance: number;
}

export const SILO_MISSILE_SPECS: Record<'tactical_emp' | 'strategic_ballistic', SiloMissileSpec> = {
  tactical_emp: {
    kind: 'tactical_emp',
    cashCost: 950_000,
    resources: { steel: 12, electronics: 6, fuel: 8 },
    cooldownTicks: 26,
    cooldownKey: 'silo_tactical_emp',
    blastRadiusTiles: 1,
    baseInterceptChance: 0.82,
  },
  strategic_ballistic: {
    kind: 'strategic_ballistic',
    cashCost: 2_800_000,
    resources: { uranium: 10, steel: 24, electronics: 14 },
    cooldownTicks: 54,
    cooldownKey: 'silo_strategic_ballistic',
    blastRadiusTiles: 2,
    baseInterceptChance: 0.65,
  },
};

export function computeShieldDefenseAtPlot(
  state: GameState,
  targetPlot: Plot,
  attackerId: string,
  missileKind: 'tactical_emp' | 'strategic_ballistic'
): { interceptChance: number; activeShields: Plot[] } {
  const activeShields = state.plots.filter((p) => {
    if (!p.ownerId || p.ownerId === attackerId) return false;
    if (!p.building || p.building.type !== 'antiMissileShield') return false;
    if (!p.building.isActive || p.building.destroyedRuins) return false;
    if (p.building.status.noPower || (p.building.blackoutTicks ?? 0) > 0) return false;
    const dist = Math.hypot(p.gridX - targetPlot.gridX, p.gridY - targetPlot.gridY);
    if (dist > ANTI_MISSILE_SHIELD_RADIUS) return false;
    if (!targetPlot.ownerId) return true;
    return p.ownerId === targetPlot.ownerId || arePlayersAllied(state, targetPlot.ownerId, p.ownerId);
  });

  if (activeShields.length === 0) {
    return { interceptChance: 0, activeShields: [] };
  }
  const base = SILO_MISSILE_SPECS[missileKind].baseInterceptChance;
  const stacked = 1 - Math.pow(1 - base, activeShields.length);
  return {
    interceptChance: Math.min(0.98, Number(stacked.toFixed(4))),
    activeShields,
  };
}

export function evaluateSecretNuclearUnlock(state: GameState, player: Player): boolean {
  if (player.secretNuclearRevealed) return true;
  const required: Array<'uraniumMine' | 'uraniumEnrichment' | 'university' | 'rdLab' | 'militaryBase'> = [
    'uraniumMine',
    'uraniumEnrichment',
    'university',
    'rdLab',
    'militaryBase',
  ];
  const ownedTypes = new Set(
    state.plots
      .filter((p) => p.ownerId === player.id && p.building && !p.building.destroyedRuins)
      .map((p) => p.building!.type)
  );
  if (required.every((req) => ownedTypes.has(req))) {
    player.secretNuclearRevealed = true;
    if (player.id === state.currentPlayerId) {
      state.notifications = [
        {
          id: `nuke_unlock_${state.time.tick}_${player.id}`,
          title: '☢️ Odblokowano Tajny Program Nuklearny!',
          message:
            'Połączenie kopalni i wzbogacania uranu z kampusem R&D oraz Bazą PMC otworzyło dostęp do projektu broni jądrowej w panelu Wpływy / Technologie.',
          severity: 'warning' as const,
          tick: state.time.tick,
        },
        ...state.notifications,
      ].slice(0, 6);
    }
    return true;
  }
  return false;
}

export function startSecretNuclearProject(
  state: GameState,
  player: Player
): { ok: boolean; message: string } {
  const en = getCurrentLanguage() === 'en';
  if (!evaluateSecretNuclearUnlock(state, player)) {
    return {
      ok: false,
      message: en
        ? 'Requires owning a Uranium Mine, Uranium Enrichment Facility, University, R&D Lab, and PMC Base simultaneously.'
        : 'Wymaga jednoczesnego posiadania Kopalni Uranu, Wzbogacania Uranu, Uniwersytetu, Centrum R&D i Bazy PMC.',
    };
  }
  if (player.nuclearProjectActive) {
    return {
      ok: false,
      message: en ? 'Secret nuclear warhead assembly is already underway.' : 'Tajny montaż głowicy jądrowej jest już w toku.',
    };
  }
  const cashCost = 8_500_000;
  const uraniumCost = 25;
  const stockU = player.warehouseStockpile.uranium ?? 0;

  if (player.cash < cashCost) {
    return {
      ok: false,
      message: en
        ? `Warhead construction requires ${formatMoney(cashCost)}.`
        : `Budowa głowicy wymaga ${formatMoney(cashCost)}.`,
    };
  }
  if (stockU < uraniumCost) {
    return {
      ok: false,
      message: en
        ? `Insufficient uranium in warehouse (${stockU.toFixed(1)} / ${uraniumCost} kg).`
        : `Brak wzbogaconego/surowego uranu w magazynie (${stockU.toFixed(1)} / ${uraniumCost} kg).`,
    };
  }

  player.cash -= cashCost;
  player.warehouseStockpile.uranium = Number((stockU - uraniumCost).toFixed(2));
  player.nuclearProjectActive = true;
  player.nuclearProjectProgress = 0;

  return {
    ok: true,
    message: en
      ? 'Started secret nuclear warhead program (~20 ticks). Beware rival intelligence agencies!'
      : 'Rozpoczęto tajny projekt budowy głowicy jądrowej (ok. 20 tur). Uważaj na wywiady rywali!',
  };
}

export function processNuclearProjectTick(state: GameState): void {
  const intelPlayers = state.players.filter(
    (p) =>
      !p.isEliminated &&
      state.plots.some((pl) => pl.ownerId === p.id && pl.building?.type === 'intelligenceCenter' && pl.building.isActive && !pl.building.destroyedRuins)
  );

  for (const player of state.players) {
    if (player.isEliminated) continue;
    evaluateSecretNuclearUnlock(state, player);

    if (!player.nuclearProjectActive) continue;
    player.nuclearProjectProgress = Math.min(100, (player.nuclearProjectProgress ?? 0) + 5);

    // Szansa wykrycia przez centra wywiadu rywali
    for (const spy of intelPlayers) {
      if (spy.id === player.id) continue;
      const detected = player.nuclearDetectedByPlayers ?? [];
      if (detected.includes(spy.id)) continue;
      if (Math.random() < 0.065) {
        player.nuclearDetectedByPlayers = [...detected, spy.id];
        if (spy.id === state.currentPlayerId) {
          state.notifications = [
            {
              id: `nuke_spy_${state.time.tick}_${player.id}`,
              title: '🕵️ ALARM WYWIADOWCZY: Program Nuklearny!',
              message: `Twoje Centrum Wywiadu wykryło tajną budowę głowicy atomowej w korporacji ${player.companyName}!`,
              severity: 'danger' as const,
              tick: state.time.tick,
            },
            ...state.notifications,
          ].slice(0, 6);
        }
      }
    }

    if ((player.nuclearProjectProgress ?? 0) >= 100) {
      player.nuclearProjectActive = false;
      player.nuclearProjectProgress = 0;
      player.nuclearWarheadsReady = (player.nuclearWarheadsReady ?? 0) + 1;
      if (player.id === state.currentPlayerId) {
        state.notifications = [
          {
            id: `nuke_ready_${state.time.tick}`,
            title: '☢️ Głowica Nuklearna Gotowa!',
            message: `Posiadasz ${player.nuclearWarheadsReady} szt. broni jądrowej gotowej do użycia w panelu Wpływy.`,
            severity: 'warning' as const,
            tick: state.time.tick,
          },
          ...state.notifications,
        ].slice(0, 6);
      }
    }
  }
}

export function executeTacticalMissileStrike(
  state: GameState,
  player: Player,
  targetPlotId: string
): { ok: boolean; message: string } {
  const en = getCurrentLanguage() === 'en';
  const cooldown = player.actionCooldowns['tactical_missile'] ?? 0;
  if (cooldown > 0) {
    return {
      ok: false,
      message: en
        ? `Tactical missile battery is reloading (${cooldown} ticks).`
        : `Wyrzutnia rakiet taktycznych ładuje się (${cooldown} tur).`,
    };
  }

  const hasUnlockedBase = state.plots.some(
    (p) =>
      p.ownerId === player.id &&
      p.building?.type === 'militaryBase' &&
      p.building.isActive &&
      !p.building.destroyedRuins &&
      hasBuildingTechDone(p.building, (t) => Boolean(t.effects.tacticalMissileUnlocked))
  );
  if (!hasUnlockedBase) {
    return {
      ok: false,
      message: en
        ? 'Requires a PMC Base with Flagship upgrade: "Tactical Missile Battery (3×3)".'
        : 'Wymaga Bazy PMC z Projektem Flagowym: "Taktyczna Bateria Rakietowa (3×3)".',
    };
  }

  const targetPlot = state.plots.find((p) => p.id === targetPlotId);
  if (!targetPlot) {
    return { ok: false, message: en ? 'Select a valid map target.' : 'Nie wybrano poprawnego celu na mapie.' };
  }

  const strikeArea = state.plots.filter(
    (p) => Math.abs(p.gridX - targetPlot.gridX) <= 1 && Math.abs(p.gridY - targetPlot.gridY) <= 1
  );
  for (const p of strikeArea) {
    if (p.ownerId && (arePlayersAllied(state, player.id, p.ownerId) || hasActiveNAP(state, player.id, p.ownerId))) {
      if (p.ownerId !== player.id) {
        return {
          ok: false,
          message: en
            ? 'Allied coalition or NAP partner assets lie within the 3×3 blast radius!'
            : 'W strefie rażenia 3×3 znajdują się aktywa koalicjanta lub partnera NAP!',
        };
      }
    }
  }

  const cost = 1_800_000;
  if (player.cash < cost) {
    return {
      ok: false,
      message: en ? `Missile launch costs ${formatMoney(cost)}.` : `Wystrzelenie rakiety kosztuje ${formatMoney(cost)}.`,
    };
  }

  player.cash -= cost;
  player.actionCooldowns['tactical_missile'] = 60;
  player.influence.voterApproval = Math.max(0, player.influence.voterApproval - 12);
  state.voterMood = Math.max(-100, state.voterMood - 10);

  let destroyedCount = 0;
  for (const p of strikeArea) {
    if (p.building && !p.building.destroyedRuins) {
      if (p.building.type === 'corporateHQ') {
        p.building.damagePercent = Math.min(95, p.building.damagePercent + 55);
        p.building.condition = Math.max(5, 100 - p.building.damagePercent);
      } else {
        const tgtOwner = state.players.find((pl) => pl.id === p.building!.ownerId);
        handleBuildingDestructionInsurance(p.building, tgtOwner, state);
        p.building.destroyedRuins = true;
        p.building.isActive = false;
        p.building.damagePercent = 100;
        p.building.condition = 0;
        p.building.workers = 0;
        p.building.efficiency = 0;
        p.building.revenue = 0;
        p.building.activeHazard = null;
        destroyedCount++;
      }
    }
    if (p.hasRoad && !p.building) {
      p.hasRoad = false;
      p.roadType = 'none';
      p.isPlayerRoad = false;
    }
  }

  state.blastEffects = state.blastEffects ?? [];
  state.blastEffects.push({
    id: `missile_${state.time.tick}_${targetPlot.id}`,
    kind: 'missile',
    centerX: targetPlot.gridX,
    centerY: targetPlot.gridY,
    radius: 1.5,
    createdTick: state.time.tick,
    ticksRemaining: 10,
  });

  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);

  pushInfluenceNews(
    state,
    `🚀 UDERZENIE RAKIETOWE 3×3! ${player.companyName} zaatakowała sektor (${targetPlot.gridX}, ${targetPlot.gridY})`,
    `Taktyczna rakieta balistyczna zniszczyła ${destroyedCount} obiektów i zerwała szlaki drogowe w promieniu 3×3.`,
    targetPlot.id
  );

  return {
    ok: true,
    message: en
      ? `Tactical strike on (${targetPlot.gridX}, ${targetPlot.gridY})! Destroyed ${destroyedCount} structures.`
      : `Uderzenie taktyczne w (${targetPlot.gridX}, ${targetPlot.gridY})! Zniszczono ${destroyedCount} struktur.`,
  };
}

export function executeSiloMissileStrike(
  state: GameState,
  player: Player,
  missileKind: 'tactical_emp' | 'strategic_ballistic',
  targetPlotId: string,
  sourcePlotId?: string
): { ok: boolean; message: string; intercepted?: boolean } {
  const en = getCurrentLanguage() === 'en';
  if (state.settings.scenarioId !== 'missile_warfare') {
    return {
      ok: false,
      message: en
        ? 'Missile Silos and missile strikes are exclusive to the Missile Warfare scenario.'
        : 'Silosy Rakietowe i ataki rakietowe są dostępne wyłącznie w scenariuszu Wojna Rakietowa.',
    };
  }
  const spec = SILO_MISSILE_SPECS[missileKind];
  if (!spec) {
    return { ok: false, message: en ? 'Unknown missile type.' : 'Nieznany typ pocisku.' };
  }

  const cd = player.actionCooldowns[spec.cooldownKey] ?? 0;
  if (cd > 0) {
    return {
      ok: false,
      message: en
        ? `Missile silo launcher reloading (${cd} ticks).`
        : `Silos rakietowy ładuje się (${cd} tur).`,
    };
  }

  const ownedSilos = state.plots.filter(
    (p) =>
      p.ownerId === player.id &&
      p.building?.type === 'missileSilo' &&
      !p.building.destroyedRuins &&
      p.building.isActive &&
      !p.building.status.noPower &&
      (p.building.blackoutTicks ?? 0) <= 0
  );
  if (ownedSilos.length === 0) {
    return {
      ok: false,
      message: en
        ? 'Requires an active, powered Missile Silo.'
        : 'Wymaga aktywnego, zasilanego Silosu Rakietowego.',
    };
  }
  const sourceSilo =
    (sourcePlotId ? ownedSilos.find((s) => s.id === sourcePlotId) : undefined) ?? ownedSilos[0];

  const targetPlot = state.plots.find((p) => p.id === targetPlotId);
  if (!targetPlot) {
    return { ok: false, message: en ? 'Select a valid map target.' : 'Wybierz poprawne pole na mapie.' };
  }
  if (targetPlot.ownerId === player.id) {
    return {
      ok: false,
      message: en ? 'Cannot target your own territory.' : 'Nie możesz celować we własną działkę.',
    };
  }

  const blastZone = state.plots.filter(
    (p) =>
      Math.abs(p.gridX - targetPlot.gridX) <= spec.blastRadiusTiles &&
      Math.abs(p.gridY - targetPlot.gridY) <= spec.blastRadiusTiles
  );
  for (const p of blastZone) {
    if (
      p.ownerId &&
      p.ownerId !== player.id &&
      (arePlayersAllied(state, player.id, p.ownerId) || hasActiveNAP(state, player.id, p.ownerId))
    ) {
      return {
        ok: false,
        message: en
          ? 'Allied coalition or NAP partner territory lies within the blast zone!'
          : 'W strefie rażenia znajduje się terytorium sojusznika lub partnera NAP!',
      };
    }
  }

  if (player.cash < spec.cashCost) {
    return {
      ok: false,
      message: en
        ? `Missile launch requires ${formatMoney(spec.cashCost)}.`
        : `Odpalenie salwy wymaga ${formatMoney(spec.cashCost)}.`,
    };
  }

  for (const [res, needed] of Object.entries(spec.resources) as Array<[ResourceType, number]>) {
    const have = player.warehouseStockpile[res] ?? 0;
    if (have < needed) {
      return {
        ok: false,
        message: en
          ? `Missing warehouse stock: ${have.toFixed(0)}/${needed} ${res}.`
          : `Brak zapasów w magazynie: ${have.toFixed(0)}/${needed} (${res}).`,
      };
    }
  }

  // Zużyj gotówkę i zasoby magazynowe oraz ustaw cooldown silosu
  player.cash -= spec.cashCost;
  for (const [res, needed] of Object.entries(spec.resources) as Array<[ResourceType, number]>) {
    const cur = player.warehouseStockpile[res] ?? 0;
    player.warehouseStockpile[res] = Math.max(0, Number((cur - needed).toFixed(2)));
  }
  player.actionCooldowns[spec.cooldownKey] = spec.cooldownTicks;

  const defense = computeShieldDefenseAtPlot(state, targetPlot, player.id, missileKind);
  const intercepted = defense.interceptChance > 0 && Math.random() < defense.interceptChance;
  const firstShield = defense.activeShields[0];

  state.missileFlights = state.missileFlights ?? [];
  state.missileFlights.push({
    id: `mflight_${state.time.tick}_${Math.random().toString(36).slice(2, 6)}`,
    kind: missileKind,
    fromX: sourceSilo.gridX,
    fromY: sourceSilo.gridY,
    toX: targetPlot.gridX,
    toY: targetPlot.gridY,
    shieldX: firstShield?.gridX,
    shieldY: firstShield?.gridY,
    intercepted,
    launcherId: player.id,
    launcherCompany: player.companyName,
    targetOwnerId: targetPlot.ownerId ?? undefined,
    startedAtMs: Date.now(),
    ticksRemaining: 12,
  });

  state.activeMissileAlert = {
    id: `malert_${state.time.tick}_${Math.random().toString(36).slice(2, 6)}`,
    kind: missileKind,
    intercepted,
    launcherCompany: player.companyName,
    targetX: targetPlot.gridX,
    targetY: targetPlot.gridY,
    ticksRemaining: intercepted ? 14 : 16,
  };

  state.blastEffects = state.blastEffects ?? [];

  if (intercepted) {
    state.blastEffects.push({
      id: `intercept_${state.time.tick}_${targetPlot.id}`,
      kind: 'intercept',
      centerX: targetPlot.gridX,
      centerY: targetPlot.gridY,
      radius: 1.5,
      createdTick: state.time.tick,
      ticksRemaining: 9,
    });
    pushInfluenceNews(
      state,
      `🛡️ PRZECHWYCONO RAKIETĘ! Obrona przeciwlotnicza zestrzeliła salwę ${player.companyName} nad (${targetPlot.gridX}, ${targetPlot.gridY})!`,
      `Tarcza Antyrakietowa (${Math.round(defense.interceptChance * 100)}% skuteczności) zneutralizowała głowicę przed uderzeniem.`,
      firstShield?.id ?? targetPlot.id
    );
    return {
      ok: true,
      intercepted: true,
      message: en
        ? `🛡️ Missile intercepted by enemy Anti-Missile Shield (${Math.round(defense.interceptChance * 100)}% defense)!`
        : `🛡️ Pocisk przechwycony przez Tarczę Antyrakietową rywala (${Math.round(defense.interceptChance * 100)}% obrony)!`,
    };
  }

  let impactedBuildings = 0;
  let ruinedBuildings = 0;
  if (missileKind === 'tactical_emp') {
    for (const p of blastZone) {
      if (p.building && !p.building.destroyedRuins) {
        if (p.building.type === 'corporateHQ') {
          p.building.damagePercent = Math.min(88, p.building.damagePercent + 28);
        } else {
          p.building.damagePercent = Math.min(96, p.building.damagePercent + 45);
          if (p.id === targetPlot.id && !p.building.activeHazard) {
            p.building.activeHazard = { kind: 'fire', severity: 1, ticksRemaining: 10, contained: false };
          }
        }
        p.building.condition = Math.max(4, 100 - p.building.damagePercent);
        p.building.blackoutTicks = Math.max(p.building.blackoutTicks ?? 0, 12);
        p.building.efficiency = 0;
        p.building.revenue = 0;
        impactedBuildings++;
      }
    }
    state.blastEffects.push({
      id: `silo_emp_${state.time.tick}_${targetPlot.id}`,
      kind: 'missile',
      centerX: targetPlot.gridX,
      centerY: targetPlot.gridY,
      radius: 1.6,
      createdTick: state.time.tick,
      ticksRemaining: 12,
    });
    pushInfluenceNews(
      state,
      `⚡ UDERZENIE EMP (3×3)! ${player.companyName} sparaliżowała sektor (${targetPlot.gridX}, ${targetPlot.gridY})!`,
      `Taktyczny impuls EMP uszkodził i odciął zasilanie w ${impactedBuildings} obiektach.`,
      targetPlot.id
    );
  } else {
    player.strategicStrikesFired = (player.strategicStrikesFired ?? 0) + 1;
    player.influence.voterApproval = Math.max(0, player.influence.voterApproval - 18);
    state.voterMood = Math.max(-100, state.voterMood - 12);

    let sanctionsTriggered = false;
    if (player.strategicStrikesFired >= 2) {
      player.sanctionsTicksRemaining = Math.max(player.sanctionsTicksRemaining ?? 0, 60);
      player.reputation = Math.max(0, player.reputation - 25);
      sanctionsTriggered = true;
    }

    for (const p of blastZone) {
      const cheb = Math.max(Math.abs(p.gridX - targetPlot.gridX), Math.abs(p.gridY - targetPlot.gridY));
      const innerCore = cheb <= 1;
      if (p.building && !p.building.destroyedRuins) {
        if (innerCore && p.building.type !== 'corporateHQ') {
          const tgtOwner = state.players.find((pl) => pl.id === p.building!.ownerId);
          handleBuildingDestructionInsurance(p.building, tgtOwner, state);
          p.building.destroyedRuins = true;
          p.building.isActive = false;
          p.building.damagePercent = 100;
          p.building.condition = 0;
          p.building.workers = 0;
          p.building.efficiency = 0;
          p.building.revenue = 0;
          p.building.activeHazard = null;
          ruinedBuildings++;
        } else {
          const cap = p.building.type === 'corporateHQ' ? 92 : 95;
          p.building.damagePercent = Math.min(cap, p.building.damagePercent + (innerCore ? 60 : 48));
          p.building.condition = Math.max(5, 100 - p.building.damagePercent);
          impactedBuildings++;
        }
      }
      if (innerCore) {
        if (p.hasRoad && !p.building) {
          p.hasRoad = false;
          p.roadType = 'none';
          p.isPlayerRoad = false;
        }
        if (p.terrain !== 'water') {
          p.irradiatedTicks = Math.max(p.irradiatedTicks ?? 0, 40);
          p.purchasable = false;
        }
      }
    }

    state.blastEffects.push({
      id: `silo_strat_${state.time.tick}_${targetPlot.id}`,
      kind: 'nuke',
      centerX: targetPlot.gridX,
      centerY: targetPlot.gridY,
      radius: 2.6,
      createdTick: state.time.tick,
      ticksRemaining: 14,
    });
    pushInfluenceNews(
      state,
      `🚀 BALISTYCZNE UDERZENIE STRATEGICZNE (5×5)! ${player.companyName} zbombardowała (${targetPlot.gridX}, ${targetPlot.gridY})!`,
      `Centrum 3×3 zamienione w skażone ruiny (${ruinedBuildings} zniszczonych, ${impactedBuildings} uszkodzonych obiektów).${
        sanctionsTriggered ? ' NAŁOŻONO SANKCJE MIĘDZYNARODOWE (-12 000 zł/T)!' : ''
      }`,
      targetPlot.id
    );
  }

  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);

  return {
    ok: true,
    intercepted: false,
    message:
      missileKind === 'tactical_emp'
        ? en
          ? `⚡ EMP strike landed at (${targetPlot.gridX}, ${targetPlot.gridY}) — disabled ${impactedBuildings} structures!`
          : `⚡ Uderzenie EMP na (${targetPlot.gridX}, ${targetPlot.gridY}) — sparaliżowano ${impactedBuildings} obiektów!`
        : en
          ? `🚀 Strategic strike landed at (${targetPlot.gridX}, ${targetPlot.gridY})! Ruined ${ruinedBuildings}, damaged ${impactedBuildings}.`
          : `🚀 Salwa strategiczna trafiła (${targetPlot.gridX}, ${targetPlot.gridY})! Ruiny: ${ruinedBuildings}, uszkodzone: ${impactedBuildings}.`,
  };
}

export function executeNuclearStrike(
  state: GameState,
  player: Player,
  targetPlotId: string
): { ok: boolean; message: string } {
  const en = getCurrentLanguage() === 'en';
  if ((player.nuclearWarheadsReady ?? 0) < 1) {
    return {
      ok: false,
      message: en ? 'No armed nuclear warhead in your arsenal.' : 'Brak gotowej głowicy jądrowej w arsenale.',
    };
  }
  const hasBase = state.plots.some(
    (p) => p.ownerId === player.id && p.building?.type === 'militaryBase' && p.building.isActive && !p.building.destroyedRuins
  );
  if (!hasBase) {
    return { ok: false, message: en ? 'Launch requires an active PMC Base.' : 'Odpalenie wymaga aktywnej Bazy PMC.' };
  }
  const targetPlot = state.plots.find((p) => p.id === targetPlotId);
  if (!targetPlot) {
    return { ok: false, message: en ? 'Invalid nuclear strike target.' : 'Niepoprawny cel ataku nuklearnego.' };
  }

  const zone5x5 = state.plots.filter(
    (p) => Math.abs(p.gridX - targetPlot.gridX) <= 2 && Math.abs(p.gridY - targetPlot.gridY) <= 2
  );
  for (const p of zone5x5) {
    if (p.ownerId && p.ownerId !== player.id && (arePlayersAllied(state, player.id, p.ownerId) || hasActiveNAP(state, player.id, p.ownerId))) {
      return {
        ok: false,
        message: en
          ? 'Allied or NAP partner territory lies inside the 5×5 fallout radius!'
          : 'W strefie opadu radioaktywnego 5×5 znajduje się terytorium sojusznika lub partnera NAP!',
      };
    }
  }

  player.nuclearWarheadsReady = (player.nuclearWarheadsReady ?? 1) - 1;
  player.influence.voterApproval = Math.max(0, player.influence.voterApproval - 35);
  player.reputation = Math.max(0, player.reputation - 45);
  state.voterMood = Math.max(-100, state.voterMood - 28);

  let wipedCount = 0;
  for (const p of zone5x5) {
    if (p.building && !p.building.destroyedRuins) {
      const tgtOwner = state.players.find((pl) => pl.id === p.building!.ownerId);
      handleBuildingDestructionInsurance(p.building, tgtOwner, state);
      p.building.destroyedRuins = true;
      p.building.isActive = false;
      p.building.damagePercent = 100;
      p.building.condition = 0;
      p.building.workers = 0;
      p.building.efficiency = 0;
      p.building.revenue = 0;
      p.building.activeHazard = null;
      wipedCount++;
    }
    p.hasRoad = false;
    p.roadType = 'none';
    p.isPlayerRoad = false;
    if (p.terrain !== 'water') {
      p.irradiatedTicks = 180;
      p.purchasable = false;
    }
  }

  state.blastEffects = state.blastEffects ?? [];
  state.blastEffects.push({
    id: `nuke_${state.time.tick}_${targetPlot.id}`,
    kind: 'nuke',
    centerX: targetPlot.gridX,
    centerY: targetPlot.gridY,
    radius: 2.8,
    createdTick: state.time.tick,
    ticksRemaining: 16,
  });

  state.networkRevision = (state.networkRevision ?? 0) + 1;
  recalculateSpatialNetwork(state.plots);

  pushInfluenceNews(
    state,
    `☢️ KATASTROFA NUKLEARNA! ${player.companyName} zrzuciła głowicę na (${targetPlot.gridX}, ${targetPlot.gridY})!`,
    `Eksplozja zrównała z ziemią ${wipedCount} obiektów w strefie 5×5 i pozostawiła silne skażenie promieniotwórcze na 180 tur.`,
    targetPlot.id
  );

  return {
    ok: true,
    message: en
      ? `☢️ Detonation at (${targetPlot.gridX}, ${targetPlot.gridY})! Wiped out ${wipedCount} structures and irradiated a 5×5 zone.`
      : `☢️ Detonacja na (${targetPlot.gridX}, ${targetPlot.gridY})! Zniszczono ${wipedCount} obiektów i skażono obszar 5×5.`,
  };
}

export interface ForcedBuyoutBreakdown {
  baseFee: number;
  assetMarketValue: number;
  compensationCost: number;
  grossTotal: number;
  effectiveTotal: number;
  statutorySellerPayout: number;
}

export function computeForcedBuyoutBreakdown(
  state: GameState,
  buyer: Player,
  targetPlayer: Player | undefined,
  plot: Plot | undefined
): ForcedBuyoutBreakdown {
  const coldWarMult = state.settings.scenarioId === 'cold_war' ? 0.65 : 1.0;
  const entMods = getPlayerEntrepreneurModifiers(state, buyer);
  const stockStake = targetPlayer
    ? state.stocks?.find((s) => s.companyId === targetPlayer.id)?.holdings[buyer.id] ?? 0
    : 0;
  const majorityHostileDiscount = stockStake >= 50 ? 0.35 : 0;
  const feeDiscount = Math.min(0.45, entMods.buyoutDiscount + majorityHostileDiscount);

  const rawBaseFee = Math.round(16_000_000 * coldWarMult);
  const targetHasFortress = targetPlayer?.entrepreneurSkills?.['ent_neg_fortress'] === 'done';
  const fortressMult = targetHasFortress ? 1.35 : 1.0;
  const baseFee = Math.round(rawBaseFee * (1 - feeDiscount) * fortressMult);

  let assetMarketValue = 0;
  if (plot) {
    let buildingValue = 0;
    if (plot.building) {
      const def = BUILDING_DEFINITIONS[plot.building.type];
      const matCost = Object.entries(def?.buildConstructionInputs ?? {}).reduce(
        (acc, [res, q]) => acc + (q ?? 0) * (RESOURCE_DEFINITIONS[res as ResourceType]?.basePrice ?? 200),
        0
      );
      const baseBldgCost = (def?.baseCost ?? 150_000) + matCost;
      const doneTechValue = getBuildingDoneTechNodes(plot.building).reduce(
        (acc, node) => acc + (node.cost ?? 0),
        0
      );
      const levelScale = 1 + Math.max(0, (plot.building.level || 1) - 1) * 0.3;
      const condScale = plot.building.destroyedRuins
        ? 0.2
        : Math.max(0.35, (plot.building.condition ?? 100) / 100);
      buildingValue = Math.round((baseBldgCost * levelScale + doneTechValue) * condScale);
    }
    assetMarketValue = Math.round(plot.price * 1.4 + buildingValue);
  }

  const compensationCost = Math.round(assetMarketValue * 2.35 * fortressMult);
  const grossTotal = Math.round(rawBaseFee * fortressMult) + compensationCost;
  const effectiveTotal = baseFee + compensationCost;
  const statutorySellerPayout = Math.round(assetMarketValue * 1.35);

  return {
    baseFee,
    assetMarketValue,
    compensationCost,
    grossTotal,
    effectiveTotal,
    statutorySellerPayout,
  };
}

export function getEffectiveInfluenceActionCost(
  state: GameState,
  player: Player,
  action: InfluenceAction,
  targetPlayer?: Player,
  targetPlot?: Plot,
  targetBuildingPlot?: Plot
): number {
  const coldWarMult = state.settings.scenarioId === 'cold_war' ? 0.65 : 1.0;
  const entMods = getPlayerEntrepreneurModifiers(state, player);
  const netWorthScale = Math.max(0, player.netWorth);
  const targetWorthScale = Math.max(0, targetPlayer?.netWorth ?? 0);
  const stockStake = targetPlayer
    ? state.stocks?.find((s) => s.companyId === targetPlayer.id)?.holdings[player.id] ?? 0
    : 0;
  const majorityHostileDiscount = stockStake >= 50 ? 0.35 : 0;

  switch (action.id) {
    case 'forced_buyout':
      return computeForcedBuyoutBreakdown(state, player, targetPlayer, targetPlot).effectiveTotal;
    case 'bribery':
      return Math.round((action.cost + Math.min(900_000, netWorthScale * 0.008)) * coldWarMult);
    case 'lobbying':
      return Math.round((action.cost + Math.min(2_200_000, netWorthScale * 0.014)) * coldWarMult);
    case 'buy_law':
      return Math.round((action.cost + Math.min(5_500_000, netWorthScale * 0.025)) * coldWarMult);
    case 'espionage':
      return Math.round((action.cost + Math.min(1_800_000, targetWorthScale * 0.008)) * coldWarMult);
    case 'sabotage': {
      const bType = targetBuildingPlot?.building?.type;
      const bCost = bType ? BUILDING_DEFINITIONS[bType]?.baseCost ?? 250_000 : 250_000;
      return Math.round((action.cost + bCost * 0.18) * coldWarMult);
    }
    case 'corporate_raid': {
      const bType = targetBuildingPlot?.building?.type;
      const bCost = bType ? BUILDING_DEFINITIONS[bType]?.baseCost ?? 500_000 : 500_000;
      const disc = Math.max(0.45, 1 - entMods.buyoutDiscount - majorityHostileDiscount);
      return Math.round((action.cost + bCost * 1.15) * coldWarMult * disc);
    }
    case 'coup_attempt':
      return Math.round((action.cost + Math.min(24_000_000, netWorthScale * 0.06)) * coldWarMult);
    case 'church_donation':
      return Math.round((action.cost + Math.min(1_200_000, netWorthScale * 0.007)) * coldWarMult);
    case 'media_campaign':
      return Math.round((action.cost + Math.min(1_800_000, netWorthScale * 0.01)) * coldWarMult);
    case 'voter_mobilization':
      return Math.round((action.cost + Math.min(3_200_000, netWorthScale * 0.018)) * coldWarMult);
    case 'organize_boycott':
      return Math.round((action.cost + Math.min(4_500_000, targetWorthScale * 0.022)) * coldWarMult);
    default:
      return Math.round(action.cost * coldWarMult);
  }
}

export function executeInfluenceAction(
  state: GameState,
  player: Player,
  actionId: string,
  targetPlayerId?: string,
  targetPlotId?: string,
  targetBuildingId?: string
): { ok: boolean; message: string } {
  const en = getCurrentLanguage() === 'en';
  const action = INFLUENCE_ACTIONS.find((a) => a.id === actionId);
  if (!action) return { ok: false, message: en ? 'Unknown influence operation.' : 'Nieznana operacja wpływu.' };

  const cd = player.actionCooldowns[actionId] ?? 0;
  if (cd > 0) {
    return {
      ok: false,
      message: en ? `Operation cooling down (${cd} ticks).` : `Operacja w trakcie odnowienia (${cd} tur).`,
    };
  }

  if (action.requiredTech && player.globalTech[action.requiredTech]?.status !== 'done') {
    return {
      ok: false,
      message: en
        ? 'Requires unlocking the prerequisite tech in the Tech Tree.'
        : 'Wymaga odblokowania odpowiedniej technologii w drzewku.',
    };
  }

  const pillarScore =
    action.pillar === 'financial'
      ? player.influence.financial
      : action.pillar === 'military'
        ? player.influence.military
        : player.influence.social;

  if (pillarScore < action.requiredScore) {
    return {
      ok: false,
      message: en
        ? `Requires at least ${action.requiredScore} pts in this Pillar (have ${Math.round(pillarScore)}).`
        : `Wymaga min. ${action.requiredScore} pkt w tym Filarze (masz ${Math.round(pillarScore)}).`,
    };
  }

  const targetPlayer = targetPlayerId ? state.players.find((p) => p.id === targetPlayerId) : undefined;
  const isHostile =
    actionId === 'forced_buyout' ||
    actionId === 'sabotage' ||
    actionId === 'corporate_raid' ||
    actionId === 'organize_boycott';
  if (isHostile && targetPlayer) {
    if (arePlayersAllied(state, player.id, targetPlayer.id)) {
      return {
        ok: false,
        message: en ? 'You cannot target a member of your own coalition!' : 'Nie możesz atakować członka własnej koalicji!',
      };
    }
    if (hasActiveNAP(state, player.id, targetPlayer.id)) {
      return {
        ok: false,
        message: en
          ? 'An active Non-Aggression Pact (NAP) blocks hostile operations!'
          : 'Aktywny Pakt o Nieagresji (NAP) blokuje agresywne operacje!',
      };
    }
  }

  const coldWarCdMult = state.settings.scenarioId === 'cold_war' ? 0.6 : 1.0;
  const applyScenarioCooldown = (baseCd: number) => Math.max(4, Math.round(baseCd * coldWarCdMult));
  const targetPlotObj = targetPlotId ? state.plots.find((p) => p.id === targetPlotId) : undefined;
  const targetBuildingPlotObj = targetBuildingId
    ? state.plots.find((p) => p.building?.id === targetBuildingId)
    : undefined;
  const effectiveCost = getEffectiveInfluenceActionCost(
    state,
    player,
    action,
    targetPlayer,
    targetPlotObj,
    targetBuildingPlotObj
  );

  if (player.cash < effectiveCost) {
    return {
      ok: false,
      message: en ? `Insufficient funds (${formatMoney(effectiveCost)}).` : `Brak środków (${formatMoney(effectiveCost)}).`,
    };
  }

  const entMods = getPlayerEntrepreneurModifiers(state, player);
  const powerMult = 1 + entMods.influencePowerBonus;
  const techMods = getPlayerGlobalTechModifiers(state, player);

  switch (actionId) {
    case 'bribery': {
      player.cash -= effectiveCost;
      player.influence.financial += Math.round(10 * powerMult);
      player.actionCooldowns['env_shield'] = 8;
      player.actionCooldowns[actionId] = action.cooldownTicks;
      return {
        ok: true,
        message: en
          ? 'Officials accepted your financial arguments — 8 ticks of fine immunity.'
          : 'Urzędnicy przyjęli argumenty finansowe — 8 tur ochrony przed karami.',
      };
    }

    case 'lobbying': {
      player.cash -= effectiveCost;
      player.influence.financial += Math.round(12 * powerMult);
      player.activeTaxReliefTicks = 14;
      player.actionCooldowns[actionId] = action.cooldownTicks;
      return {
        ok: true,
        message: en
          ? 'Lobbying succeeded: Corporate Tax relief active for 14 ticks.'
          : 'Lobbing zakończony sukcesem: ulga w podatku CIT na 14 tur.',
      };
    }

    case 'buy_law': {
      player.cash -= effectiveCost;
      player.influence.financial += Math.round(20 * powerMult);
      if (!state.activeLaws.includes('corporate_deregulation')) {
        state.activeLaws.push('corporate_deregulation');
      }
      state.baseTaxRate = Math.max(
        0.13,
        Number(((state.baseTaxRate ?? GAME_CONFIG.baseTaxRateCIT) - 0.01).toFixed(2))
      );
      state.taxRate = Math.max(0.06, Number((state.taxRate - 0.01).toFixed(2)));
      player.actionCooldowns[actionId] = action.cooldownTicks;
      pushInfluenceNews(
        state,
        'Ustawa deregulacyjna uchwalona przez parlament',
        `${player.companyName} przeforsowała regulacje obniżające podatek CIT o 1 p.p. w gospodarce.`
      );
      return {
        ok: true,
        message: en
          ? 'Bill passed! Economy-wide Corporate Tax cut by 1 p.p.'
          : 'Ustawa przeszła! CIT w gospodarce spadł o 1 p.p.',
      };
    }

    case 'forced_buyout': {
      if (player.corporationLevel < 4) {
        return {
          ok: false,
          message: en ? 'Forced buyout requires at least Corporation Level 4.' : 'Przymusowy wykup wymaga min. 4. Poziomu Korporacji.',
        };
      }
      if (!targetPlayer || !targetPlotId) {
        return {
          ok: false,
          message: en ? 'Select a rival and plot for forced buyout.' : 'Wybierz rywala oraz działkę do przymusowego wykupu.',
        };
      }
      const plot = state.plots.find((p) => p.id === targetPlotId && p.ownerId === targetPlayer.id);
      if (!plot) {
        return {
          ok: false,
          message: en ? 'Selected plot does not belong to that rival.' : 'Wybrana działka nie należy do wskazanego rywala.',
        };
      }
      if (plot.building?.type === 'corporateHQ') {
        return {
          ok: false,
          message: en
            ? 'A rival Corporate HQ is protected against expropriation.'
            : 'Siedziba Główna (HQ) konkurenta jest chroniona przed wywłaszczeniem.',
        };
      }

      const breakdown = computeForcedBuyoutBreakdown(state, player, targetPlayer, plot);
      const total = breakdown.effectiveTotal;
      if (player.cash < total) {
        return {
          ok: false,
          message: en
            ? `Total expropriation cost (16M fee + 235% asset value) is ${formatMoney(total)}.`
            : `Łączny koszt przejęcia (16 mln opłaty + 235% wartości aktywa) to ${formatMoney(total)}.`,
        };
      }

      // Obrona prawna i kontrwywiadowcza celu (Lobby, Policja Cyber lub Kancelaria Prawna)!
      const targetHasLegalShield = state.plots.some(
        (p) =>
          p.ownerId === targetPlayer.id &&
          p.building?.isActive &&
          !p.building.destroyedRuins &&
          (p.building.type === 'lawFirm' ||
            (p.building.type === 'lobbyOffice' && hasBuildingTechDone(p.building, (t) => t.id === 'lobby_legal' || t.id === 'lobby_apex')) ||
            (p.building.type === 'policeStation' && hasBuildingTechDone(p.building, (t) => t.id === 'police_cyber')))
      );
      const defenseChance = Math.min(0.68, (targetHasLegalShield ? 0.38 : 0.08) + getPlayerGlobalTechModifiers(state, targetPlayer).sabotageDefense * 0.4);

      player.actionCooldowns[actionId] = action.cooldownTicks;

      if (Math.random() < defenseChance) {
        const legalPenalty = Math.round(breakdown.baseFee * 0.25);
        player.cash -= legalPenalty;
        if (targetPlayer.id === state.currentPlayerId) {
          state.notifications = [
            {
              id: `buyout_blocked_${state.time.tick}`,
              title: en ? '⚖️ Hostile Buyout Blocked!' : '⚖️ Zablokowano próbę wrogiego przejęcia!',
              message: en
                ? `${player.companyName} tried to expropriate your plot (${plot.gridX}, ${plot.gridY}), but legal counsel defended the asset.`
                : `${player.companyName} próbowała wywłaszczyć Twoją działkę (${plot.gridX}, ${plot.gridY}), ale dział prawny i służby obroniły majątek.`,
              severity: 'warning' as const,
              tick: state.time.tick,
            },
            ...state.notifications,
          ].slice(0, 6);
        }
        pushInfluenceNews(
          state,
          `⚖️ Odparto Przymusowy Wykup w ${targetPlayer.companyName}!`,
          `Prawnicy i kontrwywiad zablokowali wniosek wywłaszczeniowy ${player.companyName} dla działki (${plot.gridX}, ${plot.gridY}).`,
          plot.id
        );
        return {
          ok: false,
          message: en
            ? `Injunction blocked by rival legal counsel! Incurred court fees of ${formatMoney(legalPenalty)}.`
            : `Wniosek zablokowany przez dział prawny rywala! Poniesiono koszty sądowe ${formatMoney(legalPenalty)}.`,
        };
      }

      player.cash -= total;
      targetPlayer.cash += breakdown.statutorySellerPayout;
      plot.ownerId = player.id;
      if (plot.building) {
        plot.building.ownerId = player.id;
      }
      if (player.statsAccum) {
        player.statsAccum.hostilePressuresCount = (player.statsAccum.hostilePressuresCount ?? 0) + 1;
      }
      state.networkRevision = (state.networkRevision ?? 0) + 1;
      recalculateSpatialNetwork(state.plots);
      pushInfluenceNews(
        state,
        `PRZYMUSOWY WYKUP! ${player.companyName} przejmuje aktywa ${targetPlayer.companyName}`,
        `Na mocy ustawy specinwestycyjnej działka (${plot.gridX},${plot.gridY}) zmieniła właściciela za odszkodowaniem ${formatMoney(breakdown.statutorySellerPayout)}.`,
        plot.id
      );
      return {
        ok: true,
        message: en
          ? `Seized plot (${plot.gridX},${plot.gridY}) from ${targetPlayer.companyName} for ${formatMoney(total)}!`
          : `Przejęto działkę (${plot.gridX},${plot.gridY}) od ${targetPlayer.companyName} za ${formatMoney(total)}!`,
      };
    }

    case 'espionage': {
      if (!targetPlayer) return { ok: false, message: en ? 'Select an espionage target.' : 'Wybierz cel wywiadowczy.' };
      player.cash -= effectiveCost;
      player.spiedPlayers[targetPlayer.id] = 20;
      player.researchPoints += 10;
      player.influence.military += Math.round(12 * powerMult);
      player.actionCooldowns[actionId] = applyScenarioCooldown(action.cooldownTicks);
      return {
        ok: true,
        message: en
          ? `Intelligence infiltrated ${targetPlayer.companyName} (+10 research pts, financial visibility unlocked).`
          : `Wywiad zinfiltrował ${targetPlayer.companyName} (+10 pkt badań, wgląd w finanse).`,
      };
    }

    case 'sabotage': {
      if (!targetPlayer || !targetBuildingId) {
        return {
          ok: false,
          message: en ? 'Select a rival and specific target building.' : 'Wybierz rywala i konkretny budynek do sabotażu.',
        };
      }
      const targetPlot = state.plots.find(
        (p) => p.ownerId === targetPlayer.id && p.building?.id === targetBuildingId
      );
      if (!targetPlot || !targetPlot.building) {
        return {
          ok: false,
          message: en ? 'Target enemy facility not found.' : 'Nie znaleziono wskazanego budynku przeciwnika.',
        };
      }
      const enemySecurityDefense = state.plots
        .filter(
          (p) =>
            p.ownerId === targetPlayer.id &&
            p.building?.isActive &&
            !p.building.destroyedRuins &&
            (p.building.type === 'policeStation' || p.building.type === 'militaryBase')
        )
        .reduce((acc, p) => {
          const b = p.building!;
          const mod = getBuildingDoneTechNodes(b).reduce(
            (s, t) => s + (t.effects.espionageDefenseBonus ?? 0),
            0
          );
          return acc + 0.08 + mod;
        }, 0);
      const enemyDefense =
        getPlayerGlobalTechModifiers(state, targetPlayer).sabotageDefense +
        Math.min(0.45, enemySecurityDefense);
      const successChance = Math.max(0.2, Math.min(0.95, 0.72 + techMods.sabotageAttack - enemyDefense));

      player.cash -= effectiveCost;
      player.actionCooldowns[actionId] = applyScenarioCooldown(action.cooldownTicks);
      player.influence.military += Math.round(10 * powerMult);

      const targetBName = en
        ? BUILDINGS_EN[targetPlot.building.type]?.name ?? targetPlot.building.name
        : targetPlot.building.name;

      if (Math.random() <= successChance) {
        targetPlot.building.condition = Math.max(15, targetPlot.building.condition - 40);
        targetPlot.building.sabotagedTicks = 6;
        targetPlot.building.status.breakdown = true;
        if (player.statsAccum) {
          player.statsAccum.hostilePressuresCount = (player.statsAccum.hostilePressuresCount ?? 0) + 1;
        }
        pushInfluenceNews(
          state,
          `Awaria i podejrzenie sabotażu w zakładzie ${targetPlot.building.name}!`,
          `Obiekt należący do ${targetPlayer.companyName} stanął w miejscu na skutek usterki sieci sterującej.`,
          targetPlot.id
        );
        return {
          ok: true,
          message: en
            ? `Sabotage succeeded! ${targetBName} halted for 6 ticks.`
            : `Sabotaż udany! ${targetBName} wstrzymany na 6 tur.`,
        };
      }
      return {
        ok: false,
        message: en
          ? 'Rival counter-intelligence foiled the sabotage attempt.'
          : 'Kontrwywiad rywala udaremnił akcję dywersyjną.',
      };
    }

    case 'corporate_raid': {
      if (!targetPlayer || !targetBuildingId) {
        return {
          ok: false,
          message: en ? 'Select a rival and facility to raid.' : 'Wybierz rywala oraz obiekt do abordażu.',
        };
      }
      const targetPlot = state.plots.find(
        (p) => p.ownerId === targetPlayer.id && p.building?.id === targetBuildingId
      );
      if (!targetPlot || !targetPlot.building) {
        return {
          ok: false,
          message: en ? 'Target enemy structure not found.' : 'Nie znaleziono wskazanego obiektu przeciwnika.',
        };
      }
      if (targetPlot.building.type === 'corporateHQ') {
        return {
          ok: false,
          message: en
            ? 'Rival Corporate HQ enjoys diplomatic immunity and cannot be raided!'
            : 'Siedziba Główna (HQ) konkurenta jest chroniona immunitetem i nie podlega abordażowi!',
        };
      }
      player.cash -= effectiveCost;
      player.actionCooldowns[actionId] = action.cooldownTicks;
      const attackerMil = Math.max(0, player.militaryPower) + player.influence.military * 0.25;
      const targetMil = Math.max(15, targetPlayer.militaryPower + targetPlayer.influence.military * 0.25);
      const milRatio = attackerMil / targetMil;
      const hasBoardingDoctrine = techMods.hasBoardingDoctrine;
      // Szansa zależy od przewagi militarnej + doktryna abordażowa (mil_boarding) daje +28% skuteczności i szersze okno uderzenia
      const baseRaidChance =
        attackerMil < (hasBoardingDoctrine ? 20 : 35) || milRatio < (hasBoardingDoctrine ? 0.55 : 0.75)
          ? 0.08
          : Math.min(0.75, 0.25 + (milRatio - 0.75) * 0.45);
      const raidChance = hasBoardingDoctrine
        ? Math.min(0.88, Math.max(0.28, baseRaidChance + 0.28))
        : baseRaidChance;
      const raidBName = en
        ? BUILDINGS_EN[targetPlot.building.type]?.name ?? targetPlot.building.name
        : targetPlot.building.name;
      if (Math.random() < raidChance) {
        targetPlot.ownerId = player.id;
        targetPlot.building.ownerId = player.id;
        if (player.statsAccum) {
          player.statsAccum.hostilePressuresCount = (player.statsAccum.hostilePressuresCount ?? 0) + 1;
        }
        state.networkRevision = (state.networkRevision ?? 0) + 1;
        recalculateSpatialNetwork(state.plots);
        pushInfluenceNews(
          state,
          `KORPORACYJNY ABORDAŻ! ${player.companyName} siłowo przejmuje ${targetPlot.building.name}`,
          `Oddziały kondotierów i komorników korporacyjnych zajęły obiekt firmy ${targetPlayer.companyName}.`,
          targetPlot.id
        );
        return {
          ok: true,
          message: en
            ? `Corporate raid seized ${raidBName}!`
            : `Abordaż zakończony przejęciem ${raidBName}!`,
        };
      }
      return {
        ok: false,
        message: en
          ? `Facility security repelled the raid (chance: ${Math.round(raidChance * 100)}%).`
          : `Ochrona obiektu odparła próbę korporacyjnego abordażu (szansa: ${Math.round(raidChance * 100)}%).`,
      };
    }

    case 'coup_attempt': {
      if (player.militaryPower < 100 || player.influence.military < 110) {
        return {
          ok: false,
          message: en
            ? 'Insufficient military backing for a coup attempt (min. 100 Military Power).'
            : 'Zbyt słabe zaplecze militarne na udany zamach stanu (min. 100 Siły Militarnej).',
        };
      }
      player.cash -= effectiveCost;
      player.actionCooldowns[actionId] = action.cooldownTicks;

      const rivals = state.players.filter(
        (p) => p.id !== player.id && !p.isEliminated && !arePlayersAllied(state, player.id, p.id)
      );
      const maxRivalDefense = rivals.reduce((mx, r) => {
        const secCount = state.plots.filter(
          (pl) =>
            pl.ownerId === r.id &&
            pl.building?.isActive &&
            !pl.building.destroyedRuins &&
            (pl.building.type === 'militaryBase' ||
              pl.building.type === 'intelligenceCenter' ||
              pl.building.type === 'policeStation')
        ).length;
        return Math.max(mx, r.militaryPower + secCount * 22);
      }, 20);
      const coupChance = Math.max(
        0.22,
        Math.min(0.7, 0.42 + (player.militaryPower - maxRivalDefense) * 0.004)
      );
      if (Math.random() >= coupChance) {
        player.reputation = Math.max(0, player.reputation - 20);
        state.voterMood = Math.max(-100, state.voterMood - 10);
        pushInfluenceNews(
          state,
          `🛡️ Udaremniono Próbę Zamachu Stanu!`,
          `Służby kontrwywiadu i garnizony rywali rozbiły pucz przygotowywany przez ${player.companyName}.`
        );
        return {
          ok: false,
          message: en
            ? `Coup crushed by rival counter-intelligence! (Success odds: ${Math.round(coupChance * 100)}%).`
            : `Zamach stanu odparty przez kontrwywiad rywali! (Szansa sukcesu: ${Math.round(coupChance * 100)}%).`,
        };
      }

      player.influence.financial += 65;
      player.influence.military += 65;
      player.influence.social += 40;
      if (player.statsAccum) {
        player.statsAccum.hostilePressuresCount = (player.statsAccum.hostilePressuresCount ?? 0) + 1;
      }
      state.baseTaxRate = Math.max(
        0.12,
        Number(((state.baseTaxRate ?? GAME_CONFIG.baseTaxRateCIT) - 0.04).toFixed(2))
      );
      state.taxRate = Math.max(0.06, Number((state.taxRate - 0.04).toFixed(2)));
      let seized = 0;
      for (const p of state.plots) {
        if (
          p.ownerId &&
          p.ownerId !== player.id &&
          p.building &&
          !p.building.destroyedRuins &&
          p.building.type !== 'corporateHQ' &&
          !arePlayersAllied(state, player.id, p.ownerId)
        ) {
          p.ownerId = player.id;
          p.building.ownerId = player.id;
          seized++;
          if (seized >= 2) break;
        }
      }
      state.networkRevision = (state.networkRevision ?? 0) + 1;
      recalculateSpatialNetwork(state.plots);
      pushInfluenceNews(
        state,
        `ZAMACH STANU! Konsorcjum ${player.companyName} przejmuje władzę w państwie!`,
        `Siły korporacyjne obaliły dotychczasowy gabinet. Przejęto ${seized} strategiczne obiekty i obniżono CIT do ${Math.round(state.taxRate * 100)}%.`
      );
      return {
        ok: true,
        message: en
          ? `Coup succeeded! Seized ${seized} facilities and cut Corporate Tax to ${Math.round(state.taxRate * 100)}%.`
          : `Zamach stanu udany! Przejęto ${seized} zakłady i obniżono CIT do ${Math.round(state.taxRate * 100)}%.`,
      };
    }

    case 'church_donation': {
      player.cash -= effectiveCost;
      player.influence.churchSupport = Math.min(100, player.influence.churchSupport + Math.round(16 * powerMult));
      player.influence.social += Math.round(12 * powerMult);
      state.voterMood = Math.min(100, state.voterMood + 6);
      player.actionCooldowns[actionId] = action.cooldownTicks;
      return {
        ok: true,
        message: en
          ? 'Civic & clergy backing strengthened — public approval rising!'
          : 'Sojusz z duchowieństwem umocniony — rośnie poparcie społeczne!',
      };
    }

    case 'media_campaign': {
      player.cash -= effectiveCost;
      player.influence.mediaControl = Math.min(100, player.influence.mediaControl + Math.round(16 * powerMult));
      player.influence.social += Math.round(14 * powerMult);
      player.reputation = Math.min(100, player.reputation + 8);
      player.actionCooldowns[actionId] = action.cooldownTicks;
      return {
        ok: true,
        message: en
          ? 'Media narrative shifted in favor of your empire.'
          : 'Narracja medialna przechylona na korzyść Twojego imperium.',
      };
    }

    case 'voter_mobilization': {
      player.cash -= effectiveCost;
      player.influence.social += Math.round(18 * powerMult);
      player.influence.voterApproval = Math.min(100, player.influence.voterApproval + 14);
      if (!state.activeLaws.includes('lower_zus')) {
        state.activeLaws.push('lower_zus');
      }
      player.actionCooldowns[actionId] = action.cooldownTicks;
      return {
        ok: true,
        message: en
          ? 'Voters pressured the government into cutting employer payroll tax by 10%!'
          : 'Wyborcy wymusili na rządzie obniżkę składek ZUS o 10%!',
      };
    }

    case 'organize_boycott': {
      if (!targetPlayer) {
        return {
          ok: false,
          message: en ? 'Select a rival corporation to boycott.' : 'Wybierz konkurenta do objęcia bojkotem.',
        };
      }
      player.cash -= effectiveCost;
      player.influence.social += Math.round(10 * powerMult);
      player.actionCooldowns[actionId] = action.cooldownTicks;
      if (player.statsAccum) {
        player.statsAccum.hostilePressuresCount = (player.statsAccum.hostilePressuresCount ?? 0) + 1;
      }
      let hitCount = 0;
      for (const p of state.plots) {
        if (p.ownerId === targetPlayer.id && p.building) {
          p.building.boycottedTicks = 10;
          hitCount++;
        }
      }
      pushInfluenceNews(
        state,
        `Bojkot konsumencki uderza w ${targetPlayer.companyName}!`,
        `Organizacje społeczne wzywają do unikania usług koncernu (${hitCount} obiektów objętych presją przez 10 tur).`
      );
      return {
        ok: true,
        message: en
          ? `Boycott launched! ${targetPlayer.companyName} revenues drop 25% for 10 ticks.`
          : `Bojkot ogłoszony! Przychody ${targetPlayer.companyName} spadają o 25% na 10 tur.`,
      };
    }

    default:
      return { ok: false, message: en ? 'Unsupported operation.' : 'Nieobsługiwana operacja.' };
  }
}

function pushInfluenceNews(state: GameState, headline: string, body: string, focusPlotId?: string): void {
  state.news = [
    {
      id: `inf_news_${state.time.tick}_${Math.random().toString(36).slice(2, 6)}`,
      headline,
      brief: body,
      fullText: body,
      analysis: 'Działanie z obszaru trzech filarów wpływów zmienia układ sił rynkowych.',
      hints: ['Monitoruj wskaźniki wpływów innych graczy w panelu Wpływy.'],
      type: 'neutral' as const,
      dateLabel: formatGameDate(state.time),
      tick: state.time.tick,
      read: false,
      focusPlotId,
    },
    ...state.news,
  ].slice(0, 40);
}
