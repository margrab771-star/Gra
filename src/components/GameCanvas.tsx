import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GAME_CONFIG,
  HEATMAP_MODE_OPTIONS,
  TERRAIN_NAMES,
  TOLL_RATE_CONFIG,
} from '../config/gameConfig';
import { BUILDING_DEFINITIONS } from '../data/buildings';
import { computeCloneBlueprint } from '../engine/BuildingSystem';
import {
  estimateBatchPlotsPurchaseCost,
  getExpansionPriceMultiplier,
  getPlayerOwnedPlotCount,
  getPlotPurchasePrice,
  getRoadBuildCostForPlot,
  hasPlayerSurveyedPlot,
  isPlotBuildingVisibleToViewer,
} from '../engine/PlotSystem';
import { getPlotRoadAccessDetail, isRoadExemptBuilding, stepVehiclePositions } from '../engine/TransportSystem';
import type { BuildingType, GameState, MapHeatmapMode, Plot } from '../engine/types';
import { useIsometricCamera } from '../hooks/useIsometricCamera';
import { getCurrentLanguage, translate } from '../i18n';
import { BUILDINGS_EN } from '../i18n/buildingsEn';
import {
  localizeHeatmapMode,
  localizeTerrain,
  localizeTollRate,
} from '../i18n/dataTranslations';
import { useI18n } from '../i18n/useI18n';
import { IsometricRenderer } from '../renderer/IsometricRenderer';
import { TILE_HEIGHT, TILE_WIDTH } from '../renderer/utils';
import { formatCompactMoney, formatMoney } from '../utils/formatters';
import { DarkToggle } from './HUD/DarkControls';

type MapToolMode = 'normal' | 'area_select' | 'road_local' | 'road_highway';

type CanvasGameState = Parameters<typeof getPlayerOwnedPlotCount>[0];
type CanvasPlayer = Parameters<typeof getRoadBuildCostForPlot>[1];

function estimateRoadDragCost(
  st: CanvasGameState,
  player: CanvasPlayer | undefined,
  pathIds: string[],
  roadClass: 'local' | 'highway'
): number {
  if (!player) return 0;
  let ownedStep = getPlayerOwnedPlotCount(st, player.id);
  return pathIds.reduce((sum, pid) => {
    const pl = st.plots.find((q) => q.id === pid);
    if (!pl || pl.building || (pl.irradiatedTicks ?? 0) > 0) return sum;
    if (pl.terrain === 'water') {
      if (pl.hasRoad) return sum;
      return sum + getRoadBuildCostForPlot(st, player, pl, 'bridge');
    }
    if (pl.ownerId !== null && pl.ownerId !== player.id) return sum;
    if (pl.ownerId === null && !pl.purchasable) return sum;
    if (pl.hasRoad && (roadClass === 'local' || pl.roadType === 'highway')) return sum;
    const buyStep = pl.ownerId === null ? getPlotPurchasePrice(pl, ownedStep++) : 0;
    return sum + buyStep + getRoadBuildCostForPlot(st, player, pl, roadClass);
  }, 0);
}

interface CloneBlueprintSource {
  buildingId: string;
  buildingType: BuildingType;
  includeUpgrades: boolean;
}

interface GameCanvasProps {
  gameState: GameState;
  selectedPlotId: string | null;
  showTransportRoutes?: boolean;
  heatmapMode?: MapHeatmapMode;
  targetMode?: 'missile' | 'nuke' | 'silo_tactical' | 'silo_strategic' | null;
  cloneBuildingType?: BuildingType | null;
  cloneBlueprintSource?: CloneBlueprintSource | null;
  mapToolMode?: MapToolMode;
  areaSelectedPlotIds?: string[];
  hoveredBuildType?: BuildingType | null;
  focusRequest?: { plotId: string; nonce: number } | null;
  rightPanelOpen?: boolean;
  performanceMode?: boolean;
  actionToast?: { text: string; ok: boolean } | null;
  missileAlert?: GameState['activeMissileAlert'];
  onFocusMissileAlert?: () => void;
  onCancelSpecialMode?: () => void;
  onTargetPlot?: (plotId: string) => void;
  onChangeHeatmapMode?: (mode: MapHeatmapMode) => void;
  onChangeMapToolMode?: (mode: MapToolMode) => void;
  onAreaSelectionChange?: (plotIds: string[]) => void;
  onBatchBuyPlots?: (plotIds: string[]) => void;
  onBatchSurveyPlots?: (plotIds: string[]) => void;
  onBatchBuildRoad?: (plotIds: string[], roadClass: 'local' | 'highway' | 'bridge') => void;
  onToggleCloneUpgrades?: (includeUpgrades: boolean) => void;
  onSelectPlot: (plotId: string | null) => void;
}

function buildManhattanRoadPath(
  plots: Plot[],
  startPlot: Plot,
  endPlot: Plot,
  allowWaterBridge = false
): string[] {
  const mapSize = Math.round(Math.sqrt(plots.length));
  const byCoord = new Map<string, Plot>();
  for (const p of plots) {
    byCoord.set(`${p.gridX},${p.gridY}`, p);
  }
  const pathIds: string[] = [];
  const seen = new Set<string>();
  const pushCoord = (gx: number, gy: number) => {
    if (gx < 0 || gy < 0 || gx >= mapSize || gy >= mapSize) return;
    const p = byCoord.get(`${gx},${gy}`);
    if (!p || (!allowWaterBridge && p.terrain === 'water') || p.building || (p.irradiatedTicks ?? 0) > 0) return;
    if (!seen.has(p.id)) {
      seen.add(p.id);
      pathIds.push(p.id);
    }
  };
  let cx = startPlot.gridX;
  let cy = startPlot.gridY;
  pushCoord(cx, cy);
  const dx = endPlot.gridX > cx ? 1 : -1;
  while (cx !== endPlot.gridX && pathIds.length < 48) {
    cx += dx;
    pushCoord(cx, cy);
  }
  const dy = endPlot.gridY > cy ? 1 : -1;
  while (cy !== endPlot.gridY && pathIds.length < 48) {
    cy += dy;
    pushCoord(cx, cy);
  }
  return pathIds;
}

export const GameCanvas: React.FC<GameCanvasProps> = React.memo(
  ({
    gameState,
    selectedPlotId,
    showTransportRoutes = true,
    heatmapMode = 'standard',
    targetMode = null,
    cloneBuildingType = null,
    cloneBlueprintSource = null,
    mapToolMode = 'normal',
    areaSelectedPlotIds = [],
    hoveredBuildType = null,
    focusRequest = null,
    rightPanelOpen = false,
    performanceMode = false,
    actionToast = null,
    missileAlert = null,
    onFocusMissileAlert,
    onCancelSpecialMode,
    onTargetPlot,
    onChangeHeatmapMode,
    onChangeMapToolMode,
    onAreaSelectionChange,
    onBatchBuyPlots,
    onBatchSurveyPlots,
    onBatchBuildRoad,
    onToggleCloneUpgrades,
    onSelectPlot,
  }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const tooltipRef = useRef<HTMLDivElement>(null);
    const tooltipTitleRef = useRef<HTMLDivElement>(null);
    const tooltipSubRef = useRef<HTMLDivElement>(null);

    const rendererRef = useRef<IsometricRenderer | null>(null);
    const stateRef = useRef(gameState);
    const selectedRef = useRef(selectedPlotId);
    const showRoutesRef = useRef(showTransportRoutes);
    const heatmapRef = useRef<MapHeatmapMode>(heatmapMode);
    const targetModeRef = useRef<'missile' | 'nuke' | 'silo_tactical' | 'silo_strategic' | null>(targetMode);
    const mapToolModeRef = useRef<MapToolMode>(mapToolMode);
    const areaSelectedRef = useRef<string[]>(areaSelectedPlotIds);
    const hoveredBuildTypeRef = useRef<BuildingType | null>(hoveredBuildType);
    const cloneBlueprintRef = useRef<CloneBlueprintSource | null>(cloneBlueprintSource);
    const hoveredPlotIdRef = useRef<string | null>(null);
    const containerWidthRef = useRef(800);
    const performanceModeRef = useRef(performanceMode);

    // Interaktywny stan przeciągania obszaru i dróg bez re-renderów Reacta podczas ruchu myszą
    const specialDragKindRef = useRef<'none' | 'area' | 'road'>('none');
    const dragStartPlotRef = useRef<Plot | null>(null);
    const liveAreaIdsRef = useRef<string[]>([]);
    const liveRoadIdsRef = useRef<string[]>([]);
    const lastTouchTsRef = useRef<number>(0);
    const [roadPreviewInfo, setRoadPreviewInfo] = useState<{ count: number; cost: number } | null>(
      null
    );

    const { cameraRef, centerOn, zoomBy, stepCameraAnimation, handlers } = useIsometricCamera(
      typeof window !== 'undefined' ? window.innerWidth * 0.45 : 500,
      130,
      1.05
    );

    useEffect(() => {
      stateRef.current = gameState;
      selectedRef.current = selectedPlotId;
      showRoutesRef.current = showTransportRoutes;
      heatmapRef.current = heatmapMode;
      targetModeRef.current = targetMode;
      mapToolModeRef.current = mapToolMode;
      areaSelectedRef.current = areaSelectedPlotIds;
      hoveredBuildTypeRef.current = hoveredBuildType;
      cloneBlueprintRef.current = cloneBlueprintSource;
      performanceModeRef.current = performanceMode;
      rendererRef.current?.setPerformanceMode(performanceMode);
    }, [
      gameState,
      selectedPlotId,
      showTransportRoutes,
      heatmapMode,
      targetMode,
      mapToolMode,
      areaSelectedPlotIds,
      hoveredBuildType,
      cloneBlueprintSource,
      performanceMode,
    ]);

    const initialFocusHandledRef = useRef(false);

    useEffect(() => {
      if (initialFocusHandledRef.current) return;
      if (focusRequest?.plotId) {
        initialFocusHandledRef.current = true;
        return;
      }
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const mapSize = gameState.settings.mapSize;
      centerOn(rect.width * 0.48, rect.height * 0.45 - mapSize * 14, mapSize > 24 ? 0.85 : 1.05);
    }, [gameState.settings.mapSize, focusRequest?.plotId, centerOn]);

    useEffect(() => {
      if (!focusRequest?.plotId) return;
      const plot = stateRef.current.plots.find((p) => p.id === focusRequest.plotId);
      const el = containerRef.current;
      if (!plot || !el) return;
      const rect = el.getBoundingClientRect();
      const targetZoom = Math.max(1.05, cameraRef.current.zoom);
      const tw = TILE_WIDTH * targetZoom;
      const th = TILE_HEIGHT * targetZoom;
      const ox = rect.width * 0.5 - (plot.gridX - plot.gridY) * (tw / 2);
      const oy = rect.height * 0.5 - (plot.gridX + plot.gridY) * (th / 2);
      centerOn(ox, oy, targetZoom);
      initialFocusHandledRef.current = true;
    }, [focusRequest, centerOn, cameraRef]);

    useEffect(() => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const renderer = new IsometricRenderer(canvas);
      renderer.setPerformanceMode(performanceModeRef.current);
      rendererRef.current = renderer;

      const updateSize = () => {
        const rect = container.getBoundingClientRect();
        containerWidthRef.current = rect.width;
        renderer.resize(rect.width, rect.height);
      };
      updateSize();

      const ro = new ResizeObserver(updateSize);
      ro.observe(container);

      let animId = 0;
      let lastTs = performance.now();
      let lastRenderTs = 0;
      const loop = (ts: number) => {
        if (performanceModeRef.current && ts - lastRenderTs < 33) {
          animId = requestAnimationFrame(loop);
          return;
        }
        const dt = Math.min(0.1, (ts - lastTs) / 1000);
        lastTs = ts;
        lastRenderTs = ts;
        stepCameraAnimation();
        const st = stateRef.current;
        if (!performanceModeRef.current && st.speed > 0 && st.phase === 'Playing') {
          stepVehiclePositions(st.vehicles, dt, st.speed);
        }
        renderer.render(
          st,
          cameraRef.current,
          hoveredPlotIdRef.current,
          selectedRef.current,
          st.vehicles,
          showRoutesRef.current,
          heatmapRef.current,
          targetModeRef.current,
          {
            areaHighlightIds:
              liveAreaIdsRef.current.length > 0 ? liveAreaIdsRef.current : areaSelectedRef.current,
            roadPreviewIds: liveRoadIdsRef.current,
            roadPreviewClass:
              mapToolModeRef.current === 'road_highway' ? 'highway' : 'local',
            previewBuildingType:
              hoveredBuildTypeRef.current ?? cloneBlueprintRef.current?.buildingType ?? null,
          }
        );
        animId = requestAnimationFrame(loop);
      };
      animId = requestAnimationFrame(loop);

      return () => {
        cancelAnimationFrame(animId);
        ro.disconnect();
      };
    }, [cameraRef, stepCameraAnimation]);

    const pickPlot = (clientX: number, clientY: number): Plot | null => {
      const canvas = canvasRef.current;
      const renderer = rendererRef.current;
      if (!canvas || !renderer) return null;
      const rect = canvas.getBoundingClientRect();
      return renderer.getPlotAtScreen(
        clientX - rect.left,
        clientY - rect.top,
        cameraRef.current,
        stateRef.current.plots
      );
    };

    const updateTooltipDom = (plot: Plot | null, localX: number, localY: number) => {
      const box = tooltipRef.current;
      const titleEl = tooltipTitleRef.current;
      const subEl = tooltipSubRef.current;
      if (!box || !titleEl || !subEl) return;

      const isRoadMode =
        mapToolModeRef.current === 'road_local' || mapToolModeRef.current === 'road_highway';
      if (!plot || (plot.terrain === 'water' && !plot.hasRoad && !isRoadMode)) {
        box.style.opacity = '0';
        return;
      }

      const curLang = getCurrentLanguage();
      box.style.opacity = '1';
      box.style.transform = `translate3d(${Math.min(localX + 14, containerWidthRef.current - 230)}px, ${Math.max(12, localY - 12)}px, 0)`;
      titleEl.textContent = `(${plot.gridX}, ${plot.gridY}) · ${localizeTerrain(plot.terrain, TERRAIN_NAMES[plot.terrain], curLang)}`;

      const curPid = stateRef.current.currentPlayerId;
      const curPlayer = stateRef.current.players.find((p) => p.id === curPid);
      if (plot.building) {
        const visible = isPlotBuildingVisibleToViewer(plot, curPid, curPlayer, stateRef.current);
        if (!visible) {
          subEl.className = 'text-amber-300 font-mono mt-0.5';
          subEl.textContent = translate('canvas.unknownFog', undefined, curLang);
        } else {
          const bName =
            curLang === 'en'
              ? BUILDINGS_EN[plot.building.type]?.name ?? plot.building.name
              : plot.building.name;
          const roadDetail = isRoadExemptBuilding(plot.building.type)
            ? 'connected'
            : getPlotRoadAccessDetail(stateRef.current, plot, plot.building.ownerId);
          const roadWarn =
            roadDetail === 'isolated_road'
              ? ` · ⚠️ ${translate('canvas.isolatedRoadShort', undefined, curLang)}`
              : roadDetail === 'no_adjacent_road' ||
                  plot.building.status.noRoadLink ||
                  plot.building.logisticsMode === 'isolated'
                ? ` · 🚫 ${translate('canvas.noRoadShort', undefined, curLang)}`
                : '';
          subEl.className = roadWarn ? 'text-amber-300 font-mono mt-0.5' : 'text-emerald-400 font-mono mt-0.5';
          subEl.textContent = `${plot.building.icon} ${bName} (${translate('canvas.damagePct', { pct: Math.round(plot.building.damagePercent) }, curLang)})${roadWarn}`;
        }
      } else if (plot.hasRoad) {
        const owner = plot.ownerId
          ? stateRef.current.players.find((p) => p.id === plot.ownerId)?.companyName
          : translate('canvas.roadGeneric', undefined, curLang);
        const roadName =
          plot.roadType === 'bridge'
            ? translate('canvas.roadBridge', undefined, curLang)
            : plot.roadType === 'highway'
              ? translate('canvas.roadHighway', undefined, curLang)
              : translate('canvas.roadLocal', undefined, curLang);
        const tollTxt = plot.roadBlocked
          ? translate('canvas.roadBlocked', undefined, curLang)
          : localizeTollRate(
              plot.tollRate ?? 'free',
              TOLL_RATE_CONFIG[plot.tollRate ?? 'free'].label,
              curLang
            );
        const segRoadDetail = getPlotRoadAccessDetail(stateRef.current, plot, plot.ownerId ?? curPid);
        const isoHint =
          segRoadDetail === 'isolated_road'
            ? ` · ⚠️ ${translate('canvas.isolatedRoadShort', undefined, curLang)}`
            : '';
        subEl.className =
          segRoadDetail === 'isolated_road'
            ? 'text-amber-300 mt-0.5'
            : plot.roadType === 'bridge'
              ? 'text-sky-300 mt-0.5'
              : 'text-amber-300 mt-0.5';
        subEl.textContent = `${plot.roadType === 'bridge' ? '🌉' : '🛣️'} ${roadName} (${owner ?? ''}) · ${tollTxt}${isoHint}`;
      } else if (plot.terrain === 'water') {
        subEl.className = 'text-sky-300 mt-0.5';
        subEl.textContent = translate(
          'canvas.waterBridgeHint',
          { cost: formatMoney(GAME_CONFIG.bridgeCost, curLang) },
          curLang
        );
      } else if (plot.ownerId) {
        const owner = stateRef.current.players.find((p) => p.id === plot.ownerId);
        subEl.className = 'text-sky-400 mt-0.5';
        subEl.textContent = translate(
          'canvas.ownerLabel',
          { name: owner?.companyName ?? translate('canvas.playerFallback', undefined, curLang) },
          curLang
        );
      } else {
        const surveyedTxt = hasPlayerSurveyedPlot(plot, curPid)
          ? plot.deposits.length > 0
            ? translate('canvas.depositFound', undefined, curLang)
            : translate('canvas.surveyEmpty', undefined, curLang)
          : '';
        const viewer = stateRef.current.players.find((p) => p.id === curPid);
        const ownedCnt = viewer ? getPlayerOwnedPlotCount(stateRef.current, viewer.id) : 0;
        const effectivePrice = getPlotPurchasePrice(plot, ownedCnt);
        const expMult = getExpansionPriceMultiplier(ownedCnt, plot.price);
        const expMultLabel = expMult.toLocaleString(curLang === 'en' ? 'en-US' : 'pl-PL', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        subEl.className = 'text-amber-400 font-mono mt-0.5';
        subEl.textContent = translate(
          'canvas.priceLabel',
          {
            price: formatCompactMoney(effectivePrice, curLang),
            mult: ownedCnt > 0 ? ` (×${expMultLabel})` : '',
            survey: surveyedTxt,
          },
          curLang
        );
      }
    };

    const computeAreaIds = (startPlot: Plot, endPlot: Plot): string[] => {
      const minX = Math.min(startPlot.gridX, endPlot.gridX);
      const maxX = Math.max(startPlot.gridX, endPlot.gridX);
      const minY = Math.min(startPlot.gridY, endPlot.gridY);
      const maxY = Math.max(startPlot.gridY, endPlot.gridY);
      const ids: string[] = [];
      for (const p of stateRef.current.plots) {
        if (
          p.gridX >= minX &&
          p.gridX <= maxX &&
          p.gridY >= minY &&
          p.gridY <= maxY &&
          p.terrain !== 'water' &&
          (p.irradiatedTicks ?? 0) <= 0
        ) {
          ids.push(p.id);
          if (ids.length >= 64) break;
        }
      }
      return ids;
    };

    const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (Date.now() - lastTouchTsRef.current < 650) return;
      const mode = mapToolModeRef.current;
      if (e.button === 0 && (e.shiftKey || mode === 'area_select')) {
        const sp = pickPlot(e.clientX, e.clientY);
        if (sp) {
          specialDragKindRef.current = 'area';
          dragStartPlotRef.current = sp;
          liveAreaIdsRef.current = computeAreaIds(sp, sp);
          return;
        }
      }
      if (e.button === 0 && (mode === 'road_local' || mode === 'road_highway')) {
        const sp = pickPlot(e.clientX, e.clientY);
        if (sp) {
          specialDragKindRef.current = 'road';
          dragStartPlotRef.current = sp;
          const pathIds = buildManhattanRoadPath(stateRef.current.plots, sp, sp, true);
          liveRoadIdsRef.current = pathIds;
          const st = stateRef.current;
          const lp = st.players.find((pl) => pl.id === st.currentPlayerId);
          const cls: 'local' | 'highway' = mode === 'road_highway' ? 'highway' : 'local';
          setRoadPreviewInfo({
            count: pathIds.length,
            cost: estimateRoadDragCost(st, lp, pathIds, cls),
          });
          return;
        }
      }
      handlers.onMouseDown(e);
    };

    const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (Date.now() - lastTouchTsRef.current < 650) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      const plot = pickPlot(e.clientX, e.clientY);
      hoveredPlotIdRef.current = plot ? plot.id : null;
      updateTooltipDom(plot, lx, ly);

      if (specialDragKindRef.current === 'area' && dragStartPlotRef.current && plot) {
        liveAreaIdsRef.current = computeAreaIds(dragStartPlotRef.current, plot);
        return;
      }
      if (specialDragKindRef.current === 'road' && dragStartPlotRef.current && plot) {
        const pathIds = buildManhattanRoadPath(
          stateRef.current.plots,
          dragStartPlotRef.current,
          plot,
          true
        );
        liveRoadIdsRef.current = pathIds;
        const st = stateRef.current;
        const lp = st.players.find((pl) => pl.id === st.currentPlayerId);
        const cls: 'local' | 'highway' =
          mapToolModeRef.current === 'road_highway' ? 'highway' : 'local';
        setRoadPreviewInfo({
          count: pathIds.length,
          cost: estimateRoadDragCost(st, lp, pathIds, cls),
        });
        return;
      }

      handlers.onMouseMove(e);
    };

    const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (Date.now() - lastTouchTsRef.current < 650) return;
      if (specialDragKindRef.current === 'area') {
        const ids = [...liveAreaIdsRef.current];
        specialDragKindRef.current = 'none';
        dragStartPlotRef.current = null;
        liveAreaIdsRef.current = [];
        onAreaSelectionChange?.(ids);
        return;
      }
      if (specialDragKindRef.current === 'road') {
        const ids = [...liveRoadIdsRef.current];
        const cls: 'local' | 'highway' =
          mapToolModeRef.current === 'road_highway' ? 'highway' : 'local';
        specialDragKindRef.current = 'none';
        dragStartPlotRef.current = null;
        liveRoadIdsRef.current = [];
        setRoadPreviewInfo(null);
        if (ids.length > 0) {
          onBatchBuildRoad?.(ids, cls);
        }
        return;
      }
      const wasClick = handlers.onMouseUp();
      if (wasClick) {
        const plot = pickPlot(e.clientX, e.clientY);
        if (plot && targetMode && onTargetPlot) {
          onTargetPlot(plot.id);
          return;
        }
        onSelectPlot(plot ? plot.id : null);
      }
    };

    const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
      lastTouchTsRef.current = Date.now();
      if (tooltipRef.current) tooltipRef.current.style.opacity = '0';

      if (e.touches.length >= 2) {
        // 2-finger pinch always takes priority over area/road drag
        if (specialDragKindRef.current !== 'none') {
          specialDragKindRef.current = 'none';
          dragStartPlotRef.current = null;
          liveAreaIdsRef.current = [];
          liveRoadIdsRef.current = [];
          setRoadPreviewInfo(null);
        }
        handlers.onTouchStart(e);
        return;
      }

      if (e.touches.length === 1) {
        const t = e.touches[0];
        const mode = mapToolModeRef.current;
        if (mode === 'area_select') {
          const sp = pickPlot(t.clientX, t.clientY);
          if (sp) {
            specialDragKindRef.current = 'area';
            dragStartPlotRef.current = sp;
            liveAreaIdsRef.current = computeAreaIds(sp, sp);
            return;
          }
        }
        if (mode === 'road_local' || mode === 'road_highway') {
          const sp = pickPlot(t.clientX, t.clientY);
          if (sp) {
            specialDragKindRef.current = 'road';
            dragStartPlotRef.current = sp;
            const pathIds = buildManhattanRoadPath(stateRef.current.plots, sp, sp, true);
            liveRoadIdsRef.current = pathIds;
            const st = stateRef.current;
            const lp = st.players.find((pl) => pl.id === st.currentPlayerId);
            const cls: 'local' | 'highway' = mode === 'road_highway' ? 'highway' : 'local';
            setRoadPreviewInfo({
              count: pathIds.length,
              cost: estimateRoadDragCost(st, lp, pathIds, cls),
            });
            return;
          }
        }
      }

      handlers.onTouchStart(e);
    };

    const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
      lastTouchTsRef.current = Date.now();
      if (e.touches.length === 1 && specialDragKindRef.current !== 'none' && dragStartPlotRef.current) {
        const t = e.touches[0];
        const plot = pickPlot(t.clientX, t.clientY);
        if (plot) {
          if (specialDragKindRef.current === 'area') {
            liveAreaIdsRef.current = computeAreaIds(dragStartPlotRef.current, plot);
            return;
          }
          if (specialDragKindRef.current === 'road') {
            const pathIds = buildManhattanRoadPath(
              stateRef.current.plots,
              dragStartPlotRef.current,
              plot,
              true
            );
            liveRoadIdsRef.current = pathIds;
            const st = stateRef.current;
            const lp = st.players.find((pl) => pl.id === st.currentPlayerId);
            const cls: 'local' | 'highway' =
              mapToolModeRef.current === 'road_highway' ? 'highway' : 'local';
            setRoadPreviewInfo({
              count: pathIds.length,
              cost: estimateRoadDragCost(st, lp, pathIds, cls),
            });
            return;
          }
        }
        return;
      }

      handlers.onTouchMove(e);
    };

    const handleTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
      lastTouchTsRef.current = Date.now();
      if (specialDragKindRef.current === 'area') {
        if (e.touches.length === 0) {
          const ids = [...liveAreaIdsRef.current];
          specialDragKindRef.current = 'none';
          dragStartPlotRef.current = null;
          liveAreaIdsRef.current = [];
          onAreaSelectionChange?.(ids);
        }
        return;
      }
      if (specialDragKindRef.current === 'road') {
        if (e.touches.length === 0) {
          const ids = [...liveRoadIdsRef.current];
          const cls: 'local' | 'highway' =
            mapToolModeRef.current === 'road_highway' ? 'highway' : 'local';
          specialDragKindRef.current = 'none';
          dragStartPlotRef.current = null;
          liveRoadIdsRef.current = [];
          setRoadPreviewInfo(null);
          if (ids.length > 0) {
            onBatchBuildRoad?.(ids, cls);
          }
        }
        return;
      }

      const wasTap = handlers.onTouchEnd(e);
      if (wasTap && e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        const plot = pickPlot(t.clientX, t.clientY);
        if (plot && targetMode && onTargetPlot) {
          onTargetPlot(plot.id);
          return;
        }
        onSelectPlot(plot ? plot.id : null);
      }
    };

    const handleTouchCancel = () => {
      lastTouchTsRef.current = Date.now();
      specialDragKindRef.current = 'none';
      dragStartPlotRef.current = null;
      liveAreaIdsRef.current = [];
      liveRoadIdsRef.current = [];
      setRoadPreviewInfo(null);
      handlers.onTouchCancel();
    };

    const { t, lang } = useI18n();
    const localPlayer =
      gameState.players.find((p) => p.id === gameState.currentPlayerId) ?? gameState.players[0];
    const selectedPlotsObjs =
      areaSelectedPlotIds.length > 0
        ? gameState.plots.filter((p) => areaSelectedPlotIds.includes(p.id))
        : [];
    const buyableAreaPlots = selectedPlotsObjs.filter(
      (p) => p.purchasable && p.ownerId === null && (p.irradiatedTicks ?? 0) <= 0
    );
    const buyAreaEstimate = useMemo(
      () => estimateBatchPlotsPurchaseCost(gameState, localPlayer, buyableAreaPlots),
      [gameState, localPlayer, buyableAreaPlots]
    );
    const buyAreaTotalCost = buyAreaEstimate.totalCost;
    const surveyableAreaPlots = selectedPlotsObjs.filter(
      (p) =>
        p.terrain !== 'water' &&
        (!p.ownerId || p.ownerId === localPlayer.id) &&
        !p.hasRoad &&
        !hasPlayerSurveyedPlot(p, localPlayer.id)
    );
    const singleSurveyCost = Math.round(
      GAME_CONFIG.surveyCost * (localPlayer.globalTech['ind_geology']?.status === 'done' ? 0.7 : 1)
    );
    const surveyAreaTotalCost = surveyableAreaPlots.length * singleSurveyCost;

    const cloneSrcPlot = cloneBlueprintSource
      ? gameState.plots.find((p) => p.building?.id === cloneBlueprintSource.buildingId)
      : undefined;
    const cloneBlueprintCost =
      cloneBlueprintSource && cloneSrcPlot?.building
        ? computeCloneBlueprint(
            gameState,
            localPlayer,
            cloneSrcPlot.building,
            cloneBlueprintSource.includeUpgrades
          )
        : null;

    return (
      <div
        ref={containerRef}
        id="game-canvas"
        className="relative w-full h-full overflow-hidden select-none touch-none"
        style={{
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
        }}
      >
        <canvas
          ref={canvasRef}
          className={`block w-full h-full touch-none select-none ${
            targetMode || cloneBuildingType || cloneBlueprintSource || mapToolMode !== 'normal'
              ? 'cursor-crosshair'
              : 'cursor-grab active:cursor-grabbing'
          }`}
          style={{
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            WebkitTouchCallout: 'none',
          }}
          onMouseDown={handleMouseDown}
          onMouseMove={handlePointerMove}
          onMouseUp={handleMouseUp}
          onContextMenu={(e) => {
            if (targetMode || cloneBlueprintSource || cloneBuildingType || mapToolMode !== 'normal') {
              e.preventDefault();
              onCancelSpecialMode?.();
            }
          }}
          onMouseLeave={() => {
            specialDragKindRef.current = 'none';
            dragStartPlotRef.current = null;
            liveAreaIdsRef.current = [];
            liveRoadIdsRef.current = [];
            setRoadPreviewInfo(null);
            handlers.onMouseUp();
            hoveredPlotIdRef.current = null;
            if (tooltipRef.current) tooltipRef.current.style.opacity = '0';
          }}
          onWheel={handlers.onWheel}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchCancel}
        />

        {/* Wspólny pionowy stos banerów mapy (Alert rakietowy + Tryb klonowania/dróg/celowania + Powiadomienie akcji) */}
        {(missileAlert || targetMode || cloneBlueprintSource || cloneBuildingType || roadPreviewInfo || actionToast) && (
          <div
            id="map-overlay-banner-stack"
            className={`absolute top-[96px] md:top-[88px] left-3 z-30 pointer-events-none flex flex-col items-center gap-2 ${
              rightPanelOpen ? 'right-3 md:right-[326px] lg:right-[366px] xl:right-[384px]' : 'right-3'
            }`}
          >
            {missileAlert && (
              <button
                id="map-missile-alert"
                type="button"
                onClick={onFocusMissileAlert}
                className={`pointer-events-auto px-4 py-2 rounded-xl border shadow-2xl backdrop-blur-md text-xs font-semibold flex items-center gap-2 cursor-pointer transition-transform hover:scale-[1.02] max-w-full ${
                  missileAlert.intercepted
                    ? 'bg-cyan-950/92 border-cyan-400/70 text-cyan-100'
                    : 'bg-rose-950/92 border-rose-500/80 text-rose-100 animate-pulse'
                }`}
              >
                <span className="shrink-0">
                  {missileAlert.intercepted
                    ? '🛡️'
                    : missileAlert.kind === 'strategic_ballistic'
                      ? '☢️'
                      : '⚡'}
                </span>
                <span className="truncate">
                  {missileAlert.intercepted
                    ? t('app.missileAlertIntercepted', {
                        company: missileAlert.launcherCompany,
                        x: missileAlert.targetX,
                        y: missileAlert.targetY,
                      })
                    : missileAlert.kind === 'strategic_ballistic'
                      ? t('app.missileAlertStrategic', {
                          company: missileAlert.launcherCompany,
                          x: missileAlert.targetX,
                          y: missileAlert.targetY,
                        })
                      : t('app.missileAlertTactical', {
                          company: missileAlert.launcherCompany,
                          x: missileAlert.targetX,
                          y: missileAlert.targetY,
                        })}
                </span>
              </button>
            )}

            {(targetMode || cloneBlueprintSource || cloneBuildingType || roadPreviewInfo) && (
              <div
                id="map-mode-banner"
                className="pointer-events-auto flex flex-wrap items-center justify-center gap-2.5 px-3.5 py-2 rounded-xl bg-[#0e1522]/95 border border-rose-500/60 shadow-2xl backdrop-blur-md max-w-full"
              >
                <span className="text-xs font-semibold text-rose-100">
                  {targetMode === 'nuke'
                    ? t('canvas.bannerNuke')
                    : targetMode === 'missile'
                      ? t('canvas.bannerMissile')
                      : targetMode === 'silo_tactical'
                        ? t('canvas.bannerSiloTactical')
                        : targetMode === 'silo_strategic'
                          ? t('canvas.bannerSiloStrategic')
                          : roadPreviewInfo
                        ? t('canvas.roadDrawInfo', {
                            prefix: t('canvas.bannerRoad'),
                            count: roadPreviewInfo.count,
                            cost: formatMoney(roadPreviewInfo.cost),
                          })
                        : cloneBlueprintSource && cloneBlueprintCost
                          ? t('canvas.cloneBlueprintBanner', {
                              name:
                                (lang === 'en'
                                  ? BUILDINGS_EN[cloneBlueprintSource.buildingType]?.name
                                  : undefined) ??
                                BUILDING_DEFINITIONS[cloneBlueprintSource.buildingType]?.name ??
                                cloneBlueprintSource.buildingType,
                              total: formatMoney(cloneBlueprintCost.totalCost),
                              base: formatCompactMoney(cloneBlueprintCost.baseCost),
                              extra: formatCompactMoney(
                                cloneBlueprintCost.upgradesCost + cloneBlueprintCost.fleetCost
                              ),
                            })
                          : t('canvas.cloneBasicBanner', {
                              name:
                                (lang === 'en' && cloneBuildingType
                                  ? BUILDINGS_EN[cloneBuildingType]?.name
                                  : undefined) ??
                                BUILDING_DEFINITIONS[cloneBuildingType!]?.name ??
                                cloneBuildingType!,
                            })}
                </span>
                {cloneBlueprintSource && onToggleCloneUpgrades && (
                  <div className="text-[11px] bg-[#162033] px-2 py-1 rounded border border-[#2d3b52]">
                    <DarkToggle
                      checked={cloneBlueprintSource.includeUpgrades}
                      onChange={onToggleCloneUpgrades}
                      label={t('canvas.cloneUpgradesToggle')}
                    />
                  </div>
                )}
                {onCancelSpecialMode && (
                  <button
                    type="button"
                    onClick={onCancelSpecialMode}
                    className="px-2 py-0.5 rounded bg-[#0f1623] border border-[#243044] text-[11px] text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                  >
                    {t('canvas.cancelMode')}
                  </button>
                )}
              </div>
            )}

            {actionToast && (
              <div
                id="map-action-toast"
                className={`pointer-events-auto px-4 py-2 rounded-xl border shadow-2xl text-xs font-medium backdrop-blur-md max-w-full text-center animate-fadeIn ${
                  actionToast.ok
                    ? 'bg-emerald-950/95 border-emerald-400/60 text-emerald-100'
                    : 'bg-rose-950/95 border-rose-400/60 text-rose-100'
                }`}
              >
                {actionToast.text}
              </div>
            )}
          </div>
        )}

        {/* Pasek hurtowego zaznaczania obszaru (Kup wszystkie / Geologia) */}
        {areaSelectedPlotIds.length > 0 && (
          <div
            className={`absolute bottom-[76px] left-3 z-20 flex justify-center pointer-events-none ${
              rightPanelOpen ? 'right-3 md:right-[326px] lg:right-[366px] xl:right-[384px]' : 'right-3'
            }`}
          >
            <div
              id="map-area-selection-bar"
              className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-[#0e1522]/95 border border-sky-500/60 shadow-2xl backdrop-blur-md text-xs max-w-full"
            >
            <span className="font-semibold text-sky-300">
              {t('canvas.areaSelected', { count: areaSelectedPlotIds.length })}
            </span>
            {onBatchBuyPlots && buyableAreaPlots.length > 0 && (
              <button
                type="button"
                disabled={localPlayer.cash < buyAreaTotalCost}
                onClick={() => onBatchBuyPlots(buyableAreaPlots.map((p) => p.id))}
                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold"
              >
                {t('canvas.batchBuy', {
                  count: buyableAreaPlots.length,
                  cost: formatCompactMoney(buyAreaTotalCost),
                })}
              </button>
            )}
            {onBatchSurveyPlots && surveyableAreaPlots.length > 0 && (
              <button
                type="button"
                disabled={localPlayer.cash < surveyAreaTotalCost}
                onClick={() => onBatchSurveyPlots(surveyableAreaPlots.map((p) => p.id))}
                className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-semibold"
              >
                {t('canvas.batchSurvey', {
                  count: surveyableAreaPlots.length,
                  cost: formatCompactMoney(surveyAreaTotalCost),
                })}
              </button>
            )}
            <button
              type="button"
              onClick={() => onAreaSelectionChange?.([])}
              className="px-2 py-1 rounded bg-[#182235] border border-[#2d3b52] text-slate-300"
            >
              {t('canvas.clear')}
            </button>
            </div>
          </div>
        )}

        {/* Pasek dynamicznych nakładek analitycznych mapy (Heatmaps) i narzędzi QoL */}
        <div
          className={`absolute top-2.5 left-2.5 z-10 flex flex-col gap-1.5 ${
            rightPanelOpen
              ? 'max-w-[calc(100%-20px)] md:max-w-[calc(100%-336px)] lg:max-w-[calc(100%-376px)] xl:max-w-[calc(100%-388px)]'
              : 'max-w-[calc(100%-20px)]'
          }`}
        >
          {onChangeHeatmapMode && (
            <div className="flex flex-nowrap items-center gap-1 p-1 rounded-xl bg-[#0b0f17]/90 border border-[#243044] backdrop-blur-md shadow-xl overflow-x-auto no-scrollbar max-w-full">
              {HEATMAP_MODE_OPTIONS.map((hm) => {
                const hmLabel = localizeHeatmapMode(hm.key, hm.label, lang);
                return (
                  <button
                    key={hm.key}
                    type="button"
                    onClick={() => onChangeHeatmapMode(hm.key)}
                    className={`px-1.5 lg:px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors ${
                      heatmapMode === hm.key
                        ? 'bg-amber-500/20 border border-amber-400/60 text-amber-200'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-[#151e2e]'
                    }`}
                    title={t('canvas.heatmapTitle', { label: hmLabel })}
                  >
                    <span>{hm.icon}</span>
                    <span className="hidden sm:inline">{hmLabel}</span>
                  </button>
                );
              })}
            </div>
          )}

          {onChangeMapToolMode && (
            <div className="flex flex-nowrap items-center gap-1 p-1 rounded-xl bg-[#0b0f17]/90 border border-[#243044] backdrop-blur-md shadow-xl w-fit max-w-full overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'normal', icon: '🖱️', label: t('canvas.toolNormal'), hint: t('canvas.toolNormalHint') },
                  { id: 'area_select', icon: '📐', label: t('canvas.toolArea'), hint: t('canvas.toolAreaHint') },
                  { id: 'road_local', icon: '🛣️', label: t('canvas.toolRoadLocal'), hint: t('canvas.toolRoadLocalHint') },
                  { id: 'road_highway', icon: '🟨', label: t('canvas.toolRoadHighway'), hint: t('canvas.toolRoadHighwayHint') },
                ] as { id: MapToolMode; icon: string; label: string; hint: string }[]
              ).map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  title={tool.hint}
                  aria-label={tool.hint}
                  onClick={() => onChangeMapToolMode(mapToolMode === tool.id && tool.id !== 'normal' ? 'normal' : tool.id)}
                  className={`px-1.5 lg:px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors ${
                    mapToolMode === tool.id
                      ? 'bg-sky-500/25 border border-sky-400/65 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-[#151e2e]'
                  }`}
                >
                  <span>{tool.icon}</span>
                  <span className="hidden md:inline">{tool.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Stałe kontrolki zoomu / wyśrodkowania w prawym dolnym rogu (zero przesuwania po kliknięciu działki) */}
        <div
          id="map-zoom-controls"
          className="absolute bottom-[62px] right-2.5 md:bottom-4 md:right-4 z-30 flex items-center gap-1 p-1 rounded-xl bg-[#0b0f17]/92 border border-[#243044] shadow-2xl backdrop-blur-md"
        >
          <button
            type="button"
            onClick={() => zoomBy(1.22)}
            className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-[#131b2b] hover:bg-[#1b263c] border border-[#212d42] text-slate-200 hover:border-sky-400 hover:text-sky-300 font-mono text-base font-semibold flex items-center justify-center transition-colors cursor-pointer"
            title={t('canvas.zoomIn')}
            aria-label={t('canvas.zoomIn')}
          >
            +
          </button>
          <button
            type="button"
            onClick={() => zoomBy(0.82)}
            className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-[#131b2b] hover:bg-[#1b263c] border border-[#212d42] text-slate-200 hover:border-sky-400 hover:text-sky-300 font-mono text-base font-semibold flex items-center justify-center transition-colors cursor-pointer"
            title={t('canvas.zoomOut')}
            aria-label={t('canvas.zoomOut')}
          >
            −
          </button>
          <button
            type="button"
            onClick={() => {
              const rect = containerRef.current?.getBoundingClientRect();
              if (rect) {
                centerOn(rect.width * 0.48, rect.height * 0.45 - gameState.settings.mapSize * 14, 1.0);
              }
            }}
            className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-[#131b2b] hover:bg-[#1b263c] border border-[#212d42] text-slate-200 hover:border-amber-400 hover:text-amber-300 text-xs flex items-center justify-center transition-colors cursor-pointer"
            title={t('canvas.centerView')}
            aria-label={t('canvas.centerView')}
          >
            ⌖
          </button>
        </div>

        {/* Tooltip aktualizowany bezpośrednio przez DOM ref — ZERO re-renderów Reacta */}
        <div
          ref={tooltipRef}
          style={{ opacity: 0 }}
          className="hidden md:block pointer-events-none absolute top-0 left-0 z-20 px-2.5 py-1.5 rounded-md bg-[#0b0f17]/95 border border-[#2a3950] shadow-xl text-xs transition-opacity duration-75"
        >
          <div ref={tooltipTitleRef} className="font-medium text-slate-100" />
          <div ref={tooltipSubRef} />
        </div>
      </div>
    );
  }
);
