import { BUILDING_DEFINITIONS } from '../data/buildings';
import type { Building, BuildingTechNode } from './types';

export type BuildingTechDefNode = Omit<BuildingTechNode, 'progress' | 'status'>;

/**
 * Migruje starszy budynek (z osadzoną pełną tablicą techTree) do lekkiej postaci:
 * przechowuje wyłącznie `unlockedTechIds`, `activeResearchId` i `activeResearchProgress`,
 * a statyczne opisy i efekty są czytane bezpośrednio z katalogu `BUILDING_DEFINITIONS`.
 */
export function stripTechTreeFromBuilding(building: Building): void {
  const doneSet = new Set<string>(Array.isArray(building.unlockedTechIds) ? building.unlockedTechIds : []);
  if (Array.isArray(building.techTree)) {
    for (const node of building.techTree) {
      if (node.status === 'done') {
        doneSet.add(node.id);
      } else if (node.status === 'researching') {
        if (!building.activeResearchId) building.activeResearchId = node.id;
        if (building.activeResearchProgress === undefined) {
          building.activeResearchProgress = Number(node.progress ?? 0);
        }
      }
    }
    delete building.techTree;
  }
  building.unlockedTechIds = Array.from(doneSet);
  if (!building.activeResearchId) {
    building.activeResearchProgress = 0;
  } else if (building.activeResearchProgress === undefined) {
    building.activeResearchProgress = 0;
  }
}

export function getBuildingDoneTechIds(building: Building): Set<string> {
  const doneSet = new Set<string>(Array.isArray(building.unlockedTechIds) ? building.unlockedTechIds : []);
  if (Array.isArray(building.techTree)) {
    for (const node of building.techTree) {
      if (node.status === 'done') doneSet.add(node.id);
    }
  }
  return doneSet;
}

export function getBuildingDoneTechNodes(building: Building): BuildingTechDefNode[] {
  const def = BUILDING_DEFINITIONS[building.type];
  if (!def) return [];
  const doneSet = getBuildingDoneTechIds(building);
  if (doneSet.size === 0) return [];
  return def.internalTechTree.filter((n) => doneSet.has(n.id));
}

export function hasBuildingTechDone(
  building: Building | null | undefined,
  predicate: (node: BuildingTechDefNode) => boolean
): boolean {
  if (!building) return false;
  const def = BUILDING_DEFINITIONS[building.type];
  if (!def) return false;
  const doneSet = getBuildingDoneTechIds(building);
  if (doneSet.size === 0) return false;
  for (let i = 0; i < def.internalTechTree.length; i++) {
    const n = def.internalTechTree[i];
    if (doneSet.has(n.id) && predicate(n)) return true;
  }
  return false;
}

export function getBuildingTechTree(building: Building): BuildingTechNode[] {
  const def = BUILDING_DEFINITIONS[building.type];
  if (!def) return [];
  const doneSet = getBuildingDoneTechIds(building);
  let activeId = building.activeResearchId;
  let activeProg = building.activeResearchProgress ?? 0;
  if (Array.isArray(building.techTree)) {
    const legacyActive = building.techTree.find((n) => n.status === 'researching');
    if (legacyActive) {
      activeId = activeId ?? legacyActive.id;
      if (building.activeResearchProgress === undefined) activeProg = legacyActive.progress ?? 0;
    }
  }
  return def.internalTechTree.map((defNode) => {
    if (doneSet.has(defNode.id)) {
      return { ...defNode, status: 'done' as const, progress: 100 };
    }
    if (activeId && defNode.id === activeId) {
      return { ...defNode, status: 'researching' as const, progress: activeProg };
    }
    const excluded = Boolean(
      defNode.exclusiveWith?.some((eid) => doneSet.has(eid) || activeId === eid)
    );
    if (excluded) {
      return { ...defNode, status: 'excluded' as const, progress: 0 };
    }
    const prereqMet = defNode.prerequisites.every((pid) => doneSet.has(pid));
    return {
      ...defNode,
      status: prereqMet ? ('available' as const) : ('locked' as const),
      progress: 0,
    };
  });
}
