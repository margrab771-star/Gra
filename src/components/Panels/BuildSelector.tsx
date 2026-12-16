import React, { useEffect, useState } from 'react';
import {
  BUILDING_CATEGORIES,
  CORPORATION_LEVELS,
  TERRAIN_NAMES,
} from '../../config/gameConfig';
import { BUILDING_DEFINITION_LIST } from '../../data/buildings';
import { RESOURCE_DEFINITIONS } from '../../data/resources';
import {
  checkBuildingRequirements,
  getBuildingConstructionCost,
  isBuildingAllowedInScenario,
} from '../../engine/BuildingSystem';
import { hasPlayerDiscoveredPlot } from '../../engine/PlotSystem';
import { evaluateNonFinancialRequirements } from '../../engine/RequirementsSystem';
import { previewBuildingSynergyAtPlot } from '../../engine/SynergySystem';
import { getPlotRoadAccessDetail, isRoadExemptBuilding } from '../../engine/TransportSystem';
import type {
  BuildingCategory,
  BuildingType,
  GameState,
  Player,
  Plot,
  ResourceType,
  TechBranch,
} from '../../engine/types';
import { formatMoney } from '../../utils/formatters';
import { translateBuildingDef } from '../../i18n/buildingsEn';
import {
  localizeBuildingCategory,
  localizeCorpLevel,
  localizeResourceName,
  localizeTechNode,
  localizeTerrain,
} from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import { DarkToggle } from '../HUD/DarkControls';

interface BuildSelectorProps {
  plot: Plot;
  gameState: GameState;
  currentPlayer: Player;
  onBuild: (plotId: string, buildingType: BuildingType) => void;
  onBuyMissingResource: (resource: ResourceType, amount: number) => void;
  onHoverBuildingType?: (buildingType: BuildingType | null) => void;
  onBack: () => void;
}

const TECH_BRANCH_LABELS_PL: Record<TechBranch, string> = {
  industrial: 'Przemysł i Wydobycie',
  modern: 'Nauka i Energetyka',
  logistics: 'Logistyka i Handel',
  safety: 'BHP, Medycyna i Atrakcje',
  military: 'Nauka Militarna',
};

const TECH_BRANCH_LABELS_EN: Record<TechBranch, string> = {
  industrial: 'Industry & Mining',
  modern: 'Science & Energy',
  logistics: 'Logistics & Trade',
  safety: 'Safety, Health & Leisure',
  military: 'Military Science',
};

export const BuildSelector: React.FC<BuildSelectorProps> = React.memo(
  ({
    plot,
    gameState,
    currentPlayer,
    onBuild,
    onBuyMissingResource,
    onHoverBuildingType,
    onBack,
  }) => {
    const { lang } = useI18n();
    const techBranchLabels = lang === 'en' ? TECH_BRANCH_LABELS_EN : TECH_BRANCH_LABELS_PL;
    const [selectedCategory, setSelectedCategory] = useState<BuildingCategory | 'all'>('all');
    const [showLockedTiers, setShowLockedTiers] = useState<boolean>(false);

    useEffect(() => {
      return () => {
        onHoverBuildingType?.(null);
      };
    }, [onHoverBuildingType]);

    const corpTier = localizeCorpLevel(CORPORATION_LEVELS[currentPlayer.corporationLevel], lang);
    const nextTier =
      currentPlayer.corporationLevel < 5
        ? localizeCorpLevel(
            CORPORATION_LEVELS[(currentPlayer.corporationLevel + 1) as 2 | 3 | 4 | 5],
            lang
          )
        : null;

    const ownedBldCount = gameState.plots.filter(
      (p) => p.ownerId === currentPlayer.id && p.building !== null
    ).length;

    const categoryFiltered = BUILDING_DEFINITION_LIST.filter((def) => {
      if (def.hiddenFromBuildMenu) return false;
      if (!isBuildingAllowedInScenario(def.type, gameState.settings.scenarioId)) return false;
      if (selectedCategory !== 'all' && def.category !== selectedCategory) return false;
      if (def.requiredCosmeticUnlockId) {
        if (def.type === 'season1DominionSpire') return true;
        return Boolean(currentPlayer.playerCard?.unlockedMonumentIds?.includes(def.type));
      }
      return true;
    });

    const isMissileScenario = gameState.settings.scenarioId === 'missile_warfare';
    const effectiveReqCorp = (def: (typeof BUILDING_DEFINITION_LIST)[number]) =>
      isMissileScenario && def.type === 'missileSilo' ? 1 : def.requiredCorpLevel;

    const buildableNow = categoryFiltered.filter(
      (def) =>
        effectiveReqCorp(def) <= currentPlayer.corporationLevel &&
        (!def.unlockTech || currentPlayer.globalTech[def.unlockTech]?.status === 'done') &&
        (!def.requiredCosmeticUnlockId ||
          Boolean(currentPlayer.playerCard?.unlockedMonumentIds?.includes(def.type)))
    );

    const buildableNowSet = new Set(buildableNow.map((def) => def.type));
    const lockedCount = categoryFiltered.length - buildableNow.length;
    const filtered = showLockedTiers
      ? categoryFiltered
      : categoryFiltered.filter(
          (def) => buildableNowSet.has(def.type) || def.type === 'season1DominionSpire'
        );
    const roadAccessDetail = getPlotRoadAccessDetail(gameState, plot, currentPlayer.id);
    const plotHasRoadAccess = roadAccessDetail === 'connected';
    const isIsolatedRoadWarning = roadAccessDetail === 'isolated_road';
    const terrainLabel = localizeTerrain(plot.terrain, TERRAIN_NAMES[plot.terrain], lang);

    return (
      <div id="build-selector" className="space-y-3 animate-fadeIn">
        <div className="flex items-center justify-between border-b border-[#243044] pb-2 gap-2">
          <div className="min-w-0">
            <div className="text-xs font-mono text-amber-400 truncate">
              {lang === 'en' ? 'INVESTMENT AT' : 'INWESTYCJA NA'} ({plot.gridX}, {plot.gridY}) · {terrainLabel}
            </div>
            <h3 className="text-sm font-semibold text-slate-100">
              {lang === 'en' ? 'Structure Catalog' : 'Katalog Struktur'} ({filtered.length}/{categoryFiltered.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              onHoverBuildingType?.(null);
              onBack();
            }}
            className="px-2.5 py-1.5 rounded bg-[#1c2434] hover:bg-[#263146] text-xs text-slate-200 shrink-0 transition-colors"
          >
            {lang === 'en' ? '← Back' : '← Wróć'}
          </button>
        </div>

        {/* Ostrzeżenie o braku lub izolacji drogi przy działce */}
        {!plotHasRoadAccess && (
          <div
            className={`p-2.5 rounded-lg border text-[11px] leading-snug flex items-start gap-2 ${
              isIsolatedRoadWarning
                ? 'bg-amber-950/60 border-amber-500/60 text-amber-200'
                : 'bg-rose-950/60 border-rose-500/60 text-rose-200'
            }`}
          >
            <span className="shrink-0">{isIsolatedRoadWarning ? '⚠️' : '🚫🛣️'}</span>
            <span>
              {isIsolatedRoadWarning ? (
                lang === 'en' ? (
                  <>
                    Isolated road — connect it to the City Center or road network (or a same-company Warehouse for mining). New buildings (other than Corporate HQ and City Park) produce <strong>{formatMoney(0)}</strong> and <strong>0</strong> output until linked!
                  </>
                ) : (
                  <>
                    Droga odizolowana — połącz ją z Centrum Miasta lub siecią dróg (dla kopalń także z Magazynem firmy). Nowe budynki (poza HQ i Parkiem Miejskim) wygenerują <strong>0 zł</strong> i <strong>0</strong> produkcji do czasu połączenia!
                  </>
                )
              ) : lang === 'en' ? (
                <>
                  No adjacent road or HQ on neighboring tiles (N/S/E/W). New buildings (other than Corporate HQ and City Park) produce <strong>{formatMoney(0)}</strong> and <strong>0</strong> output until connected by road!
                </>
              ) : (
                <>
                  Brak przyległej drogi (N/S/E/W). Nowe budynki (poza Siedzibą Główną HQ i Parkiem Miejskim) wygenerują <strong>0 zł</strong> i <strong>0</strong> produkcji, dopóki nie doprowadzisz drogi!
                </>
              )}
            </span>
          </div>
        )}

        {/* Status Etapu Korporacji i ciemny przełącznik podglądu przyszłych struktur */}
        <div className="p-2.5 rounded-lg bg-[#0b0f17] border border-[#243044] space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-amber-300">
              {lang === 'en' ? `Tier ${corpTier.level}/5:` : `Etap ${corpTier.level}/5:`} {corpTier.name}
            </span>
            {nextTier && (
              <span className="text-slate-400 truncate" title={nextTier.description}>
                {lang === 'en' ? 'Next:' : 'Następny:'} {formatMoney(nextTier.minNetWorth)}, {nextTier.minBuildings}{' '}
                {lang === 'en' ? 'bldg.' : 'bud.'}
              </span>
            )}
          </div>
          <DarkToggle
            checked={showLockedTiers}
            onChange={setShowLockedTiers}
            label={
              lang === 'en'
                ? `Preview future / locked structures (${lockedCount})`
                : `Podgląd przyszłych / zablokowanych struktur (${lockedCount})`
            }
            sublabel={
              showLockedTiers
                ? lang === 'en'
                  ? 'Showing all buildings with full requirement checklists'
                  : 'Widzisz wszystkie budynki z pełną checklistą wymagań'
                : lang === 'en'
                  ? 'Showing only investments unlocked at your current tier'
                  : 'Pokazuje wyłącznie odblokowane inwestycje na Twoim etapie'
            }
          />
        </div>

        {/* Wielowierszowa siatka kategorii — 100% widoczności */}
        <div className="flex flex-wrap gap-1 lg:gap-1.5 pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`px-1.5 lg:px-2 py-1 rounded-md text-[10.5px] lg:text-[11px] font-medium border transition-colors ${
              selectedCategory === 'all'
                ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                : 'bg-[#0b0f17] border-[#243044] text-slate-400 hover:text-slate-200'
            }`}
          >
            {lang === 'en' ? '🌐 All' : '🌐 Wszystkie'}
          </button>
          {BUILDING_CATEGORIES.map((cat) => {
            const catLabel = localizeBuildingCategory(cat.key, cat.label, lang);
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setSelectedCategory(cat.key)}
                title={catLabel}
                className={`px-1.5 lg:px-2 py-1 rounded-md text-[10.5px] lg:text-[11px] font-medium border flex items-center gap-1 transition-colors ${
                  selectedCategory === cat.key
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-[#0b0f17] border-[#243044] text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>{cat.icon}</span>
                <span>{catLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Lista struktur */}
        <div className="space-y-2.5 pr-0.5">
          {filtered.length === 0 ? (
            <div className="p-4 rounded-lg bg-[#0b0f17] border border-[#243044] text-center text-xs text-slate-400 space-y-2">
              <div>
                {lang === 'en'
                  ? 'No unlocked structures in this category at your current corporate tier.'
                  : 'Brak odblokowanych struktur w tej kategorii na obecnym etapie.'}
              </div>
              <button
                type="button"
                onClick={() => setShowLockedTiers(true)}
                className="px-3 py-1.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 font-semibold"
              >
                {lang === 'en' ? 'Enable locked structure preview' : 'Włącz podgląd przyszłych struktur'}
              </button>
            </div>
          ) : (
            filtered.map((rawDef) => {
              const def = translateBuildingDef(rawDef, lang);
              const check = checkBuildingRequirements(currentPlayer, plot, def.type, gameState);
              const totalCost = getBuildingConstructionCost(def.type, gameState, currentPlayer);
              const inputEntries = Object.entries(def.inputs);
              const outputEntries = Object.entries(def.outputs);
              const constructionEntries = Object.entries(def.buildConstructionInputs);
              const reqEval = evaluateNonFinancialRequirements(
                def.requirements,
                currentPlayer,
                gameState,
                undefined,
                plot
              );

              const effectiveReqLevel = effectiveReqCorp(rawDef);
              const requiredCorpInfo = localizeCorpLevel(CORPORATION_LEVELS[effectiveReqLevel], lang);
              const corpMet = currentPlayer.corporationLevel >= effectiveReqLevel;
              const terrainMet = def.requiredTerrain.includes(plot.terrain);
              const depositMet = def.requiredDeposit
                ? hasPlayerDiscoveredPlot(plot, currentPlayer.id, currentPlayer, gameState) &&
                  plot.deposits.some((d) => d.type === def.requiredDeposit)
                : true;
              const cashMet = currentPlayer.cash >= totalCost;
              const rawUnlockTechDef = def.unlockTech
                ? gameState.globalTechDefs.find((t) => t.id === def.unlockTech)
                : undefined;
              const unlockTechDef = rawUnlockTechDef ? localizeTechNode(rawUnlockTechDef, lang) : undefined;
              const unlockTechMet = def.unlockTech
                ? currentPlayer.globalTech[def.unlockTech]?.status === 'done'
                : true;
              const hqDuplicate =
                def.type === 'corporateHQ' &&
                gameState.plots.some(
                  (p) => p.ownerId === currentPlayer.id && p.building?.type === 'corporateHQ'
                );
              const spireDuplicate =
                def.type === 'season1DominionSpire' &&
                gameState.plots.some(
                  (p) =>
                    p.ownerId === currentPlayer.id &&
                    p.building?.type === 'season1DominionSpire'
                );
              const spireLocked =
                def.type === 'season1DominionSpire' &&
                !currentPlayer.playerCard?.unlockedMonumentIds?.includes('season1DominionSpire');

              const showFullChecklist =
                !check.ok || showLockedTiers || !corpMet || !unlockTechMet || spireLocked || spireDuplicate;
              const synPreview = previewBuildingSynergyAtPlot(gameState, plot, def.type);

              return (
                <div
                  key={def.type}
                  onMouseEnter={() => onHoverBuildingType?.(def.type)}
                  onMouseLeave={() => onHoverBuildingType?.(null)}
                  className={`p-3 rounded-lg border transition-all ${
                    check.ok
                      ? 'bg-[#0b0f17] border-[#243044] hover:border-amber-400/60'
                      : 'bg-[#0b0f17]/80 border-[#1b2434]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="text-xl shrink-0">{def.icon}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-100 text-sm leading-tight">
                            {def.name}
                          </span>
                          {spireLocked && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/55 text-[10px] font-semibold text-amber-200">
                              {lang === 'en'
                                ? '🔒 Reward: Season 1 Battle Pass (Tier 30)'
                                : '🔒 Nagroda: Karnet Sezon 1 (Poz. 30)'}
                            </span>
                          )}
                          {def.type === 'season1DominionSpire' && !spireLocked && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-[10px] font-semibold text-amber-300">
                              {lang === 'en' ? '🏆 S1 Tier 30 • Max 1' : '🏆 Sezon 1 Poz. 30 • Maks. 1'}
                            </span>
                          )}
                          {!corpMet && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-[10px] font-semibold text-amber-300">
                              🔒 {lang === 'en' ? 'Tier' : 'Etap'} {effectiveReqLevel}: {requiredCorpInfo.name}
                            </span>
                          )}
                          {def.type === 'corporateHQ' && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/40 text-[10px] font-semibold text-sky-300">
                              {lang === 'en' ? 'Max 1 / corp' : 'Maks. 1 / firma'}
                            </span>
                          )}
                          {!plotHasRoadAccess && !isRoadExemptBuilding(def.type) && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/50 text-[10px] font-semibold text-rose-300">
                              {lang === 'en' ? '🚫 No adjacent road' : '🚫 Brak drogi obok'}
                            </span>
                          )}
                          {synPreview.netPercent !== 0 && (
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                                synPreview.netPercent > 0
                                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                                  : 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                              }`}
                            >
                              {lang === 'en' ? 'Synergy:' : 'Synergia:'}{' '}
                              {synPreview.netPercent > 0 ? `+${synPreview.netPercent}%` : `${synPreview.netPercent}%`}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                          {def.description}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`font-mono text-xs font-bold shrink-0 ${
                        cashMet ? 'text-amber-300' : 'text-rose-400'
                      }`}
                    >
                      {formatMoney(totalCost)}
                    </span>
                  </div>

                  {/* Wsad / Produkcja / Media */}
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                    {inputEntries.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/20">
                        {lang === 'en' ? 'Inputs:' : 'Wsad:'}{' '}
                        {inputEntries
                          .map(
                            ([r, q]) =>
                              `${localizeResourceName(r as ResourceType, RESOURCE_DEFINITIONS[r as ResourceType].name, lang)} (${q})`
                          )
                          .join(', ')}
                      </span>
                    )}
                    {outputEntries.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                        {lang === 'en' ? 'Output:' : 'Produkcja:'}{' '}
                        {outputEntries
                          .map(
                            ([r, q]) =>
                              `${localizeResourceName(r as ResourceType, RESOURCE_DEFINITIONS[r as ResourceType].name, lang)} (${q})`
                          )
                          .join(', ')}
                      </span>
                    )}
                    {def.baseRevenue > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20">
                        {lang === 'en' ? 'Services:' : 'Usługi:'} {formatMoney(def.baseRevenue)}/T
                      </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded bg-[#182130] text-slate-300">
                      👥 {def.maxWorkers} {lang === 'en' ? 'staff' : 'et.'} · ⚡{' '}
                      {def.electricityUsage < 0
                        ? `+${Math.abs(def.electricityUsage)} MW`
                        : `-${def.electricityUsage} MW`}{' '}
                      · 💧{' '}
                      {def.waterUsage < 0
                        ? `+${Math.abs(def.waterUsage)} m³`
                        : `-${def.waterUsage} m³`}
                      {(def.sewageUsage ?? 0) !== 0 &&
                        ` · 🚰 ${(def.sewageUsage ?? 0) < 0 ? `+${Math.abs(def.sewageUsage ?? 0)}` : `-${def.sewageUsage}`} m³`}
                      {(def.wasteUsage ?? 0) !== 0 &&
                        ` · 🗑️ ${(def.wasteUsage ?? 0) < 0 ? `+${Math.abs(def.wasteUsage ?? 0)}` : `-${def.wasteUsage}`} t`}
                      {' · 🛠️ '}
                      {formatMoney(def.baseMaintenance)}/T
                    </span>
                  </div>

                  {/* Pełna checklista wymagań odblokowania i budowy */}
                  {showFullChecklist && (
                    <div className="mt-2 p-2 rounded bg-[#111827] border border-[#1e293b] space-y-1 text-[11px]">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        {lang === 'en' ? 'Requirements & Unlock Checklist' : 'Checklista Wymagań i Odblokowania'}
                      </div>

                      {effectiveReqLevel > 1 && (
                        <div className={corpMet ? 'text-emerald-400' : 'text-rose-400'}>
                          <span className="font-bold mr-1">{corpMet ? '✓' : '✕'}</span>
                          <span>
                            {lang === 'en' ? 'Tier' : 'Etap'} {effectiveReqLevel}/5: {requiredCorpInfo.name} ({lang === 'en' ? 'Net Worth' : 'Wycena'}{' '}
                            {formatMoney(currentPlayer.netWorth)} /{' '}
                            {formatMoney(requiredCorpInfo.minNetWorth)} · {lang === 'en' ? 'Buildings:' : 'Budynki:'}{' '}
                            {ownedBldCount}/{requiredCorpInfo.minBuildings})
                          </span>
                          {!corpMet && (
                            <div className="text-[10px] text-slate-400 pl-3.5">
                              {requiredCorpInfo.requiresTechOrEdu}
                            </div>
                          )}
                        </div>
                      )}

                      {unlockTechDef &&
                        !reqEval.items.some((i) => i.id === `tech_${unlockTechDef.id}`) && (
                          <div className={unlockTechMet ? 'text-emerald-400' : 'text-rose-400'}>
                            <span className="font-bold mr-1">{unlockTechMet ? '✓' : '✕'}</span>
                            <span>
                              {lang === 'en' ? 'Technology' : 'Technologia'} [{techBranchLabels[unlockTechDef.branch]}]:{' '}
                              {unlockTechDef.name}
                            </span>
                          </div>
                        )}

                      <div className={terrainMet ? 'text-emerald-400' : 'text-rose-400'}>
                        <span className="font-bold mr-1">{terrainMet ? '✓' : '✕'}</span>
                        <span>
                          {lang === 'en' ? 'Terrain:' : 'Teren:'}{' '}
                          {def.requiredTerrain.map((t) => localizeTerrain(t, TERRAIN_NAMES[t], lang)).join(', ')}
                        </span>
                      </div>

                      {def.requiredDeposit && (
                        <div className={depositMet ? 'text-emerald-400' : 'text-rose-400'}>
                          <span className="font-bold mr-1">{depositMet ? '✓' : '✕'}</span>
                          <span>
                            {lang === 'en'
                              ? `Discovered ${localizeResourceName(def.requiredDeposit, RESOURCE_DEFINITIONS[def.requiredDeposit].name, lang)} seam (via Geological Survey)`
                              : `Odkryte złoże ${RESOURCE_DEFINITIONS[def.requiredDeposit].genitiveName} (przez Badanie Geologiczne)`}
                          </span>
                        </div>
                      )}

                      {hqDuplicate && (
                        <div className="text-rose-400">
                          <span className="font-bold mr-1">✕</span>
                          <span>
                            {lang === 'en'
                              ? 'Corporate HQ has already been constructed in your empire.'
                              : 'Siedziba Główna HQ została już zbudowana w Twoim imperium.'}
                          </span>
                        </div>
                      )}
                      {spireLocked && (
                        <div className="text-amber-300">
                          <span className="font-bold mr-1">✕</span>
                          <span>
                            {lang === 'en'
                              ? 'Exclusive Season 1 Battle Pass (Tier 30) reward — claim in Menu -> Battle Pass (never sold in CEO Shop).'
                              : 'Ekskluzywna nagroda Karnetu Sezon 1 (Poz. 30) — odbierz w Menu -> Karnet Bojowy (niedostępna w Sklepie Prezesa).'}
                          </span>
                        </div>
                      )}
                      {spireDuplicate && (
                        <div className="text-rose-400">
                          <span className="font-bold mr-1">✕</span>
                          <span>
                            {lang === 'en'
                              ? 'Season 1 Dominion Spire has already been constructed in your empire (max 1).'
                              : 'Wieża Dominacji Sezonu 1 została już zbudowana w Twoim imperium (maks. 1).'}
                          </span>
                        </div>
                      )}

                      {reqEval.items.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-start justify-between gap-2"
                        >
                          <div className={item.met ? 'text-emerald-400' : 'text-rose-400'}>
                            <span className="font-bold mr-1">{item.met ? '✓' : '✕'}</span>
                            <span>{item.label}</span>
                            {!item.met && (
                              <div className="text-[10px] text-slate-400 pl-3.5">{item.hint}</div>
                            )}
                          </div>
                          {item.missingResource && (
                            <button
                              type="button"
                              onClick={() =>
                                onBuyMissingResource(
                                  item.missingResource!.resource,
                                  item.missingResource!.missingAmount
                                )
                              }
                              disabled={currentPlayer.cash < item.missingResource.spotCost}
                              className="px-1.5 py-0.5 rounded bg-sky-600/25 hover:bg-sky-600/40 border border-sky-400/40 text-sky-200 text-[10px] shrink-0 disabled:opacity-40"
                            >
                              {lang === 'en' ? '+Buy' : '+Kup'} ({formatMoney(item.missingResource.spotCost)})
                            </button>
                          )}
                        </div>
                      ))}

                      {constructionEntries.length > 0 && (
                        <div className="text-slate-300 pt-0.5">
                          <span className="text-sky-400 mr-1">🧱</span>
                          {lang === 'en' ? 'Build materials:' : 'Materiały budowlane:'}{' '}
                          {constructionEntries
                            .map(
                              ([r, q]) =>
                                `${localizeResourceName(r as ResourceType, RESOURCE_DEFINITIONS[r as ResourceType].name, lang)} (${q})`
                            )
                            .join(', ')}
                        </div>
                      )}

                      <div className={cashMet ? 'text-emerald-400' : 'text-rose-400'}>
                        <span className="font-bold mr-1">{cashMet ? '✓' : '✕'}</span>
                        <span>
                          {lang === 'en' ? 'Build budget:' : 'Budżet budowy:'} {formatMoney(totalCost)} (
                          {lang === 'en' ? 'cash' : 'masz'} {formatMoney(currentPlayer.cash)})
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span
                      className="text-[11px] text-slate-400 italic leading-snug"
                      title={def.strategyHint}
                    >
                      {def.strategyHint}
                    </span>
                    <button
                      type="button"
                      disabled={!check.ok}
                      onClick={() => onBuild(plot.id, def.type)}
                      className="px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold shrink-0 transition-colors"
                    >
                      {check.ok
                        ? lang === 'en'
                          ? 'Build'
                          : 'Buduj'
                        : lang === 'en'
                          ? 'Locked'
                          : 'Zablokowane'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }
);
