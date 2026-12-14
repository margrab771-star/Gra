import { isPlotBuildingVisibleToViewer } from '../engine/PlotSystem';
import { previewBuildingSynergyAtPlot } from '../engine/SynergySystem';
import type { BuildingType, Camera, GameState, MapHeatmapMode, Plot, Vehicle } from '../engine/types';
import { getCurrentLanguage } from '../i18n';
import { BuildingRenderer } from './BuildingRenderer';
import { TerrainRenderer } from './TerrainRenderer';
import { VehicleRenderer } from './VehicleRenderer';
import { TILE_HEIGHT, TILE_WIDTH, screenToWorld, sortByDepth, worldToScreen } from './utils';

const OFFSCREEN_SUPERSAMPLE = 2;

export class IsometricRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private terrainRenderer = new TerrainRenderer();
  private buildingRenderer = new BuildingRenderer();
  private vehicleRenderer = new VehicleRenderer();
  private width = 800;
  private height = 600;
  private dpr = 1;
  private frameCount = 0;
  private performanceMode = false;

  // Offscreen static terrain buffer
  private offscreenCanvas: HTMLCanvasElement;
  private offscreenCtx: CanvasRenderingContext2D;
  private cachedTerrainSignature = '';
  private cachedQuickKey = '';
  private cachedMapSize = 0;
  private cachedSupersample = OFFSCREEN_SUPERSAMPLE;
  private offscreenOriginX = 0;
  private offscreenOriginY = 0;
  private offscreenLogicalW = 1;
  private offscreenLogicalH = 1;

  // O(1) plot lookup index & cached palette
  private plotById = new Map<string, Plot>();
  private plotGrid: (Plot | null)[] = [];
  private plotGridSize = 0;
  private sortedBuildings: Plot[] = [];
  private cachedPlotRef: Plot[] | null = null;
  private playerColorMap = new Map<string, string>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not initialize 2D Canvas context');
    this.ctx = ctx;

    this.offscreenCanvas = document.createElement('canvas');
    const octx = this.offscreenCanvas.getContext('2d');
    if (!octx) throw new Error('Could not initialize offscreen Canvas context');
    this.offscreenCtx = octx;
  }

  setPerformanceMode(enabled: boolean): void {
    if (this.performanceMode === enabled) return;
    this.performanceMode = enabled;
    this.resize(this.width, this.height);
  }

  resize(width: number, height: number): void {
    this.dpr = this.performanceMode ? 1 : Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  private syncPlotCache(state: GameState, heatmapMode: MapHeatmapMode): void {
    const mapSize = state.settings.mapSize;
    const curPid = state.currentPlayerId;

    // Buduj indeks O(1) gdy tablica działek się zmieniła
    if (this.cachedPlotRef !== state.plots) {
      this.cachedPlotRef = state.plots;
      this.plotGridSize = mapSize;
      this.plotById.clear();
      this.plotGrid = new Array(mapSize * mapSize).fill(null);
      for (const p of state.plots) {
        this.plotById.set(p.id, p);
        if (p.gridX >= 0 && p.gridX < mapSize && p.gridY >= 0 && p.gridY < mapSize) {
          this.plotGrid[p.gridY * mapSize + p.gridX] = p;
        }
      }
      this.sortedBuildings = sortByDepth(state.plots.filter((p) => p.building !== null));
    }

    const prestigeSig = state.players.map((pl) => pl.playerCard?.prestigeLevel ?? 0).join(',');
    const responseBucket = heatmapMode === 'response_time' ? Math.floor(state.time.tick / 6) : 0;
    const quickKey = `${mapSize}_${state.plots.length}_${curPid}_${heatmapMode}_${responseBucket}_${state.networkRevision ?? 0}_${state.coalitions?.length ?? 0}_${prestigeSig}`;
    if (quickKey === this.cachedQuickKey && this.cachedMapSize === mapSize) {
      return;
    }
    this.cachedQuickKey = quickKey;

    // Sygnatura statycznej warstwy terenu + prywatnej geologii + dróg/autostrad + Mgły Wojny + heatmapy + granic Prestiżu
    let sig = `${mapSize}_${state.plots.length}_${curPid}_${heatmapMode}_${state.coalitions?.length ?? 0}_${state.settings.mutators?.fogOfWar ? 1 : 0}_${prestigeSig}_`;
    const viewer = state.players.find((pl) => pl.id === curPid);
    for (let i = 0; i < state.plots.length; i++) {
      const p = state.plots[i];
      const surv = p.surveyedBy?.[curPid] ? 1 : 0;
      const rad = (p.irradiatedTicks ?? 0) > 0 ? 1 : 0;
      const fogVis = isPlotBuildingVisibleToViewer(p, curPid, viewer, state) ? 1 : 0;
      if (p.ownerId || p.hasRoad || p.building || surv || rad || heatmapMode !== 'standard') {
        sig += `${i}:${p.ownerId ?? ''}:${p.roadType}:${p.tollRate}:${p.roadBlocked ? 1 : 0}:${p.building?.type ?? ''}:${surv}:${rad}:${fogVis}:${heatmapMode === 'response_time' ? p.responseEta ?? 99 : ''}:${heatmapMode === 'security' ? p.crimeScore : ''};`;
      }
    }

    if (sig !== this.cachedTerrainSignature || this.cachedMapSize !== mapSize) {
      this.cachedTerrainSignature = sig;
      this.cachedMapSize = mapSize;
      this.cachedSupersample = mapSize >= 32 ? 1.5 : OFFSCREEN_SUPERSAMPLE;

      const xMin = -(mapSize - 1) * (TILE_WIDTH / 2) - TILE_WIDTH;
      const xMax = (mapSize - 1) * (TILE_WIDTH / 2) + TILE_WIDTH;
      const yMin = -TILE_HEIGHT;
      const yMax = (mapSize - 1) * TILE_HEIGHT + TILE_HEIGHT * 1.5;

      this.offscreenOriginX = -xMin;
      this.offscreenOriginY = -yMin;
      this.offscreenLogicalW = Math.ceil(xMax - xMin);
      this.offscreenLogicalH = Math.ceil(yMax - yMin);

      this.offscreenCanvas.width = Math.ceil(this.offscreenLogicalW * this.cachedSupersample);
      this.offscreenCanvas.height = Math.ceil(this.offscreenLogicalH * this.cachedSupersample);
      this.offscreenCtx.clearRect(
        0,
        0,
        this.offscreenCanvas.width,
        this.offscreenCanvas.height
      );

      this.terrainRenderer.renderStaticMapToBuffer(
        this.offscreenCtx,
        state.plots,
        state.players,
        mapSize,
        this.offscreenOriginX,
        this.offscreenOriginY,
        this.cachedSupersample,
        curPid,
        heatmapMode,
        state
      );
    }
  }

  render(
    state: GameState,
    camera: Camera,
    hoveredPlotId: string | null,
    selectedPlotId: string | null,
    vehicles: Vehicle[],
    showTransportRoutes = true,
    heatmapMode: MapHeatmapMode = 'standard',
    targetMode: 'missile' | 'nuke' | 'silo_tactical' | 'silo_strategic' | null = null,
    overlayOpts?: {
      areaHighlightIds?: string[];
      roadPreviewIds?: string[];
      roadPreviewClass?: 'local' | 'highway' | 'bridge';
      previewBuildingType?: BuildingType | null;
    }
  ): void {
    this.frameCount++;
    this.syncPlotCache(state, heatmapMode);

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Głębokie tło terminala
    ctx.fillStyle = '#0a101b';
    ctx.fillRect(0, 0, this.width, this.height);

    // 1. Jedno wywołanie drawImage z bufora offscreen dla całego statycznego terenu + dróg!
    const destX = camera.x - this.offscreenOriginX * camera.zoom;
    const destY = camera.y - this.offscreenOriginY * camera.zoom;
    const destW = this.offscreenLogicalW * camera.zoom;
    const destH = this.offscreenLogicalH * camera.zoom;
    ctx.drawImage(this.offscreenCanvas, destX, destY, destW, destH);

    // 2. Podświetlenie najechanego, wybranego pola oraz strefy rażenia (rakieta/atom)
    const hoveredPlot = hoveredPlotId ? this.plotById.get(hoveredPlotId) ?? null : null;
    const selectedPlot = selectedPlotId ? this.plotById.get(selectedPlotId) ?? null : null;
    this.terrainRenderer.renderHoverAndSelection(
      ctx,
      camera,
      hoveredPlot,
      selectedPlot,
      this.frameCount
    );
    if (targetMode) {
      this.terrainRenderer.renderTargetFootprint(
        ctx,
        camera,
        hoveredPlot,
        targetMode,
        this.plotGrid,
        this.plotGridSize,
        this.frameCount
      );
    }

    const tw = TILE_WIDTH * camera.zoom;
    const th = TILE_HEIGHT * camera.zoom;

    // 2a. Podświetlenie hurtowego zaznaczenia działek, dróg Drag-to-Build i aktywnej licytacji na żywo
    if (state.liveAuction && state.liveAuction.status === 'active') {
      this.renderAuctionPlotTile(ctx, camera, tw, th, state.liveAuction.plotId);
    }
    if (overlayOpts?.areaHighlightIds && overlayOpts.areaHighlightIds.length > 0) {
      this.renderAreaHighlights(ctx, state, camera, tw, th, overlayOpts.areaHighlightIds);
    }
    if (overlayOpts?.roadPreviewIds && overlayOpts.roadPreviewIds.length > 0) {
      this.renderRoadDragPreview(
        ctx,
        camera,
        tw,
        th,
        overlayOpts.roadPreviewIds,
        overlayOpts.roadPreviewClass ?? 'local'
      );
    }

    // 2b. Opcjonalna warstwa linii logistycznych (morskie, lotnicze, drogowe)
    if ((showTransportRoutes || heatmapMode === 'logistics') && state.transportLines?.length > 0 && camera.zoom >= 0.4) {
      this.renderTransportLines(ctx, state, camera, tw, th);
    }

    // 3. Budynki z pełnym Viewport Cullingiem, Mgłą Wojny i zerową alokacją obiektów na klatkę
    this.buildingRenderer.tick();
    this.playerColorMap.clear();
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      this.playerColorMap.set(p.id, p.color);
    }
    const viewerPlayer = state.players.find((pl) => pl.id === state.currentPlayerId);

    for (let i = 0; i < this.sortedBuildings.length; i++) {
      const plot = this.sortedBuildings[i];
      if (!plot.building) continue;
      const { screenX, screenY } = worldToScreen(plot.gridX, plot.gridY, tw, th, camera.x, camera.y);
      if (
        screenX + tw * 1.8 < 0 ||
        screenX - tw * 1.8 > this.width ||
        screenY + th * 3.8 < 0 ||
        screenY - th * 3.8 > this.height
      ) {
        continue;
      }
      const ownerColor = this.playerColorMap.get(plot.building.ownerId) ?? '#f59e0b';
      const visible = isPlotBuildingVisibleToViewer(plot, state.currentPlayerId, viewerPlayer, state);
      if (!visible) {
        this.buildingRenderer.renderMaskedFogBuilding(
          ctx,
          screenX,
          screenY,
          tw,
          th,
          ownerColor,
          plot.id === selectedPlotId
        );
      } else {
        this.buildingRenderer.renderBuilding(
          ctx,
          plot.building,
          screenX,
          screenY,
          tw,
          th,
          ownerColor,
          plot.id === selectedPlotId,
          this.performanceMode
        );
      }
    }

    // 3b. Podgląd synergii przed budową / klonowaniem nad sąsiednimi polami + pływający młotek licytacji
    if (state.liveAuction && state.liveAuction.status === 'active') {
      this.renderAuctionHammerBadge(ctx, camera, tw, th, state.liveAuction.plotId);
    }
    if (overlayOpts?.previewBuildingType && hoveredPlot && hoveredPlot.terrain !== 'water') {
      this.renderSynergyPreviewBadges(ctx, state, camera, tw, th, hoveredPlot, overlayOpts.previewBuildingType);
    }

    // 4. Animowane pojazdy jadące po sieci dróg, morzu i w powietrzu (wyłączane w Trybie Wydajności)
    if (!this.performanceMode) {
      this.vehicleRenderer.renderVehicles(ctx, vehicles, camera, this.plotById, this.width, this.height);
    }

    // 5. Efekty fal uderzeniowych, wybuchów rakiet/nuke, tarcz antyrakietowych i lotów balistycznych
    this.renderAntiMissileShieldPerimeters(ctx, camera, tw, th, selectedPlot, hoveredPlot, overlayOpts?.previewBuildingType ?? null);
    if (state.blastEffects && state.blastEffects.length > 0) {
      this.renderBlastEffects(ctx, state, camera, tw, th);
    }
    if (state.missileFlights && state.missileFlights.length > 0) {
      this.renderMissileFlights(ctx, state, camera, tw, th);
    }

    ctx.restore();
  }

  private renderAntiMissileShieldPerimeters(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    tw: number,
    th: number,
    selectedPlot: Plot | null,
    hoveredPlot: Plot | null,
    previewBuildingType: BuildingType | null
  ): void {
    const candidates: Plot[] = [];
    if (selectedPlot?.building?.type === 'antiMissileShield' && !selectedPlot.building.destroyedRuins) {
      candidates.push(selectedPlot);
    }
    if (previewBuildingType === 'antiMissileShield' && hoveredPlot && hoveredPlot.terrain !== 'water') {
      candidates.push(hoveredPlot);
    }
    if (candidates.length === 0) return;

    const radiusTiles = 5.2;
    const rx = radiusTiles * tw * 0.85;
    const ry = radiusTiles * th * 0.85;
    for (const centerPlot of candidates) {
      const { screenX, screenY } = worldToScreen(centerPlot.gridX, centerPlot.gridY, tw, th, camera.x, camera.y);
      ctx.save();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.68)';
      ctx.lineWidth = Math.max(1.2, 1.8 * camera.zoom);
      ctx.setLineDash([7 * camera.zoom, 5 * camera.zoom]);
      ctx.beginPath();
      ctx.ellipse(screenX, screenY, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private renderMissileFlights(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    camera: Camera,
    tw: number,
    th: number
  ): void {
    const flights = state.missileFlights ?? [];
    const now = Date.now();
    for (const mf of flights) {
      const pStart = worldToScreen(mf.fromX, mf.fromY, tw, th, camera.x, camera.y);
      const pEnd = worldToScreen(mf.toX, mf.toY, tw, th, camera.x, camera.y);
      const midX = (pStart.screenX + pEnd.screenX) / 2;
      const arcHeight = Math.max(55 * camera.zoom, Math.hypot(pEnd.screenX - pStart.screenX, pEnd.screenY - pStart.screenY) * 0.42);
      const midY = (pStart.screenY + pEnd.screenY) / 2 - arcHeight;

      const rawProg = Math.min(1, Math.max(0.05, (now - mf.startedAtMs) / 2200));
      const t = mf.intercepted ? Math.min(0.68, rawProg) : rawProg;

      ctx.save();
      // Łuk trajektorii lotu
      ctx.strokeStyle = mf.kind === 'strategic_ballistic' ? 'rgba(249, 115, 22, 0.72)' : 'rgba(56, 189, 248, 0.72)';
      ctx.lineWidth = 2.0 * camera.zoom;
      ctx.setLineDash([6 * camera.zoom, 4 * camera.zoom]);
      ctx.beginPath();
      ctx.moveTo(pStart.screenX, pStart.screenY);
      ctx.quadraticCurveTo(midX, midY, pEnd.screenX, pEnd.screenY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Pozycja lecącego pocisku na krzywej Beziera
      const inv = 1 - t;
      const curX = inv * inv * pStart.screenX + 2 * inv * t * midX + t * t * pEnd.screenX;
      const curY = inv * inv * pStart.screenY + 2 * inv * t * midY + t * t * pEnd.screenY;

      // Promień przechwytujący z Tarczy Antyrakietowej
      if (mf.intercepted && mf.shieldX !== undefined && mf.shieldY !== undefined) {
        const pShield = worldToScreen(mf.shieldX, mf.shieldY, tw, th, camera.x, camera.y);
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.9)';
        ctx.lineWidth = 2.4 * camera.zoom;
        ctx.beginPath();
        ctx.moveTo(pShield.screenX, pShield.screenY - 10 * camera.zoom);
        ctx.lineTo(curX, curY);
        ctx.stroke();

        ctx.fillStyle = '#6ee7b7';
        ctx.beginPath();
        ctx.arc(curX, curY, 6 * camera.zoom, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Płomień ogona i głowica rakiety
        ctx.fillStyle = mf.kind === 'strategic_ballistic' ? '#f97316' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(curX, curY, 4.5 * camera.zoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(curX, curY, 2.2 * camera.zoom, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private renderBlastEffects(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    camera: Camera,
    tw: number,
    th: number
  ): void {
    const effects = state.blastEffects ?? [];
    for (const fx of effects) {
      const { screenX, screenY } = worldToScreen(fx.centerX, fx.centerY, tw, th, camera.x, camera.y);
      const pulse = (Math.sin(this.frameCount * 0.22) + 1) * 0.5;
      const rx = fx.radius * tw * (0.65 + pulse * 0.35);
      const ry = fx.radius * th * (0.65 + pulse * 0.35);

      ctx.save();
      if (fx.kind === 'nuke') {
        const g = ctx.createRadialGradient(screenX, screenY, 2, screenX, screenY, rx);
        g.addColorStop(0, 'rgba(254, 240, 138, 0.75)');
        g.addColorStop(0.45, 'rgba(249, 115, 22, 0.5)');
        g.addColorStop(0.85, 'rgba(132, 204, 22, 0.25)');
        g.addColorStop(1, 'rgba(132, 204, 22, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(screenX, screenY, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = 2.5 * camera.zoom;
        ctx.stroke();
      } else if (fx.kind === 'missile') {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.32)';
        ctx.beginPath();
        ctx.ellipse(screenX, screenY, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.9)';
        ctx.lineWidth = 2.2 * camera.zoom;
        ctx.stroke();
      } else if (fx.kind === 'intercept') {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
        ctx.beginPath();
        ctx.ellipse(screenX, screenY, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.95)';
        ctx.lineWidth = 2.4 * camera.zoom;
        ctx.stroke();
      } else {
        ctx.strokeStyle =
          fx.kind === 'flood'
            ? 'rgba(56, 189, 248, 0.72)'
            : fx.kind === 'tornado'
              ? 'rgba(203, 213, 225, 0.75)'
              : 'rgba(245, 158, 11, 0.72)';
        ctx.lineWidth = 2.0 * camera.zoom;
        ctx.beginPath();
        ctx.ellipse(screenX, screenY, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private renderTransportLines(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    camera: Camera,
    tw: number,
    th: number
  ): void {
    const pad = 64 * camera.zoom;
    ctx.save();
    for (const line of state.transportLines) {
      const from = this.plotById.get(line.fromPlotId);
      const to = this.plotById.get(line.toPlotId);
      if (!from || !to) continue;
      const p1 = worldToScreen(from.gridX, from.gridY, tw, th, camera.x, camera.y);
      const p2 = worldToScreen(to.gridX, to.gridY, tw, th, camera.x, camera.y);

      // Viewport culling: pomiń linie logistyczne w całości poza kadrem kamery
      const minX = Math.min(p1.screenX, p2.screenX);
      const maxX = Math.max(p1.screenX, p2.screenX);
      const minY = Math.min(p1.screenY, p2.screenY);
      const maxY = Math.max(p1.screenY, p2.screenY);
      if (maxX < -pad || minX > this.width + pad || maxY < -pad || minY > this.height + pad) {
        continue;
      }

      ctx.beginPath();
      if (line.mode === 'air') {
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 5]);
        const midX = (p1.screenX + p2.screenX) / 2;
        const midY = (p1.screenY + p2.screenY) / 2 - 28 * camera.zoom;
        ctx.moveTo(p1.screenX, p1.screenY - 6 * camera.zoom);
        ctx.quadraticCurveTo(midX, midY, p2.screenX, p2.screenY - 6 * camera.zoom);
      } else if (line.mode === 'sea') {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([8, 4]);
        ctx.moveTo(p1.screenX, p1.screenY);
        ctx.lineTo(p2.screenX, p2.screenY);
      } else {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.25)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 4]);
        ctx.moveTo(p1.screenX, p1.screenY);
        ctx.lineTo(p2.screenX, p2.screenY);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  /**
   * Matematyczny hit-testing O(1) — zero pętli po wszystkich działkach.
   */
  getPlotAtScreen(
    screenX: number,
    screenY: number,
    camera: Camera,
    plots: Plot[]
  ): Plot | null {
    const tw = TILE_WIDTH * camera.zoom;
    const th = TILE_HEIGHT * camera.zoom;
    const { gridX, gridY } = screenToWorld(screenX, screenY, tw, th, camera.x, camera.y);
    const gx = Math.round(gridX);
    const gy = Math.round(gridY);

    if (this.plotGridSize > 0) {
      if (gx < 0 || gx >= this.plotGridSize || gy < 0 || gy >= this.plotGridSize) {
        return null;
      }
      return this.plotGrid[gy * this.plotGridSize + gx] ?? null;
    }

    const mapSize = Math.round(Math.sqrt(plots.length));
    if (gx < 0 || gx >= mapSize || gy < 0 || gy >= mapSize) return null;
    return plots[gy * mapSize + gx] ?? null;
  }

  private renderAreaHighlights(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    camera: Camera,
    tw: number,
    th: number,
    plotIds: string[]
  ): void {
    const curPid = state.currentPlayerId;
    for (let i = 0; i < plotIds.length; i++) {
      const p = this.plotById.get(plotIds[i]);
      if (!p) continue;
      const { screenX, screenY } = worldToScreen(p.gridX, p.gridY, tw, th, camera.x, camera.y);
      const isBuyable = p.ownerId === null && p.purchasable && p.terrain !== 'water' && (p.irradiatedTicks ?? 0) <= 0;
      const isMine = p.ownerId === curPid;
      ctx.beginPath();
      ctx.moveTo(screenX, screenY - th / 2);
      ctx.lineTo(screenX + tw / 2, screenY);
      ctx.lineTo(screenX, screenY + th / 2);
      ctx.lineTo(screenX - tw / 2, screenY);
      ctx.closePath();
      ctx.fillStyle = isBuyable
        ? 'rgba(16, 185, 129, 0.28)'
        : isMine
          ? 'rgba(56, 189, 248, 0.22)'
          : 'rgba(244, 63, 94, 0.22)';
      ctx.fill();
      ctx.strokeStyle = isBuyable ? '#34d399' : isMine ? '#38bdf8' : '#f43f5e';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }

  private renderRoadDragPreview(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    tw: number,
    th: number,
    plotIds: string[],
    roadClass: 'local' | 'highway' | 'bridge'
  ): void {
    for (let i = 0; i < plotIds.length; i++) {
      const p = this.plotById.get(plotIds[i]);
      if (!p || p.building) continue;
      const isWaterBridge = p.terrain === 'water';
      const { screenX, screenY } = worldToScreen(p.gridX, p.gridY, tw, th, camera.x, camera.y);
      ctx.beginPath();
      ctx.moveTo(screenX, screenY - th / 2);
      ctx.lineTo(screenX + tw / 2, screenY);
      ctx.lineTo(screenX, screenY + th / 2);
      ctx.lineTo(screenX - tw / 2, screenY);
      ctx.closePath();
      ctx.fillStyle = isWaterBridge
        ? 'rgba(56, 189, 248, 0.36)'
        : roadClass === 'highway'
          ? 'rgba(245, 158, 11, 0.32)'
          : 'rgba(16, 185, 129, 0.30)';
      ctx.fill();
      ctx.strokeStyle = isWaterBridge
        ? '#38bdf8'
        : roadClass === 'highway'
          ? '#fbbf24'
          : '#10b981';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  private renderSynergyPreviewBadges(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    camera: Camera,
    tw: number,
    th: number,
    targetPlot: Plot,
    buildingType: BuildingType
  ): void {
    const preview = previewBuildingSynergyAtPlot(state, targetPlot, buildingType);
    if (preview.items.length === 0) return;

    ctx.save();
    ctx.font = `700 ${Math.max(9, Math.round(10 * camera.zoom))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Narysuj etykietę sumaryczną nad wybraną działką
    const center = worldToScreen(targetPlot.gridX, targetPlot.gridY, tw, th, camera.x, camera.y);
    const synPrefix = getCurrentLanguage() === 'en' ? 'Synergy' : 'Synergia';
    const totalLabel = `${synPrefix}: ${preview.netPercent >= 0 ? '+' : ''}${preview.netPercent}%`;
    ctx.fillStyle = 'rgba(11, 15, 23, 0.9)';
    const w = ctx.measureText(totalLabel).width + 12;
    ctx.fillRect(center.screenX - w / 2, center.screenY - 30 * camera.zoom, w, 16);
    ctx.strokeStyle = preview.netPercent >= 0 ? '#10b981' : '#f43f5e';
    ctx.lineWidth = 1;
    ctx.strokeRect(center.screenX - w / 2, center.screenY - 30 * camera.zoom, w, 16);
    ctx.fillStyle = preview.netPercent >= 0 ? '#6ee7b7' : '#fda4af';
    ctx.fillText(totalLabel, center.screenX, center.screenY - 30 * camera.zoom + 8);

    // Narysuj indywidualne wskaźniki nad sąsiednimi polami źródłowymi
    for (const item of preview.items) {
      if (!item.sourcePlotId) continue;
      const srcPlot = this.plotById.get(item.sourcePlotId);
      if (!srcPlot) continue;
      const pos = worldToScreen(srcPlot.gridX, srcPlot.gridY, tw, th, camera.x, camera.y);
      const txt = `${item.percentDelta >= 0 ? '+' : ''}${item.percentDelta}%`;
      ctx.fillStyle = 'rgba(11, 15, 23, 0.88)';
      const bw = ctx.measureText(txt).width + 8;
      ctx.fillRect(pos.screenX - bw / 2, pos.screenY - 26 * camera.zoom, bw, 14);
      ctx.fillStyle = item.percentDelta >= 0 ? '#34d399' : '#fb7185';
      ctx.fillText(txt, pos.screenX, pos.screenY - 26 * camera.zoom + 7);
    }
    ctx.restore();
  }

  private renderAuctionPlotTile(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    tw: number,
    th: number,
    plotId: string
  ): void {
    const p = this.plotById.get(plotId);
    if (!p) return;
    const { screenX, screenY } = worldToScreen(p.gridX, p.gridY, tw, th, camera.x, camera.y);
    const pulse = 0.5 + 0.5 * Math.sin(this.frameCount * 0.14);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(screenX, screenY - th / 2);
    ctx.lineTo(screenX + tw / 2, screenY);
    ctx.lineTo(screenX, screenY + th / 2);
    ctx.lineTo(screenX - tw / 2, screenY);
    ctx.closePath();
    ctx.fillStyle = `rgba(245, 158, 11, ${(0.18 + pulse * 0.22).toFixed(2)})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(251, 191, 36, ${(0.7 + pulse * 0.3).toFixed(2)})`;
    ctx.lineWidth = (2.2 + pulse * 1.4) * Math.max(0.75, camera.zoom);
    ctx.stroke();
    ctx.restore();
  }

  private renderAuctionHammerBadge(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    tw: number,
    th: number,
    plotId: string
  ): void {
    const p = this.plotById.get(plotId);
    if (!p) return;
    const { screenX, screenY } = worldToScreen(p.gridX, p.gridY, tw, th, camera.x, camera.y);
    const bob = Math.sin(this.frameCount * 0.14) * 3.5 * camera.zoom;
    const baseOffset = (p.building ? 32 : 16) * camera.zoom;
    const cy = screenY - baseOffset + bob;
    const r = Math.max(9, Math.round(11 * camera.zoom));

    ctx.save();
    ctx.beginPath();
    ctx.arc(screenX, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.fill();
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = Math.max(1.4, 1.8 * camera.zoom);
    ctx.stroke();

    ctx.font = `${Math.max(10, Math.round(12 * camera.zoom))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde68a';
    ctx.fillText('🔨', screenX, cy + 0.5);
    ctx.restore();
  }
}
