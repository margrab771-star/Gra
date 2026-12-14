import { getBuildingDoneTechIds, hasBuildingTechDone } from '../engine/buildingTechUtils';
import type { Building, BuildingCategory, HQVariantId } from '../engine/types';
import { darkenColor, lightenColor } from './utils';

interface BuildingPalette {
  roof: string;
  left: string;
  right: string;
  accent: string;
}

const ARCH_PALETTES: Record<BuildingCategory, BuildingPalette> = {
  mining: { roof: '#856c47', left: '#6b5335', right: '#493822', accent: '#f59e0b' },
  processing: { roof: '#64748b', left: '#475569', right: '#334155', accent: '#f97316' },
  energy: { roof: '#7c8ba1', left: '#52627a', right: '#334155', accent: '#fbbf24' },
  waste: { roof: '#4d7c5f', left: '#385d46', right: '#243d2d', accent: '#34d399' },
  logistics: { roof: '#5b7694', left: '#3f5773', right: '#28384d', accent: '#38bdf8' },
  real_estate: { roof: '#46688f', left: '#2c496b', right: '#192d46', accent: '#7dd3fc' },
  attractions: { roof: '#7c4e74', left: '#5b3656', right: '#3d2239', accent: '#f472b6' },
  education: { roof: '#487a7a', left: '#2f5959', right: '#1e3c3c', accent: '#5eead4' },
  safety: { roof: '#9e3e3e', left: '#782b2b', right: '#511b1b', accent: '#fca5a5' },
  influence: { roof: '#73589c', left: '#553f78', right: '#372852', accent: '#c084fc' },
  finance: { roof: '#8f7236', left: '#695224', right: '#473616', accent: '#fcd34d' },
  military: { roof: '#5c6654', left: '#414a3b', right: '#2a3026', accent: '#a3e635' },
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

const SPRITE_W = 128;
const SPRITE_H = 148;
const SPRITE_ANCHOR_X = 64;
const SPRITE_ANCHOR_Y = 108;
const SPRITE_RES = 2.2;
const MAX_SPRITE_CACHE = 320;

export class BuildingRenderer {
  private frameCount = 0;
  private spriteCache = new Map<string, HTMLCanvasElement>();

  tick(): void {
    this.frameCount++;
  }

  renderBuilding(
    ctx: CanvasRenderingContext2D,
    building: Building,
    screenX: number,
    screenY: number,
    tileW: number,
    tileH: number,
    ownerColor: string,
    isSelected: boolean,
    lowDetail = false
  ): void {
    const scale = tileW / 64;
    ctx.save();
    ctx.translate(screenX, screenY);

    if (isSelected) {
      if (lowDetail) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.6;
        const hw = tileW * 0.44;
        const hh = tileH * 0.44;
        ctx.beginPath();
        ctx.moveTo(0, -hh);
        ctx.lineTo(hw, 0);
        ctx.lineTo(0, hh);
        ctx.lineTo(-hw, 0);
        ctx.closePath();
        ctx.stroke();
      } else {
        this.drawSelectionGlow(ctx, tileW, tileH);
      }
    }

    const visualTier = this.computeVisualTier(building);
    const hqVar: HQVariantId = building.type === 'corporateHQ' ? (building.hqVariant ?? 'classic') : 'classic';
    const levelBucket = Math.min(8, building.level + visualTier);

    // 1. Statyczna architektura 2.5D (cache'owana w offscreen dla płynnych 60 FPS; niższy limit w Performance Mode)
    const sprite = this.getStaticBuildingSprite(building, levelBucket, visualTier, hqVar, ownerColor, lowDetail);
    if (sprite) {
      ctx.drawImage(
        sprite,
        -SPRITE_ANCHOR_X * scale,
        -SPRITE_ANCHOR_Y * scale,
        SPRITE_W * scale,
        SPRITE_H * scale
      );
    } else {
      this.drawStaticBuildingGeometry(ctx, 1 * scale, building, levelBucket, visualTier, hqVar, ownerColor);
    }

    if (building.destroyedRuins) {
      if (!lowDetail) {
        this.drawDamageSmoke(ctx, scale);
      }
      this.drawOwnerAndLevelBadge(ctx, scale, 0, ownerColor);
      ctx.restore();
      return;
    }

    // 2. Lekkie nakładki animowane (wyłączone w Trybie Wydajności dla maksymalnej płynności)
    if (!lowDetail) {
      this.drawDynamicOverlays(ctx, scale, building, levelBucket, visualTier, ownerColor);

      if (building.status.upgradeActive) {
        this.drawUpgradeScaffolding(ctx, scale);
      }

      if (building.damagePercent >= 55) {
        this.drawDamageSmoke(ctx, scale);
      }
    }

    if (building.activeHazard?.kind === 'fire' || building.status.onFire) {
      this.drawFireHazard(ctx, scale);
    } else if (building.activeHazard?.kind === 'robbery' || building.status.robberyActive) {
      this.drawRobberyAlert(ctx, scale);
    } else if (building.activeHazard || building.status.hazmatIncident) {
      this.drawHazmatAura(ctx, scale);
    }

    if (building.activeHazard && (building.activeHazard.destructionProgress ?? 0) > 2) {
      this.drawHazardDestructionBar(ctx, scale, building.activeHazard.destructionProgress ?? 0);
    }

    this.drawFuelGaugeBar(ctx, scale, building, isSelected);
    this.drawOwnerAndLevelBadge(ctx, scale, building.level, ownerColor);
    this.drawStatusIcons(ctx, scale, building);

    ctx.restore();
  }

  renderMaskedFogBuilding(
    ctx: CanvasRenderingContext2D,
    screenX: number,
    screenY: number,
    tileW: number,
    tileH: number,
    ownerColor: string,
    isSelected: boolean
  ): void {
    const scale = tileW / 64;
    ctx.save();
    ctx.translate(screenX, screenY);
    if (isSelected) {
      this.drawSelectionGlow(ctx, tileW, tileH);
    }
    this.drawGroundShadow(ctx, scale, 12, 6.5);
    this.drawPlinth(ctx, scale, 26, 13, ownerColor);
    this.drawIsoBox(ctx, 0, 1 * scale, 18 * scale, 14 * scale, 11 * scale, '#1e293b', '#0f172a', '#334155');
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 1.1 * scale;
    ctx.setLineDash([3 * scale, 2 * scale]);
    ctx.strokeRect(-8.5 * scale, -13.5 * scale, 17 * scale, 11.5 * scale);
    ctx.setLineDash([]);
    ctx.fillStyle = '#94a3b8';
    ctx.font = `700 ${Math.max(8, Math.round(9 * scale))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, -8 * scale);
    ctx.restore();
  }

  private computeVisualTier(building: Building): number {
    if (building.visualTier !== undefined) {
      return building.visualTier;
    }
    const doneTechs = getBuildingDoneTechIds(building).size;
    const isApex = hasBuildingTechDone(
      building,
      (t) => Boolean(t.isApex || t.isFlagship || t.effects.isApex)
    );
    return isApex ? 4 : Math.min(3, doneTechs);
  }

  private getStaticBuildingSprite(
    building: Building,
    levelBucket: number,
    visualTier: number,
    hqVar: HQVariantId,
    ownerColor: string,
    lowDetail = false
  ): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    const ruinedFlag = building.destroyedRuins ? 1 : 0;
    const res = lowDetail ? 1.15 : SPRITE_RES;
    const maxCache = lowDetail ? 64 : MAX_SPRITE_CACHE;
    const key = `${building.type}|${ruinedFlag}|${levelBucket}|${visualTier}|${hqVar}|${ownerColor}|${lowDetail ? 'L' : 'H'}`;
    const existing = this.spriteCache.get(key);
    if (existing) {
      return existing;
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(SPRITE_W * res);
    canvas.height = Math.round(SPRITE_H * res);
    const sctx = canvas.getContext('2d');
    if (!sctx) return null;

    sctx.save();
    sctx.scale(res, res);
    sctx.translate(SPRITE_ANCHOR_X, SPRITE_ANCHOR_Y);
    this.drawStaticBuildingGeometry(sctx, 1, building, levelBucket, visualTier, hqVar, ownerColor);
    sctx.restore();

    while (this.spriteCache.size >= maxCache) {
      const oldest = this.spriteCache.keys().next().value;
      if (!oldest) break;
      this.spriteCache.delete(oldest);
    }
    this.spriteCache.set(key, canvas);
    return canvas;
  }

  private drawStaticBuildingGeometry(
    ctx: CanvasRenderingContext2D,
    scale: number,
    building: Building,
    level: number,
    visualTier: number,
    hqVar: HQVariantId,
    ownerColor: string
  ): void {
    const pal = ARCH_PALETTES[building.category] ?? ARCH_PALETTES.processing;

    if (building.destroyedRuins) {
      this.drawGroundShadow(ctx, scale, 15, 8);
      this.drawPlinth(ctx, scale, 32, 16, ownerColor);
      this.drawIsoBox(ctx, -4 * scale, 2 * scale, 12 * scale, 9 * scale, 5 * scale, '#292524', '#1c1917', '#44403c');
      this.drawIsoBox(ctx, 5 * scale, 0, 10 * scale, 8 * scale, 3.5 * scale, '#3f3f46', '#27272a', '#52525b');
      this.drawIsoBox(ctx, 0, -2 * scale, 5 * scale, 4 * scale, 8 * scale, '#1c1917', '#09090b', '#27272a');
      return;
    }

    // Miękki rzut cienia oraz fundament pasujący do izometrii kafelka z subtelnym akcentem właściciela
    const isMonument =
      building.type === 'cityPark' ||
      building.type === 'monumentFountain' ||
      building.type === 'monumentObelisk' ||
      building.type === 'monumentHelipad' ||
      building.type === 'monumentFounder';
    this.drawGroundShadow(ctx, scale, isMonument ? 15 : 17, isMonument ? 8 : 9);
    this.drawPlinth(ctx, scale, 34, 17, ownerColor);

    switch (building.type) {
      // ─── Kopalnie i Wydobycie (każda unikalna sylwetka!) ─────────────────────
      case 'coalMine':
        this.drawCoalMine(ctx, scale, level, ownerColor);
        break;
      case 'ironMine':
        this.drawIronMine(ctx, scale, level, ownerColor);
        break;
      case 'copperMine':
        this.drawCopperMine(ctx, scale, level, ownerColor);
        break;
      case 'oilWell':
        this.drawOilWellBase(ctx, scale, ownerColor);
        break;
      case 'goldMine':
        this.drawGoldMine(ctx, scale, level, ownerColor);
        break;
      case 'lithiumMine':
        this.drawLithiumMine(ctx, scale, level, ownerColor);
        break;
      case 'uraniumMine':
        this.drawUraniumMine(ctx, scale, level, ownerColor);
        break;
      case 'rareMetalsMine':
        this.drawRareMetalsMine(ctx, scale, level, ownerColor);
        break;
      case 'diamondMine':
        this.drawDiamondMine(ctx, scale, level, ownerColor);
        break;
      case 'quarry':
        this.drawQuarry(ctx, scale, level, ownerColor);
        break;

      // ─── Infrastruktura Wodna (Tier 1, Tier 2, Tier 3) ───────────────────────
      case 'waterPlant':
        this.drawWaterPlant(ctx, scale, ownerColor);
        break;
      case 'waterTreatmentPlant':
        this.drawWaterTreatmentPlant(ctx, scale, level, ownerColor);
        break;
      case 'desalinationPlant':
        this.drawDesalinationPlant(ctx, scale, level, ownerColor);
        break;

      // ─── Energetyka ──────────────────────────────────────────────────────────
      case 'coalPowerPlant':
        this.drawCoalPlant(ctx, scale, level, ownerColor);
        break;
      case 'gasPowerPlant':
        this.drawGasPlant(ctx, scale, level, ownerColor);
        break;
      case 'windFarm':
        this.drawWindFarmBase(ctx, scale, level);
        break;
      case 'solarFarm':
        this.drawSolarFarm(ctx, scale, level);
        break;
      case 'renewableFarm':
        this.drawRenewableFarmBase(ctx, scale, level);
        break;
      case 'hydroPowerPlant':
        this.drawHydroPlant(ctx, scale, level);
        break;
      case 'geothermalPlant':
        this.drawGeothermalPlant(ctx, scale, level);
        break;
      case 'nuclearPowerPlant':
        this.drawNuclearPlant(ctx, scale, level);
        break;
      case 'fusionReactor':
        this.drawFusionReactor(ctx, scale, level);
        break;

      // ─── Przetwórstwo i High-Tech ────────────────────────────────────────────
      case 'steelMill':
        this.drawSteelMill(ctx, scale, level, ownerColor);
        break;
      case 'prefabFactory':
        this.drawPrefabFactory(ctx, scale, level);
        break;
      case 'copperCablePlant':
        this.drawCopperCablePlant(ctx, scale, level);
        break;
      case 'oilRefinery':
        this.drawOilRefinery(ctx, scale, level, ownerColor);
        break;
      case 'chemicalPlant':
        this.drawChemicalPlant(ctx, scale, level, ownerColor);
        break;
      case 'electronicsFactory':
        this.drawElectronicsFactory(ctx, scale, level, ownerColor);
        break;
      case 'semiconductorFab':
        this.drawSemiconductorFab(ctx, scale, level, ownerColor);
        break;
      case 'batteryFactory':
        this.drawBatteryFactory(ctx, scale, level, ownerColor);
        break;
      case 'uraniumEnrichment':
        this.drawUraniumEnrichment(ctx, scale, level);
        break;
      case 'biotechLab':
        this.drawBiotechLab(ctx, scale, level, ownerColor);
        break;
      case 'verticalFarm':
        this.drawVerticalFarm(ctx, scale, level);
        break;
      case 'compositeShipyard':
        this.drawCompositeShipyard(ctx, scale, level, ownerColor);
        break;
      case 'weaponsComplex':
        this.drawWeaponsComplex(ctx, scale, level);
        break;
      case 'spaceCenter':
        this.drawSpaceCenter(ctx, scale, ownerColor);
        break;

      // ─── Nieruchomości, Biurowce, Atrakcje i Finanse ─────────────────────────
      case 'corporateHQ':
        this.drawCorporateHQ(ctx, scale, visualTier, ownerColor, hqVar);
        break;
      case 'officeTower':
        this.drawOfficeTower(ctx, scale, level, visualTier, ownerColor);
        break;
      case 'investmentBank':
        this.drawInvestmentBank(ctx, scale, level, visualTier, ownerColor);
        break;
      case 'hotel':
        this.drawHotel(ctx, scale, level, ownerColor);
        break;
      case 'resort':
        this.drawResort(ctx, scale, level, ownerColor);
        break;
      case 'shoppingMall':
        this.drawShoppingMall(ctx, scale, level, ownerColor);
        break;
      case 'apartmentComplex':
        this.drawApartmentComplex(ctx, scale, level);
        break;
      case 'gastronomyBoulevard':
        this.drawGastronomyBoulevard(ctx, scale);
        break;
      case 'casino':
        this.drawCasino(ctx, scale, visualTier);
        break;
      case 'jewelryWorkshop':
      case 'jewelryLuxury':
        this.drawJewelryBoutique(ctx, scale, level, building.type === 'jewelryLuxury', ownerColor);
        break;
      case 'amusementPark':
        this.drawAmusementParkBase(ctx, scale);
        break;
      case 'culturalCenter':
        this.drawCulturalCenter(ctx, scale, level);
        break;
      case 'marinaPromenade':
        this.drawMarinaPromenade(ctx, scale, ownerColor);
        break;
      case 'arenaStadium':
        this.drawArenaStadium(ctx, scale, ownerColor);
        break;
      case 'conventionCenter':
        this.drawConventionCenter(ctx, scale, level, ownerColor);
        break;

      // ─── Edukacja, R&D i Usługi ──────────────────────────────────────────────
      case 'highSchool':
        this.drawHighSchool(ctx, scale);
        break;
      case 'university':
        this.drawUniversity(ctx, scale, level, ownerColor);
        break;
      case 'rdLab':
        this.drawRdLab(ctx, scale, level, ownerColor);
        break;
      case 'dataCenter':
        this.drawDataCenter(ctx, scale, level, ownerColor);
        break;
      case 'lawFirm':
        this.drawLawFirm(ctx, scale, level);
        break;
      case 'prAgency':
        this.drawPrAgency(ctx, scale, level, ownerColor);
        break;
      case 'mediaAgency':
        this.drawMediaAgency(ctx, scale, level, ownerColor);
        break;
      case 'lobbyOffice':
        this.drawInfluenceHall(ctx, scale, level, ownerColor);
        break;
      case 'churchFoundation':
        this.drawChurchFoundation(ctx, scale);
        break;

      // ─── Logistyka i Transport ───────────────────────────────────────────────
      case 'warehouse':
        this.drawWarehouse(ctx, scale, level);
        break;
      case 'coldStorage':
        this.drawColdStorage(ctx, scale, level);
        break;
      case 'busDepot':
        this.drawBusDepot(ctx, scale, level);
        break;
      case 'metroStation':
        this.drawMetroStation(ctx, scale);
        break;
      case 'trainStation':
        this.drawTrainStation(ctx, scale, level);
        break;
      case 'cargoPort':
        this.drawCargoPort(ctx, scale, ownerColor);
        break;
      case 'cargoAirport':
        this.drawCargoAirport(ctx, scale, ownerColor);
        break;
      case 'passengerTerminal':
        this.drawPassengerTerminal(ctx, scale, ownerColor);
        break;

      // ─── Służby, Militarny i Odpady/Ścieki ──────────────────────────────────
      case 'fireStation':
        this.drawFireStation(ctx, scale, level);
        break;
      case 'hospital':
        this.drawHospital(ctx, scale, level);
        break;
      case 'policeStation':
        this.drawPoliceStation(ctx, scale, level);
        break;
      case 'hazmatBase':
        this.drawHazmatBase(ctx, scale, level);
        break;
      case 'militaryBase':
        this.drawMilitaryBase(ctx, scale, level);
        break;
      case 'intelligenceCenter':
        this.drawIntelligenceCenter(ctx, scale, level);
        break;
      case 'missileSilo':
        this.drawMissileSilo(ctx, scale, level, ownerColor);
        break;
      case 'antiMissileShield':
        this.drawAntiMissileShield(ctx, scale, level, ownerColor);
        break;
      case 'giantFoundry':
        this.drawGiantFoundry(ctx, scale, level, ownerColor);
        break;
      case 'giantUtilityCore':
        this.drawGiantUtilityCore(ctx, scale, level, ownerColor);
        break;
      case 'giantConglomerateVault':
        this.drawGiantConglomerateVault(ctx, scale, level, ownerColor);
        break;
      case 'giantResearchSpire':
        this.drawGiantResearchSpire(ctx, scale, level, ownerColor);
        break;
      case 'sewagePlant':
        this.drawSewagePlant(ctx, scale);
        break;
      case 'bioSewagePlant':
        this.drawBioSewagePlant(ctx, scale, level);
        break;
      case 'closedLoopSewagePlant':
        this.drawClosedLoopSewagePlant(ctx, scale, level);
        break;
      case 'wasteLandfill':
        this.drawWasteLandfill(ctx, scale, level);
        break;
      case 'wasteIncinerator':
        this.drawWasteIncinerator(ctx, scale, level);
        break;
      case 'recyclingPlant':
        this.drawRecyclingPlant(ctx, scale, level);
        break;
      case 'plasmaGasificationPlant':
        this.drawPlasmaGasificationPlant(ctx, scale, level);
        break;

      // ─── Parki i Monumenty ──────────────────────────────────────────────────
      case 'cityPark':
        this.drawCityPark(ctx, scale);
        break;
      case 'monumentFountain':
        this.drawMonumentFountain(ctx, scale);
        break;
      case 'monumentObelisk':
        this.drawMonumentObelisk(ctx, scale);
        break;
      case 'monumentHelipad':
        this.drawMonumentHelipad(ctx, scale, ownerColor);
        break;
      case 'monumentFounder':
        this.drawMonumentFounder(ctx, scale);
        break;
      case 'season1DominionSpire':
        this.drawSeason1DominionSpire(ctx, scale, ownerColor);
        break;

      default:
        this.drawGenericFacility(ctx, scale, pal, level);
        break;
    }

    if (visualTier >= 1) {
      this.drawVisualTierDetails(ctx, scale, visualTier, building, ownerColor);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PODSTAWOWE BRYŁY IZOMETRYCZNE 2.5D (3 płaszczyzny + cienie + okna persp.)
  // ═══════════════════════════════════════════════════════════════════════════

  private drawGroundShadow(
    ctx: CanvasRenderingContext2D,
    scale: number,
    rx: number,
    ry: number
  ): void {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(2.4 * scale, 2.2 * scale, rx * scale, ry * scale, 0.12, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawPlinth(
    ctx: CanvasRenderingContext2D,
    scale: number,
    w: number,
    d: number,
    ownerColor: string
  ): void {
    const hw = (w / 2) * scale;
    const hd = (d / 2) * scale;
    const y0 = 1.5 * scale;
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(0, y0 - hd);
    ctx.lineTo(hw, y0);
    ctx.lineTo(0, y0 + hd);
    ctx.lineTo(-hw, y0);
    ctx.closePath();
    ctx.fill();

    // Subtelna obwódka działki w kolorze gracza (fintech plot trim)
    ctx.strokeStyle = ownerColor;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1 * scale;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private drawIsoDiamond(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    hw: number,
    hd: number,
    fill: string,
    stroke?: string
  ): void {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(x, y - hd);
    ctx.lineTo(x + hw, y);
    ctx.lineTo(x, y + hd);
    ctx.lineTo(x - hw, y);
    ctx.closePath();
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }
  }

  private drawIsoBox(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    d: number,
    h: number,
    colorLeft: string,
    colorRight: string,
    colorRoof?: string
  ): void {
    const hw = w / 2;
    const hd = d / 4;
    const roof = colorRoof ?? lightenColor(colorLeft, 0.22);

    // Płaszczyzna dachu (najjaśniejsza)
    ctx.fillStyle = roof;
    ctx.beginPath();
    ctx.moveTo(x, y - h - hd);
    ctx.lineTo(x + hw, y - h);
    ctx.lineTo(x, y - h + hd);
    ctx.lineTo(x - hw, y - h);
    ctx.closePath();
    ctx.fill();

    // Ściana lewa (średnio oświetlona)
    ctx.fillStyle = colorLeft;
    ctx.beginPath();
    ctx.moveTo(x - hw, y - h);
    ctx.lineTo(x, y - h + hd);
    ctx.lineTo(x, y + hd);
    ctx.lineTo(x - hw, y);
    ctx.closePath();
    ctx.fill();

    // Ściana prawa (zacieniona)
    ctx.fillStyle = colorRight;
    ctx.beginPath();
    ctx.moveTo(x + hw, y - h);
    ctx.lineTo(x, y - h + hd);
    ctx.lineTo(x, y + hd);
    ctx.lineTo(x + hw, y);
    ctx.closePath();
    ctx.fill();

    // Krawędź zewnętrzna + wewnętrzne linie grani dachu i narożnika
    ctx.strokeStyle = 'rgba(6, 10, 18, 0.72)';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(x, y - h - hd);
    ctx.lineTo(x + hw, y - h);
    ctx.lineTo(x + hw, y);
    ctx.lineTo(x, y + hd);
    ctx.lineTo(x - hw, y);
    ctx.lineTo(x - hw, y - h);
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(6, 10, 18, 0.36)';
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.moveTo(x - hw, y - h);
    ctx.lineTo(x, y - h + hd);
    ctx.lineTo(x + hw, y - h);
    ctx.moveTo(x, y - h + hd);
    ctx.lineTo(x, y + hd);
    ctx.stroke();
  }

  /**
   * Rysuje prostokąt w prawdziwej perspektywie izometrycznej na lewej lub prawej ścianie bryły!
   */
  private drawIsoWallStrip(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    d: number,
    side: 'L' | 'R',
    u0: number,
    u1: number,
    zBottom: number,
    zTop: number,
    fill: string
  ): void {
    const hw = w / 2;
    const hd = d / 4;
    ctx.fillStyle = fill;
    ctx.beginPath();
    if (side === 'L') {
      const x0 = x - hw + hw * u0;
      const y0 = y + hd * u0;
      const x1 = x - hw + hw * u1;
      const y1 = y + hd * u1;
      ctx.moveTo(x0, y0 - zTop);
      ctx.lineTo(x1, y1 - zTop);
      ctx.lineTo(x1, y1 - zBottom);
      ctx.lineTo(x0, y0 - zBottom);
    } else {
      const x0 = x + hw - hw * u0;
      const y0 = y + hd * u0;
      const x1 = x + hw - hw * u1;
      const y1 = y + hd * u1;
      ctx.moveTo(x0, y0 - zTop);
      ctx.lineTo(x1, y1 - zTop);
      ctx.lineTo(x1, y1 - zBottom);
      ctx.lineTo(x0, y0 - zBottom);
    }
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Szklane pasma okien z prawdziwym ukośnym profilem na obu ścianach izometrycznych.
   */
  private drawIsoWindowBands(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    d: number,
    h: number,
    floors: number,
    leftTint: string,
    rightTint: string,
    scale: number,
    bandPad = 0.14
  ): void {
    const step = (h - 3 * scale) / Math.max(1, floors);
    const bandH = Math.max(1.1 * scale, step * 0.48);
    for (let f = 0; f < floors; f++) {
      const zb = 2 * scale + f * step;
      const zt = zb + bandH;
      if (zt >= h - 1 * scale) break;
      this.drawIsoWallStrip(ctx, x, y, w, d, 'L', bandPad, 1 - bandPad, zb, zt, leftTint);
      this.drawIsoWallStrip(ctx, x, y, w, d, 'R', bandPad, 1 - bandPad, zb, zt, rightTint);
    }
  }

  private drawIsoCylinder(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rx: number,
    ry: number,
    h: number,
    leftShade: string,
    rightShade: string,
    capColor: string
  ): void {
    ctx.fillStyle = rightShade;
    ctx.beginPath();
    ctx.moveTo(x - rx, y);
    ctx.lineTo(x - rx, y - h);
    ctx.ellipse(x, y - h, rx, ry, 0, Math.PI, 0, true);
    ctx.lineTo(x + rx, y);
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI, false);
    ctx.closePath();
    ctx.fill();

    // Jaśniejsza lewa połowa walca (kierunek światła z lewej-góry)
    ctx.fillStyle = leftShade;
    ctx.beginPath();
    ctx.moveTo(x - rx, y);
    ctx.lineTo(x - rx, y - h);
    ctx.lineTo(x + rx * 0.15, y - h + ry * 0.9);
    ctx.lineTo(x + rx * 0.15, y + ry * 0.9);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = capColor;
    ctx.beginPath();
    ctx.ellipse(x, y - h, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(6, 10, 18, 0.65)';
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }

  private drawIsoBasin(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    d: number,
    rimColor: string,
    waterColor: string,
    scale: number
  ): void {
    this.drawIsoBox(ctx, x, y, w, d, 2.5 * scale, darkenColor(rimColor, 0.14), darkenColor(rimColor, 0.34), rimColor);
    this.drawIsoDiamond(ctx, x, y - 2.5 * scale, w * 0.4, d * 0.2, waterColor, lightenColor(waterColor, 0.25));
    // Subtelny refleks tafli wody
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.45)';
    ctx.lineWidth = 0.7 * scale;
    ctx.beginPath();
    ctx.moveTo(x - w * 0.18, y - 2.6 * scale);
    ctx.lineTo(x + w * 0.06, y - 2.6 * scale - d * 0.05);
    ctx.stroke();
  }

  private drawSawtoothRoof(
    ctx: CanvasRenderingContext2D,
    x: number,
    topY: number,
    w: number,
    bays: number,
    toothH: number,
    roofCol: string,
    glassCol: string
  ): void {
    const bw = w / bays;
    const startX = x - w / 2;
    for (let i = 0; i < bays; i++) {
      const bx0 = startX + i * bw;
      const bxPeak = bx0 + bw * 0.35;
      const bx1 = bx0 + bw;
      ctx.fillStyle = roofCol;
      ctx.beginPath();
      ctx.moveTo(bx0, topY);
      ctx.lineTo(bxPeak, topY - toothH);
      ctx.lineTo(bx1, topY);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = glassCol;
      ctx.beginPath();
      ctx.moveTo(bx0 + bw * 0.08, topY - toothH * 0.1);
      ctx.lineTo(bxPeak, topY - toothH * 0.85);
      ctx.lineTo(bxPeak + bw * 0.1, topY - toothH * 0.25);
      ctx.closePath();
      ctx.fill();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // KOPALNIE I WYDOBYCIE — 10 UNIKALNYCH SYLWETEK 2.5D
  // ═══════════════════════════════════════════════════════════════════════════

  private drawCoalMine(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (11 + level * 1.1) * scale;
    // Asfaltowy plac + hałda czarnego antracytu
    this.drawIsoBox(ctx, -6.5 * scale, 3 * scale, 11 * scale, 8 * scale, 3.2 * scale, '#1e293b', '#0f172a', '#273549');
    ctx.fillStyle = '#090d16';
    ctx.beginPath();
    ctx.moveTo(-11 * scale, 0);
    ctx.lineTo(-6.5 * scale, -6.5 * scale);
    ctx.lineTo(-1.5 * scale, 0.5 * scale);
    ctx.closePath();
    ctx.fill();
    // Budynek nadszybia + taśmociąg
    this.drawIsoBox(ctx, 3 * scale, 1 * scale, 13 * scale, 10 * scale, h * 0.68, '#475569', '#334155', '#64748b');
    this.drawIsoWindowBands(ctx, 3 * scale, 1 * scale, 13 * scale, 10 * scale, h * 0.68, 2, '#fde68a', '#94a3b8', scale);
    // Stalowa wieża szybu (A-rama) + koło wyciągowe + pasek właściciela
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.45 * scale;
    ctx.beginPath();
    ctx.moveTo(-1 * scale, -h * 0.6);
    ctx.lineTo(3 * scale, -h - 10 * scale);
    ctx.lineTo(7 * scale, -h * 0.6);
    ctx.moveTo(0.5 * scale, -h * 0.85);
    ctx.lineTo(5.5 * scale, -h * 0.85);
    ctx.stroke();
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 1.1 * scale;
    ctx.beginPath();
    ctx.arc(3 * scale, -h - 9.5 * scale, 2.2 * scale, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawIronMine(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    // Tarasowa odkrywka rudo-żelazista (3 stopnie laterytu) + kruszarka bramowa
    this.drawIsoBox(ctx, 0, 3 * scale, 24 * scale, 17 * scale, 2.4 * scale, '#7c2d12', '#431407', '#9a3412');
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 17 * scale, 12 * scale, 2.8 * scale, '#9a3412', '#5c1d0c', '#c2410c');
    this.drawIsoBox(ctx, 6 * scale, 0, 9 * scale, 8 * scale, (10 + level) * scale, '#475569', '#334155', '#64748b');
    this.drawIsoWallStrip(ctx, 6 * scale, 0, 9 * scale, 8 * scale, 'L', 0.15, 0.85, 6 * scale, 8 * scale, ownerColor);
    // Pochylnia taśmociągu rudy
    ctx.strokeStyle = '#ea580c';
    ctx.lineWidth = 1.6 * scale;
    ctx.beginPath();
    ctx.moveTo(-6 * scale, -2 * scale);
    ctx.lineTo(4 * scale, -9 * scale);
    ctx.stroke();
  }

  private drawCopperMine(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    // Stopniowany krater patynowo-ochrowy + zbiornik flotacyjny
    this.drawIsoBox(ctx, -1 * scale, 3 * scale, 23 * scale, 16 * scale, 2.4 * scale, '#92400e', '#57280a', '#b45309');
    this.drawIsoDiamond(ctx, -2 * scale, 0, 7.5 * scale, 3.8 * scale, '#0f766e', '#2dd4bf');
    this.drawIsoCylinder(ctx, 7.5 * scale, -1 * scale, 4.2 * scale, 2.2 * scale, (6 + level) * scale, '#14b8a6', '#0f766e', '#5eead4');
    this.drawIsoBox(ctx, -7 * scale, 0, 7 * scale, 6 * scale, 6.5 * scale, '#475569', '#1e293b', ownerColor);
  }

  private drawOilWellBase(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    // Betonowa płyta wiertni + poziomy stalowy zbiornik ropy + rurociąg
    this.drawIsoBox(ctx, 0, 2.5 * scale, 22 * scale, 15 * scale, 2.2 * scale, '#475569', '#334155', '#64748b');
    this.drawIsoCylinder(ctx, -6.5 * scale, -0.5 * scale, 4 * scale, 2.1 * scale, 8.5 * scale, '#475569', '#1e293b', '#94a3b8');
    // Pasek właściciela na zbiorniku
    ctx.fillStyle = ownerColor;
    ctx.fillRect(-10 * scale, -5 * scale, 7 * scale, 1.4 * scale);
    // Podstawa A-ramy kiwona
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.4 * scale;
    ctx.beginPath();
    ctx.moveTo(2 * scale, 0);
    ctx.lineTo(5 * scale, -14 * scale);
    ctx.lineTo(8 * scale, 0);
    ctx.stroke();
  }

  private drawGoldMine(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (10 + level) * scale;
    // Płuczka i sortownia kruszcu + tory wywrotki + pryzma złocistego kwarcu
    this.drawIsoBox(ctx, -4 * scale, 1 * scale, 15 * scale, 12 * scale, h, '#785a28', '#4d3816', '#947034');
    this.drawIsoWallStrip(ctx, -4 * scale, 1 * scale, 15 * scale, 12 * scale, 'L', 0.2, 0.8, 3 * scale, 5 * scale, '#fde047');
    this.drawIsoBasin(ctx, 7 * scale, 1.5 * scale, 9 * scale, 7 * scale, '#64748b', '#0284c7', scale);
    // Hałda ze złotymi żyłami
    ctx.fillStyle = '#ca8a04';
    ctx.beginPath();
    ctx.moveTo(-10 * scale, 2 * scale);
    ctx.lineTo(-5 * scale, -5 * scale);
    ctx.lineTo(1 * scale, 2.5 * scale);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ownerColor;
    ctx.fillRect(-5.5 * scale, -h - 2 * scale, 3 * scale, 1.5 * scale);
  }

  private drawLithiumMine(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    // 3 turkusowe geometryczne stawy odparowalnika solanki + biała pompownia
    this.drawIsoBasin(ctx, -5.5 * scale, -0.5 * scale, 10 * scale, 7 * scale, '#94a3b8', '#06b6d4', scale);
    this.drawIsoBasin(ctx, 5 * scale, -3.5 * scale, 9 * scale, 6.5 * scale, '#94a3b8', '#22d3ee', scale);
    this.drawIsoBasin(ctx, 4.5 * scale, 4 * scale, 9 * scale, 6.5 * scale, '#94a3b8', '#0ea5e9', scale);
    this.drawIsoBox(ctx, -5 * scale, 4 * scale, 8 * scale, 6 * scale, (7 + level * 0.7) * scale, '#e2e8f0', '#94a3b8', '#f8fafc');
    this.drawIsoWallStrip(ctx, -5 * scale, 4 * scale, 8 * scale, 6 * scale, 'L', 0.15, 0.85, 4 * scale, 5.5 * scale, ownerColor);
  }

  private drawUraniumMine(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    // Zbrojony bunkier + biała kopuła osłonowa + żółto-czarne pasy radiologiczne
    this.drawIsoBox(ctx, -1 * scale, 2 * scale, 20 * scale, 15 * scale, (9 + level) * scale, '#cbd5e1', '#64748b', '#e2e8f0');
    this.drawIsoWallStrip(ctx, -1 * scale, 2 * scale, 20 * scale, 15 * scale, 'L', 0.1, 0.9, 1.5 * scale, 3.2 * scale, '#eab308');
    // Ekranowana kopuła i filtry HEPA
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(-2 * scale, -(9 + level) * scale, 5.5 * scale, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 1.1 * scale;
    ctx.stroke();
    this.drawIsoCylinder(ctx, 6.5 * scale, 0, 2.2 * scale, 1.1 * scale, (14 + level) * scale, '#94a3b8', '#475569', '#facc15');
  }

  private drawRareMetalsMine(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (10 + level) * scale;
    // Hala hydrometalurgii + bliźniacze silosy ługowania + suwnica
    this.drawIsoBox(ctx, -4 * scale, 2 * scale, 14 * scale, 11 * scale, h, '#e2e8f0', '#94a3b8', '#f8fafc');
    this.drawIsoWindowBands(ctx, -4 * scale, 2 * scale, 14 * scale, 11 * scale, h, 2, '#38bdf8', '#0284c7', scale);
    this.drawIsoCylinder(ctx, 5 * scale, 1 * scale, 3.2 * scale, 1.6 * scale, h + 4 * scale, '#cbd5e1', '#64748b', ownerColor);
    this.drawIsoCylinder(ctx, 10 * scale, -1 * scale, 2.6 * scale, 1.3 * scale, h + 2 * scale, '#cbd5e1', '#64748b', '#38bdf8');
  }

  private drawDiamondMine(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    // Koncentryczny krater kimberlitowy (3 schodkowe stopnie w głąb!) + wieża sortownicza
    this.drawIsoBox(ctx, 0, 3 * scale, 24 * scale, 17 * scale, 2 * scale, '#475569', '#1e293b', '#64748b');
    this.drawIsoDiamond(ctx, 0, 0.8 * scale, 10 * scale, 5 * scale, '#334155', '#94a3b8');
    this.drawIsoDiamond(ctx, 0, 1 * scale, 6.8 * scale, 3.4 * scale, '#1e293b', '#38bdf8');
    this.drawIsoDiamond(ctx, 0, 1.2 * scale, 3.6 * scale, 1.8 * scale, '#0f172a', '#7dd3fc');
    // Przesiewalnia optyczna na krawędzi
    this.drawIsoBox(ctx, 7.5 * scale, -2.5 * scale, 8 * scale, 7 * scale, (10 + level) * scale, '#e2e8f0', '#64748b', '#7dd3fc');
    ctx.fillStyle = ownerColor;
    ctx.fillRect(6 * scale, -(10 + level) * scale - 2.5 * scale, 3 * scale, 1.4 * scale);
  }

  private drawQuarry(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    // Schodkowe półki jasnego wapienia/granitu + silos kruszywa
    this.drawIsoBox(ctx, -4 * scale, 3 * scale, 18 * scale, 13 * scale, 3.5 * scale, '#a8a29e', '#78716c', '#d6d3d1');
    this.drawIsoBox(ctx, -6 * scale, 0.5 * scale, 11 * scale, 8 * scale, 6.5 * scale, '#d6d3d1', '#a8a29e', '#e7e5e4');
    this.drawIsoBox(ctx, -7 * scale, -2 * scale, 6 * scale, 5 * scale, 9 * scale, '#e7e5e4', '#d6d3d1', '#f5f5f4');
    this.drawIsoCylinder(ctx, 7 * scale, 1 * scale, 3.5 * scale, 1.8 * scale, (9 + level) * scale, '#94a3b8', '#475569', ownerColor);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // INFRASTRUKTURA WODNA — TIER 1, TIER 2 (Stacja Uzdatniania), TIER 3 (Odsalanie)
  // ═══════════════════════════════════════════════════════════════════════════

  private drawWaterPlant(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    // Kompaktowa stacja pomp + 1 osadnik z niebieską taflą + rurociąg
    this.drawIsoBox(ctx, -5 * scale, 2 * scale, 12 * scale, 10 * scale, 8 * scale, '#cbd5e1', '#64748b', '#e2e8f0');
    this.drawIsoWallStrip(ctx, -5 * scale, 2 * scale, 12 * scale, 10 * scale, 'L', 0.15, 0.85, 3 * scale, 5 * scale, '#38bdf8');
    this.drawIsoBasin(ctx, 6 * scale, 1 * scale, 10 * scale, 7 * scale, '#94a3b8', '#0284c7', scale);
    ctx.fillStyle = ownerColor;
    ctx.fillRect(-7 * scale, -8.5 * scale, 4 * scale, 1.3 * scale);
  }

  private drawWaterTreatmentPlant(
    ctx: CanvasRenderingContext2D,
    scale: number,
    level: number,
    ownerColor: string
  ): void {
    // TIER 2: Dwa duże niebieskie baseny filtracyjne + wieża wodociągowa + hala sterowni
    this.drawIsoBasin(ctx, -6 * scale, 2.5 * scale, 11 * scale, 8 * scale, '#cbd5e1', '#0ea5e9', scale);
    this.drawIsoBasin(ctx, 4.5 * scale, 2.5 * scale, 11 * scale, 8 * scale, '#cbd5e1', '#38bdf8', scale);
    this.drawIsoBox(ctx, -5 * scale, -3.5 * scale, 12 * scale, 9 * scale, (9 + level * 0.6) * scale, '#e2e8f0', '#94a3b8', '#f8fafc');
    this.drawIsoWindowBands(ctx, -5 * scale, -3.5 * scale, 12 * scale, 9 * scale, (9 + level * 0.6) * scale, 2, '#38bdf8', '#0369a1', scale);
    // Charakterystyczna wieża ciśnień / zbiornik uzdatnionej wody
    this.drawIsoCylinder(ctx, 7.5 * scale, -3 * scale, 4.2 * scale, 2.1 * scale, (14 + level * 0.8) * scale, '#bae6fd', '#0284c7', '#e0f2fe');
    ctx.fillStyle = ownerColor;
    ctx.fillRect(4.5 * scale, -(14 + level * 0.8) * scale - 2.5 * scale, 6 * scale, 1.3 * scale);
  }

  private drawDesalinationPlant(
    ctx: CanvasRenderingContext2D,
    scale: number,
    level: number,
    ownerColor: string
  ): void {
    // TIER 3: Duża hala membran RO z dachem szedowym + 3 gigantyczne ciśnieniowe zbiorniki odsalania + basen solanki
    const h = (10 + level * 0.8) * scale;
    this.drawIsoBasin(ctx, 0, 4 * scale, 26 * scale, 10 * scale, '#94a3b8', '#06b6d4', scale);
    this.drawIsoBox(ctx, -3 * scale, 0.5 * scale, 20 * scale, 13 * scale, h, '#e2e8f0', '#94a3b8', '#f8fafc');
    this.drawSawtoothRoof(ctx, -3 * scale, -h + 0.5 * scale, 16 * scale, 3, 3.2 * scale, '#cbd5e1', '#38bdf8');
    // 3 srebrno-błękitne bębny/kolumny odsalania próżniowego
    for (const dx of [6, 10.5]) {
      this.drawIsoCylinder(ctx, dx * scale, -1 * scale, 2.6 * scale, 1.3 * scale, h + 6 * scale, '#e0f2fe', '#0284c7', ownerColor);
    }
    this.drawIsoCylinder(ctx, -10.5 * scale, -2 * scale, 2.8 * scale, 1.4 * scale, h + 4 * scale, '#bae6fd', '#0369a1', '#e0f2fe');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ENERGETYKA (węgiel, gaz, OZE, atom, fuzja)
  // ═══════════════════════════════════════════════════════════════════════════

  private drawCoalPlant(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (13 + level * 1.3) * scale;
    this.drawIsoBox(ctx, -8.5 * scale, 3 * scale, 8 * scale, 7 * scale, 4.5 * scale, '#1e293b', '#0f172a', '#273549');
    this.drawIsoBox(ctx, 1 * scale, 1 * scale, 20 * scale, 14 * scale, h, '#52525b', '#3f3f46', '#71717a');
    this.drawIsoWindowBands(ctx, 1 * scale, 1 * scale, 20 * scale, 14 * scale, h, 2, '#f59e0b', '#9a3412', scale);
    // Bliźniacze kominy pasiakowe
    for (const sx of [-4, 5]) {
      this.drawIsoCylinder(ctx, sx * scale, -2 * scale, 1.7 * scale, 0.9 * scale, h + 11 * scale, '#94a3b8', '#475569', ownerColor);
    }
  }

  private drawGasPlant(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (11 + level * 1.1) * scale;
    this.drawIsoBox(ctx, -2 * scale, 2 * scale, 19 * scale, 14 * scale, h, '#64748b', '#334155', '#94a3b8');
    this.drawIsoWindowBands(ctx, -2 * scale, 2 * scale, 19 * scale, 14 * scale, h, 2, '#7dd3fc', '#0284c7', scale);
    this.drawIsoCylinder(ctx, 7.5 * scale, 0, 3 * scale, 1.5 * scale, h + 6 * scale, '#cbd5e1', '#475569', ownerColor);
    this.drawIsoCylinder(ctx, -7 * scale, -4 * scale, 3 * scale, 1.5 * scale, 7 * scale, '#e2e8f0', '#64748b', '#38bdf8');
  }

  private drawWindFarmBase(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (24 + level * 1.5) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 9 * scale, 7 * scale, 3 * scale, '#94a3b8', '#64748b', '#cbd5e1');
    this.drawIsoCylinder(ctx, 0, 0, 1.4 * scale, 0.7 * scale, h, '#f8fafc', '#cbd5e1', '#f8fafc');
  }

  private drawSolarFarm(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const rows = Math.min(3, 2 + Math.floor(level / 3));
    for (let r = 0; r < rows; r++) {
      for (let c = -1; c <= 1; c++) {
        const px = c * 7.5 * scale + (r % 2) * 1.5 * scale;
        const py = (-4 + r * 4.5) * scale;
        this.drawIsoDiamond(ctx, px, py, 4 * scale, 2 * scale, '#1e40af', '#60a5fa');
      }
    }
    this.drawIsoBox(ctx, 8 * scale, 2 * scale, 6 * scale, 5 * scale, 5 * scale, '#cbd5e1', '#64748b', '#38bdf8');
  }

  private drawRenewableFarmBase(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    this.drawIsoDiamond(ctx, -5 * scale, 1 * scale, 5 * scale, 2.5 * scale, '#1d4ed8', '#93c5fd');
    this.drawIsoDiamond(ctx, -3 * scale, -3.5 * scale, 5 * scale, 2.5 * scale, '#1e40af', '#60a5fa');
    const h = (22 + level * 1.3) * scale;
    this.drawIsoCylinder(ctx, 6 * scale, 0, 1.2 * scale, 0.6 * scale, h, '#f8fafc', '#cbd5e1', '#f8fafc');
  }

  private drawHydroPlant(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (12 + level * 1.1) * scale;
    this.drawIsoBasin(ctx, -2 * scale, 4 * scale, 22 * scale, 12 * scale, '#64748b', '#0284c7', scale);
    this.drawIsoBox(ctx, 1 * scale, 0, 22 * scale, 8 * scale, h, '#cbd5e1', '#64748b', '#e2e8f0');
    this.drawIsoBox(ctx, 5 * scale, -1 * scale, 8 * scale, 7 * scale, h + 4 * scale, '#94a3b8', '#475569', '#38bdf8');
  }

  private drawGeothermalPlant(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (11 + level) * scale;
    this.drawIsoBox(ctx, -2 * scale, 2 * scale, 18 * scale, 14 * scale, h, '#475569', '#334155', '#64748b');
    this.drawIsoCylinder(ctx, 7.5 * scale, 0, 3.8 * scale, 1.9 * scale, h + 5 * scale, '#e2e8f0', '#94a3b8', '#cbd5e1');
  }

  private drawNuclearPlant(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (18 + level * 1.4) * scale;
    this.drawIsoBox(ctx, -6 * scale, 3 * scale, 14 * scale, 11 * scale, 10 * scale, '#e2e8f0', '#94a3b8', '#f8fafc');
    // Bliźniacze hiperboloidalne wieże chłodnicze z efektem trójwymiarowego cieniowania
    for (const tx of [-1, 8]) {
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath();
      ctx.moveTo((tx - 5.2) * scale, 0);
      ctx.quadraticCurveTo((tx - 3.0) * scale, -h * 0.55, (tx - 4.0) * scale, -h);
      ctx.lineTo((tx + 4.0) * scale, -h);
      ctx.quadraticCurveTo((tx + 3.0) * scale, -h * 0.55, (tx + 5.2) * scale, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo((tx - 5.2) * scale, 0);
      ctx.quadraticCurveTo((tx - 3.0) * scale, -h * 0.55, (tx - 4.0) * scale, -h);
      ctx.lineTo(tx * scale, -h);
      ctx.lineTo(tx * scale, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(15,23,42,0.55)';
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }
  }

  private drawFusionReactor(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (14 + level * 1.1) * scale;
    this.drawIsoBox(ctx, 0, 2 * scale, 22 * scale, 16 * scale, h * 0.6, '#1e293b', '#0f172a', '#334155');
    this.drawIsoCylinder(ctx, 0, -h * 0.5, 7 * scale, 3.6 * scale, 6 * scale, '#0284c7', '#0369a1', '#38bdf8');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PRZETWÓRSTWO I HIGH-TECH (dachy szedowe, zbiorniki, cleanroom, kosmodrom)
  // ═══════════════════════════════════════════════════════════════════════════

  private drawSteelMill(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (13 + level * 1.2) * scale;
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 22 * scale, 15 * scale, h, '#475569', '#334155', '#64748b');
    this.drawSawtoothRoof(ctx, -2 * scale, -h + 1.5 * scale, 19 * scale, 3, 3.8 * scale, '#334155', '#fb923c');
    // Wielki piec + kominy hutnicze
    this.drawIsoCylinder(ctx, 8 * scale, 1 * scale, 3.8 * scale, 1.9 * scale, h + 7 * scale, '#ea580c', '#9a3412', ownerColor);
    this.drawIsoCylinder(ctx, -8 * scale, -2 * scale, 1.6 * scale, 0.8 * scale, h + 11 * scale, '#64748b', '#334155', '#f97316');
  }

  private drawPrefabFactory(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (10 + level) * scale;
    this.drawIsoBox(ctx, -3 * scale, 2 * scale, 17 * scale, 13 * scale, h, '#94a3b8', '#64748b', '#cbd5e1');
    this.drawSawtoothRoof(ctx, -3 * scale, -h + 2 * scale, 14 * scale, 2, 3 * scale, '#64748b', '#e2e8f0');
    this.drawIsoCylinder(ctx, 7.5 * scale, 0, 3.4 * scale, 1.7 * scale, h + 5 * scale, '#cbd5e1', '#475569', '#f59e0b');
    this.drawIsoBox(ctx, 4 * scale, 4 * scale, 8 * scale, 5 * scale, 3 * scale, '#cbd5e1', '#94a3b8');
  }

  private drawCopperCablePlant(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (12 + level) * scale;
    this.drawIsoBox(ctx, -1 * scale, 1.5 * scale, 21 * scale, 15 * scale, h, '#7c2d12', '#431407', '#9a3412');
    this.drawSawtoothRoof(ctx, -1 * scale, -h + 1.5 * scale, 18 * scale, 3, 3.2 * scale, '#431407', '#fbbf24');
    // Szpule miedziane na placu załadunkowym
    this.drawIsoCylinder(ctx, -7 * scale, 4.5 * scale, 2.4 * scale, 1.2 * scale, 3.2 * scale, '#d97706', '#92400e', '#f59e0b');
    this.drawIsoCylinder(ctx, -2 * scale, 5.5 * scale, 2.4 * scale, 1.2 * scale, 3.2 * scale, '#d97706', '#92400e', '#f59e0b');
  }

  private drawOilRefinery(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (10 + level * 0.9) * scale;
    this.drawIsoBox(ctx, -5 * scale, 2 * scale, 14 * scale, 11 * scale, h, '#475569', '#334155', '#64748b');
    // 2 sfery/zbiorniki ciśnieniowe + wysokie srebrne wieże destylacyjne
    this.drawIsoCylinder(ctx, 4 * scale, 1 * scale, 3.8 * scale, 1.9 * scale, 7 * scale, '#e2e8f0', '#94a3b8', '#f8fafc');
    this.drawIsoCylinder(ctx, 9.5 * scale, 0, 2.6 * scale, 1.3 * scale, h + 11 * scale, '#cbd5e1', '#64748b', ownerColor);
    this.drawIsoCylinder(ctx, 3.5 * scale, -4 * scale, 2.2 * scale, 1.1 * scale, h + 8 * scale, '#cbd5e1', '#64748b', '#f97316');
  }

  private drawChemicalPlant(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (11 + level) * scale;
    this.drawIsoBox(ctx, -4 * scale, 1.5 * scale, 16 * scale, 13 * scale, h, '#e2e8f0', '#94a3b8', '#f8fafc');
    this.drawIsoWindowBands(ctx, -4 * scale, 1.5 * scale, 16 * scale, 13 * scale, h, 2, '#22d3ee', '#0284c7', scale);
    // Zbiorniki reakcyjne z pasami ostrzegawczymi
    this.drawIsoCylinder(ctx, 7 * scale, 1 * scale, 3.3 * scale, 1.7 * scale, h + 3 * scale, '#fde047', '#ca8a04', ownerColor);
    this.drawIsoCylinder(ctx, 2 * scale, -5 * scale, 2.6 * scale, 1.3 * scale, h + 5 * scale, '#7dd3fc', '#0284c7', '#e0f2fe');
  }

  private drawElectronicsFactory(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (13 + level * 1.2) * scale;
    this.drawIsoBox(ctx, -3 * scale, 2 * scale, 16 * scale, 13 * scale, h, '#1e293b', '#0f172a', '#334155');
    this.drawIsoBox(ctx, 5 * scale, 0.5 * scale, 11 * scale, 10 * scale, h - 3 * scale, '#334155', '#1e293b', '#475569');
    this.drawIsoWindowBands(ctx, -3 * scale, 2 * scale, 16 * scale, 13 * scale, h, 3, '#38bdf8', '#0369a1', scale);
    ctx.fillStyle = ownerColor;
    ctx.fillRect(-5 * scale, -h, 4 * scale, 1.4 * scale);
  }

  private drawSemiconductorFab(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    // Ultra-czysty biały cleanroom z ciemnym szklanym pasem + modułami HEPA + zbiornik ciekłego azotu
    const h = (14 + level * 1.1) * scale;
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 21 * scale, 16 * scale, h, '#f8fafc', '#cbd5e1', '#ffffff');
    this.drawIsoWindowBands(ctx, -2 * scale, 1.5 * scale, 21 * scale, 16 * scale, h, 2, '#0284c7', '#0f172a', scale, 0.08);
    // Dachowe centrale HEPA + kriogeniczna wieża azotowa
    this.drawIsoBox(ctx, -4 * scale, -h, 8 * scale, 6 * scale, 2.8 * scale, '#94a3b8', '#475569', ownerColor);
    this.drawIsoCylinder(ctx, 9 * scale, -1 * scale, 2.6 * scale, 1.3 * scale, h + 4 * scale, '#e0f2fe', '#7dd3fc', '#f8fafc');
  }

  private drawBatteryFactory(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (13 + level * 1.1) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 23 * scale, 16 * scale, h, '#1e293b', '#0f172a', '#334155');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 23 * scale, 16 * scale, h, 2, '#22d3ee', '#0e7490', scale);
    // Dachowe panele solarne gigafabryki
    this.drawIsoDiamond(ctx, -3 * scale, -h + 1 * scale, 6 * scale, 3 * scale, '#1d4ed8', '#60a5fa');
    this.drawIsoDiamond(ctx, 5 * scale, -h + 2 * scale, 4 * scale, 2 * scale, '#2563eb', ownerColor);
  }

  private drawUraniumEnrichment(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (11 + level) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 20 * scale, 15 * scale, h, '#475569', '#1e293b', '#64748b');
    for (const dx of [-5.5, 0, 5.5]) {
      this.drawIsoCylinder(ctx, dx * scale, -h + 1 * scale, 2.1 * scale, 1.1 * scale, 8 * scale, '#84cc16', '#3f6212', '#bef264');
    }
  }

  private drawBiotechLab(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (12 + level) * scale;
    this.drawIsoBox(ctx, -3 * scale, 1.5 * scale, 16 * scale, 13 * scale, h, '#f8fafc', '#cbd5e1', '#ffffff');
    this.drawIsoWindowBands(ctx, -3 * scale, 1.5 * scale, 16 * scale, 13 * scale, h, 3, '#34d399', '#059669', scale);
    this.drawIsoCylinder(ctx, 7 * scale, 0, 4.4 * scale, 2.2 * scale, h * 0.85, '#10b981', '#047857', ownerColor);
  }

  private drawVerticalFarm(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (15 + level * 1.6) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 18 * scale, 14 * scale, h, '#065f46', '#064e3b', '#10b981');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 18 * scale, 14 * scale, h, 4, '#4ade80', '#a855f7', scale);
  }

  private drawCompositeShipyard(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    this.drawIsoBasin(ctx, -2 * scale, 3.5 * scale, 24 * scale, 14 * scale, '#475569', '#0284c7', scale);
    this.drawIsoBox(ctx, -4 * scale, 1.5 * scale, 16 * scale, 10 * scale, (7 + level * 0.6) * scale, '#64748b', '#334155', '#94a3b8');
    // Kadłub statku + wielka suwnica stoczniowa
    this.drawIsoBox(ctx, 3 * scale, 0.5 * scale, 11 * scale, 4.5 * scale, 4 * scale, '#0f172a', '#1e293b', ownerColor);
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 1.9 * scale;
    ctx.beginPath();
    ctx.moveTo(-7 * scale, -4 * scale);
    ctx.lineTo(-7 * scale, -22 * scale);
    ctx.lineTo(9 * scale, -18 * scale);
    ctx.stroke();
  }

  private drawWeaponsComplex(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (12 + level * 1.1) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 22 * scale, 16 * scale, h, '#3f4d36', '#252f1e', '#526346');
    this.drawIsoWallStrip(ctx, 0, 1.5 * scale, 22 * scale, 16 * scale, 'L', 0.25, 0.75, 0, 5.5 * scale, '#0f172a');
    this.drawIsoBox(ctx, 5 * scale, -h + 1 * scale, 7 * scale, 5 * scale, 4 * scale, '#52525b', '#27272a', '#eab308');
  }

  private drawSpaceCenter(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    this.drawIsoBox(ctx, 0, 2.5 * scale, 28 * scale, 20 * scale, 5.5 * scale, '#334155', '#1e293b', '#475569');
    // Biała kopuła kontroli lotów + czerwona wieża startowa + rakieta
    this.drawIsoBox(ctx, -8 * scale, 0.5 * scale, 8 * scale, 6 * scale, 7 * scale, '#e2e8f0', '#94a3b8', ownerColor);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-1 * scale, -33 * scale, 3 * scale, 27 * scale);
    this.drawIsoCylinder(ctx, 5 * scale, -3 * scale, 2.2 * scale, 1.1 * scale, 32 * scale, '#f8fafc', '#cbd5e1', '#f97316');
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(2.8 * scale, -35 * scale);
    ctx.lineTo(5 * scale, -44 * scale);
    ctx.lineTo(7.2 * scale, -35 * scale);
    ctx.closePath();
    ctx.fill();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // WIEŻOWCE, NIERUCHOMOŚCI, ATRAKCJE I FINANSE
  // ═══════════════════════════════════════════════════════════════════════════

  private drawCorporateHQ(
    ctx: CanvasRenderingContext2D,
    scale: number,
    visualTier: number,
    ownerColor: string,
    hqVariant: HQVariantId
  ): void {
    const h1 = (17 + visualTier * 3.5) * scale;
    const bodyL =
      hqVariant === 'golden'
        ? '#92400e'
        : hqVariant === 'eco_dome'
          ? '#065f46'
          : hqVariant === 'cyber_citadel'
            ? '#312e81'
            : hqVariant === 'monolith_obsidian'
              ? '#0f172a'
              : hqVariant === 'platinum_spire'
                ? '#475569'
                : '#1e3a5f';
    const bodyR = darkenColor(bodyL, 0.34);
    const glassTint =
      hqVariant === 'golden'
        ? '#fde047'
        : hqVariant === 'eco_dome'
          ? '#34d399'
          : hqVariant === 'cyber_citadel'
            ? '#22d3ee'
            : hqVariant === 'monolith_obsidian'
              ? '#fb7185'
              : hqVariant === 'platinum_spire'
                ? '#e0f2fe'
                : '#7dd3fc';

    // Stopniowana podstawa lobby + główny trzon + taras widokowy
    this.drawIsoBox(ctx, 0, 2 * scale, 24 * scale, 17 * scale, 6 * scale, bodyL, bodyR);
    this.drawIsoBox(ctx, 0, -2 * scale, 18 * scale, 13 * scale, h1, bodyL, bodyR);
    this.drawIsoWindowBands(ctx, 0, -2 * scale, 18 * scale, 13 * scale, h1, 4 + visualTier, glassTint, darkenColor(glassTint, 0.35), scale);

    if (hqVariant === 'eco_dome') {
      ctx.fillStyle = 'rgba(52, 211, 153, 0.72)';
      ctx.beginPath();
      ctx.arc(0, -h1 - 2 * scale, 7.5 * scale, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
    } else if (hqVariant === 'cyber_citadel' || hqVariant === 'platinum_spire' || hqVariant === 'monolith_obsidian' || visualTier >= 1) {
      this.drawIsoBox(ctx, 0, -h1 - 1 * scale, 11 * scale, 8 * scale, 7 * scale, lightenColor(bodyL, 0.12), bodyR);
      ctx.strokeStyle = hqVariant === 'golden' ? '#fde047' : ownerColor;
      ctx.lineWidth = 1.4 * scale;
      ctx.beginPath();
      ctx.moveTo(0, -h1 - 8 * scale);
      ctx.lineTo(0, -h1 - 19 * scale);
      ctx.stroke();
    }
  }

  private drawOfficeTower(
    ctx: CanvasRenderingContext2D,
    scale: number,
    level: number,
    visualTier: number,
    ownerColor: string
  ): void {
    const h = (20 + level * 2.8) * scale;
    this.drawIsoBox(ctx, 0, 2 * scale, 21 * scale, 15 * scale, 5 * scale, '#334155', '#1e293b', '#475569');
    this.drawIsoBox(ctx, 0, -2 * scale, 17 * scale, 13 * scale, h, '#1e3a5f', '#0f243e', '#335982');
    this.drawIsoWindowBands(ctx, 0, -2 * scale, 17 * scale, 13 * scale, h, 4 + Math.min(4, level), '#7dd3fc', '#38bdf8', scale);
    // Lądowisko H w perspektywie izometrycznej + maszt
    if (visualTier >= 1 || level >= 3) {
      this.drawIsoDiamond(ctx, 0, -h - 2 * scale, 5 * scale, 2.5 * scale, '#0f172a', ownerColor);
    }
  }

  private drawInvestmentBank(
    ctx: CanvasRenderingContext2D,
    scale: number,
    level: number,
    visualTier: number,
    ownerColor: string
  ): void {
    const h = (21 + level * 2.6) * scale;
    this.drawIsoBox(ctx, 0, 2 * scale, 22 * scale, 16 * scale, 6 * scale, '#785a28', '#453315', '#b48a3e');
    this.drawIsoBox(ctx, 0, -3 * scale, 17 * scale, 13 * scale, h, '#1e293b', '#090f1a', '#b48a3e');
    this.drawIsoWindowBands(ctx, 0, -3 * scale, 17 * scale, 13 * scale, h, 4 + Math.min(4, level), '#fde68a', '#b45309', scale);
    this.drawIsoBox(ctx, 0, -h - 2 * scale, 10 * scale, 8 * scale, 4 * scale, '#d97706', '#92400e', '#fde047');
    if (visualTier >= 1) {
      this.drawIsoDiamond(ctx, 0, -h - 6 * scale, 4.5 * scale, 2.2 * scale, '#0f172a', ownerColor);
    }
  }

  private drawHotel(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (15 + level * 2.1) * scale;
    // Portyk wejściowy + elegancki stopniowany korpus hotelowy
    this.drawIsoBox(ctx, 0, 2 * scale, 23 * scale, 16 * scale, 5 * scale, '#cbd5e1', '#94a3b8', '#e2e8f0');
    this.drawIsoBox(ctx, -1 * scale, -2 * scale, 18 * scale, 13 * scale, h, '#94a3b8', '#64748b', '#cbd5e1');
    this.drawIsoWindowBands(ctx, -1 * scale, -2 * scale, 18 * scale, 13 * scale, h, 4, '#fef08a', '#bae6fd', scale);
    this.drawIsoBox(ctx, 4 * scale, 4.5 * scale, 7 * scale, 4 * scale, 2.5 * scale, ownerColor, darkenColor(ownerColor, 0.3));
  }

  private drawResort(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (12 + level * 1.4) * scale;
    // Basen z wodą lazurową + skrzydła willowo-hotelowe w bieli i terakocie
    this.drawIsoBasin(ctx, -5 * scale, 3 * scale, 12 * scale, 8 * scale, '#e2e8f0', '#22d3ee', scale);
    this.drawIsoBox(ctx, 4 * scale, 0.5 * scale, 15 * scale, 11 * scale, h, '#f8fafc', '#cbd5e1', '#fb923c');
    this.drawIsoWindowBands(ctx, 4 * scale, 0.5 * scale, 15 * scale, 11 * scale, h, 3, '#38bdf8', '#0284c7', scale);
    ctx.fillStyle = ownerColor;
    ctx.fillRect(2 * scale, -h - 0.5 * scale, 4 * scale, 1.3 * scale);
  }

  private drawShoppingMall(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (10 + level * 1.1) * scale;
    // Szeroka galeria handlowa ze szklanym świetlikiem atrium
    this.drawIsoBox(ctx, 0, 2 * scale, 25 * scale, 18 * scale, h, '#334155', '#1e293b', '#475569');
    this.drawIsoWindowBands(ctx, 0, 2 * scale, 25 * scale, 18 * scale, h, 2, '#fde68a', '#38bdf8', scale, 0.1);
    this.drawIsoDiamond(ctx, 0, -h + 2 * scale, 8 * scale, 4 * scale, '#38bdf8', '#e0f2fe');
    this.drawIsoBox(ctx, -4 * scale, 5 * scale, 7 * scale, 4 * scale, 3 * scale, ownerColor, darkenColor(ownerColor, 0.3));
  }

  private drawApartmentComplex(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (15 + level * 2) * scale;
    this.drawIsoBox(ctx, -5.5 * scale, 2 * scale, 12 * scale, 10 * scale, h, '#cbd5e1', '#64748b', '#e2e8f0');
    this.drawIsoWindowBands(ctx, -5.5 * scale, 2 * scale, 12 * scale, 10 * scale, h, 4, '#fef08a', '#94a3b8', scale);
    this.drawIsoBox(ctx, 5.5 * scale, 0, 11 * scale, 10 * scale, h - 3 * scale, '#e2e8f0', '#94a3b8', '#f8fafc');
    this.drawIsoWindowBands(ctx, 5.5 * scale, 0, 11 * scale, 10 * scale, h - 3 * scale, 3, '#bae6fd', '#64748b', scale);
  }

  private drawGastronomyBoulevard(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, -5 * scale, 2 * scale, 11 * scale, 10 * scale, 8.5 * scale, '#9a3412', '#7c2d12', '#c2410c');
    this.drawIsoBox(ctx, 5 * scale, 0.5 * scale, 11 * scale, 10 * scale, 7.5 * scale, '#b45309', '#78350f', '#d97706');
    this.drawIsoWindowBands(ctx, -5 * scale, 2 * scale, 11 * scale, 10 * scale, 8.5 * scale, 2, '#fde68a', '#f59e0b', scale);
  }

  private drawCasino(ctx: CanvasRenderingContext2D, scale: number, visualTier: number): void {
    const h = (12 + visualTier * 2.1) * scale;
    this.drawIsoBox(ctx, 0, 2 * scale, 23 * scale, 17 * scale, h, '#4c1d95', '#2e1065', '#6d28d9');
    this.drawIsoWindowBands(ctx, 0, 2 * scale, 23 * scale, 17 * scale, h, 2, '#fde047', '#f472b6', scale);
    this.drawIsoCylinder(ctx, 0, -h + 2 * scale, 6.5 * scale, 3.2 * scale, 3.5 * scale, '#f59e0b', '#b45309', '#fde047');
  }

  private drawJewelryBoutique(
    ctx: CanvasRenderingContext2D,
    scale: number,
    level: number,
    isLuxury: boolean,
    ownerColor: string
  ): void {
    const h = (12 + level * 1.4) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 18 * scale, 14 * scale, h, '#1e293b', '#0f172a', isLuxury ? '#fde047' : '#e2e8f0');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 18 * scale, 14 * scale, h, 2, '#fef08a', '#38bdf8', scale);
    this.drawIsoDiamond(ctx, 0, -h - 3 * scale, 4.2 * scale, 2.2 * scale, isLuxury ? '#7dd3fc' : '#fde047', ownerColor);
  }

  private drawAmusementParkBase(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, -6 * scale, 3 * scale, 13 * scale, 10 * scale, 6.5 * scale, '#be185d', '#831843', '#f472b6');
  }

  private drawCulturalCenter(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (10 + level * 0.9) * scale;
    this.drawIsoBox(ctx, 0, 2 * scale, 23 * scale, 17 * scale, h, '#475569', '#334155', '#64748b');
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(0, -h + 1 * scale, 8 * scale, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
  }

  private drawMarinaPromenade(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    this.drawIsoBasin(ctx, 0, 3 * scale, 24 * scale, 15 * scale, '#cbd5e1', '#0284c7', scale);
    this.drawIsoBox(ctx, -5 * scale, 1 * scale, 10 * scale, 8 * scale, 6 * scale, '#f8fafc', '#cbd5e1', ownerColor);
    ctx.fillStyle = '#f8fafc';
    for (const dx of [3, 9]) {
      ctx.beginPath();
      ctx.moveTo(dx * scale, -2 * scale);
      ctx.lineTo((dx + 1.5) * scale, -14 * scale);
      ctx.lineTo((dx + 5) * scale, -2 * scale);
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawArenaStadium(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    this.drawIsoCylinder(ctx, 0, 2 * scale, 15 * scale, 8.5 * scale, 7.5 * scale, '#64748b', '#334155', '#94a3b8');
    ctx.fillStyle = '#15803d';
    ctx.beginPath();
    ctx.ellipse(0, -5.5 * scale, 10 * scale, 5.2 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 1.4 * scale;
    ctx.beginPath();
    ctx.ellipse(0, -6.2 * scale, 14.5 * scale, 8 * scale, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawConventionCenter(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (11 + level * 0.9) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 26 * scale, 18 * scale, h, '#475569', '#334155', '#94a3b8');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 26 * scale, 18 * scale, h, 2, '#bae6fd', '#38bdf8', scale, 0.08);
    this.drawIsoDiamond(ctx, 0, -h + 1 * scale, 9 * scale, 4.5 * scale, '#e2e8f0', ownerColor);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // EDUKACJA, USŁUGI, LOGISTYKA, SŁUŻBY I ODPADY
  // ═══════════════════════════════════════════════════════════════════════════

  private drawHighSchool(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, 0, 1.5 * scale, 22 * scale, 15 * scale, 11 * scale, '#9a3412', '#7c2d12', '#b45309');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 22 * scale, 15 * scale, 11 * scale, 2, '#fef08a', '#fed7aa', scale);
    this.drawIsoBox(ctx, 0, -9 * scale, 7 * scale, 6 * scale, 6 * scale, '#e2e8f0', '#94a3b8', '#38bdf8');
  }

  private drawUniversity(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (13 + level) * scale;
    this.drawIsoBox(ctx, -2 * scale, 2 * scale, 23 * scale, 16 * scale, h, '#cbd5e1', '#64748b', '#e2e8f0');
    this.drawIsoWindowBands(ctx, -2 * scale, 2 * scale, 23 * scale, 16 * scale, h, 3, '#38bdf8', '#0284c7', scale);
    this.drawIsoCylinder(ctx, 4 * scale, -h + 2 * scale, 4.2 * scale, 2.1 * scale, 6 * scale, '#0d9488', '#0f766e', ownerColor);
  }

  private drawRdLab(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (13 + level) * scale;
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 19 * scale, 15 * scale, h, '#f8fafc', '#94a3b8', '#ffffff');
    this.drawIsoWindowBands(ctx, -2 * scale, 1.5 * scale, 19 * scale, 15 * scale, h, 2, '#22d3ee', '#0284c7', scale);
    this.drawIsoCylinder(ctx, 6 * scale, -h + 1 * scale, 4 * scale, 2 * scale, 4 * scale, '#38bdf8', '#0369a1', ownerColor);
  }

  private drawDataCenter(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (13 + level * 1.1) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 23 * scale, 17 * scale, h, '#0f172a', '#020617', '#1e293b');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 23 * scale, 17 * scale, h, 3, '#22d3ee', '#0e7490', scale, 0.1);
    for (const ax of [-5, 1, 6]) {
      this.drawIsoBox(ctx, ax * scale, -h + 1 * scale, 4 * scale, 4 * scale, 2.2 * scale, '#64748b', '#334155', ownerColor);
    }
  }

  private drawLawFirm(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (13 + level * 1.2) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 19 * scale, 14 * scale, h, '#e2e8f0', '#94a3b8', '#f8fafc');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 19 * scale, 14 * scale, h, 3, '#334155', '#1e293b', scale);
  }

  private drawPrAgency(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (13 + level * 1.2) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 18 * scale, 14 * scale, h, '#6d28d9', '#4c1d95', '#8b5cf6');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 18 * scale, 14 * scale, h, 3, '#e9d5ff', ownerColor, scale);
  }

  private drawMediaAgency(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (14 + level * 1.3) * scale;
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 19 * scale, 14 * scale, h, '#334155', '#1e293b', '#475569');
    this.drawIsoWindowBands(ctx, -2 * scale, 1.5 * scale, 19 * scale, 14 * scale, h, 3, '#f472b6', '#38bdf8', scale);
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 1.4 * scale;
    ctx.beginPath();
    ctx.moveTo(4 * scale, -h);
    ctx.lineTo(4 * scale, -h - 14 * scale);
    ctx.stroke();
  }

  private drawInfluenceHall(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (14 + level * 1.3) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 21 * scale, 16 * scale, h, '#475569', '#334155', '#94a3b8');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 21 * scale, 16 * scale, h, 3, '#e2e8f0', '#94a3b8', scale);
    this.drawIsoDiamond(ctx, 0, -h + 1 * scale, 6 * scale, 3 * scale, ownerColor);
  }

  private drawChurchFoundation(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, 0, 1.5 * scale, 17 * scale, 13 * scale, 13 * scale, '#e2e8f0', '#94a3b8', '#f8fafc');
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(-3 * scale, -12 * scale);
    ctx.lineTo(0, -28 * scale);
    ctx.lineTo(3 * scale, -12 * scale);
    ctx.closePath();
    ctx.fill();
  }

  private drawWarehouse(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (9 + level * 0.8) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 25 * scale, 18 * scale, h, '#475569', '#334155', '#64748b');
    this.drawSawtoothRoof(ctx, 0, -h + 1.5 * scale, 22 * scale, 3, 2.5 * scale, '#334155', '#94a3b8');
    this.drawIsoWallStrip(ctx, 0, 1.5 * scale, 25 * scale, 18 * scale, 'L', 0.15, 0.4, 0, 4.5 * scale, '#0f172a');
    this.drawIsoWallStrip(ctx, 0, 1.5 * scale, 25 * scale, 18 * scale, 'L', 0.55, 0.8, 0, 4.5 * scale, '#0f172a');
  }

  private drawColdStorage(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (10 + level * 0.9) * scale;
    this.drawIsoCylinder(ctx, -8 * scale, 1.5 * scale, 2.5 * scale, 1.3 * scale, h + 3 * scale, '#e0f2fe', '#7dd3fc', '#f8fafc');
    this.drawIsoBox(ctx, 1.5 * scale, 1.5 * scale, 20 * scale, 15 * scale, h, '#cbd5e1', '#64748b', '#e0f2fe');
    this.drawIsoWallStrip(ctx, 1.5 * scale, 1.5 * scale, 20 * scale, 15 * scale, 'L', 0.2, 0.8, 5 * scale, 7 * scale, '#0284c7');
  }

  private drawBusDepot(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (8 + level * 0.8) * scale;
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 22 * scale, 14 * scale, h, '#0284c7', '#0369a1', '#38bdf8');
    this.drawIsoWallStrip(ctx, -2 * scale, 1.5 * scale, 22 * scale, 14 * scale, 'L', 0.15, 0.85, 4.5 * scale, 6.2 * scale, '#facc15');
  }

  private drawMetroStation(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, 0, 1.5 * scale, 20 * scale, 14 * scale, 6 * scale, '#1e293b', '#0f172a', '#334155');
    this.drawIsoBox(ctx, 0, -4 * scale, 11 * scale, 8 * scale, 6 * scale, '#38bdf8', '#0284c7', '#7dd3fc');
  }

  private drawTrainStation(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (10 + level * 0.8) * scale;
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 24 * scale, 15 * scale, h, '#7c2d12', '#431407', '#9a3412');
    this.drawIsoWindowBands(ctx, -2 * scale, 1.5 * scale, 24 * scale, 15 * scale, h, 2, '#fef08a', '#fed7aa', scale);
    this.drawIsoBox(ctx, 7.5 * scale, 0, 6 * scale, 5 * scale, h + 7 * scale, '#9a3412', '#7c2d12', '#f59e0b');
  }

  private drawCargoPort(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    this.drawIsoBox(ctx, -2 * scale, 2 * scale, 26 * scale, 18 * scale, 5.5 * scale, '#475569', '#334155', '#64748b');
    this.drawIsoBox(ctx, -6 * scale, -3.5 * scale, 7 * scale, 5 * scale, 4 * scale, '#dc2626', '#991b1b');
    this.drawIsoBox(ctx, 1 * scale, -3.5 * scale, 7 * scale, 5 * scale, 4 * scale, '#0284c7', '#075985');
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 1.6 * scale;
    ctx.beginPath();
    ctx.moveTo(6 * scale, 0);
    ctx.lineTo(6 * scale, -22 * scale);
    ctx.lineTo(-4 * scale, -22 * scale);
    ctx.stroke();
  }

  private drawCargoAirport(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    this.drawIsoDiamond(ctx, 0, 2 * scale, 16 * scale, 8 * scale, '#1e293b', '#475569');
    this.drawIsoBox(ctx, -6 * scale, -1 * scale, 13 * scale, 9 * scale, 7.5 * scale, '#475569', '#334155', '#64748b');
    this.drawIsoCylinder(ctx, 8 * scale, 0, 2 * scale, 1 * scale, 19 * scale, '#cbd5e1', '#64748b', ownerColor);
  }

  private drawPassengerTerminal(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    this.drawIsoBox(ctx, 0, 1.5 * scale, 26 * scale, 17 * scale, 9 * scale, '#e2e8f0', '#94a3b8', '#38bdf8');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 26 * scale, 17 * scale, 9 * scale, 2, '#0284c7', '#0369a1', scale);
    this.drawIsoCylinder(ctx, -8 * scale, -2 * scale, 2.2 * scale, 1.1 * scale, 17 * scale, '#f8fafc', '#94a3b8', ownerColor);
  }

  private drawFireStation(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (10 + level) * scale;
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 20 * scale, 15 * scale, h, '#b91c1c', '#7f1d1d', '#dc2626');
    this.drawIsoWallStrip(ctx, -2 * scale, 1.5 * scale, 20 * scale, 15 * scale, 'L', 0.15, 0.42, 0, 4.5 * scale, '#1e293b');
    this.drawIsoWallStrip(ctx, -2 * scale, 1.5 * scale, 20 * scale, 15 * scale, 'L', 0.55, 0.82, 0, 4.5 * scale, '#1e293b');
    this.drawIsoCylinder(ctx, 7 * scale, 0, 2 * scale, 1 * scale, h + 8 * scale, '#ef4444', '#991b1b', '#fca5a5');
  }

  private drawHospital(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (13 + level * 1.2) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 23 * scale, 17 * scale, h, '#f8fafc', '#cbd5e1', '#ffffff');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 23 * scale, 17 * scale, h, 3, '#38bdf8', '#0284c7', scale);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-1.1 * scale, -h - 3 * scale, 2.2 * scale, 6 * scale);
    ctx.fillRect(-3 * scale, -h - 1.1 * scale, 6 * scale, 2.2 * scale);
  }

  private drawPoliceStation(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (12 + level) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 21 * scale, 16 * scale, h, '#1e3a8a', '#172554', '#2563eb');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 21 * scale, 16 * scale, h, 2, '#93c5fd', '#38bdf8', scale);
  }

  private drawHazmatBase(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (11 + level) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 22 * scale, 16 * scale, h, '#ca8a04', '#854d0e', '#eab308');
    this.drawIsoWallStrip(ctx, 0, 1.5 * scale, 22 * scale, 16 * scale, 'L', 0.1, 0.9, h * 0.55, h * 0.72, '#0f172a');
    this.drawIsoCylinder(ctx, 5 * scale, -h + 1 * scale, 3 * scale, 1.5 * scale, 4 * scale, '#a3e635', '#4d7c0f', '#ecfccb');
  }

  private drawMilitaryBase(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (11 + level * 1.1) * scale;
    this.drawIsoBox(ctx, -2 * scale, 2 * scale, 23 * scale, 17 * scale, h, '#3f4d36', '#252f1e', '#526346');
    this.drawIsoWallStrip(ctx, -2 * scale, 2 * scale, 23 * scale, 17 * scale, 'L', 0.3, 0.7, 0, 4.5 * scale, '#0f172a');
    this.drawIsoCylinder(ctx, 7 * scale, 0, 2.2 * scale, 1.1 * scale, h + 7 * scale, '#52525b', '#27272a', '#a3e635');
  }

  private drawIntelligenceCenter(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (13 + level * 1.2) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 21 * scale, 16 * scale, h, '#1e293b', '#090f1a', '#334155');
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 21 * scale, 16 * scale, h, 3, '#38bdf8', '#818cf8', scale);
    this.drawIsoCylinder(ctx, 0, -h + 1 * scale, 4.5 * scale, 2.3 * scale, 4 * scale, '#94a3b8', '#475569', '#38bdf8');
  }

  private drawMissileSilo(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (5.5 + Math.min(3, level * 0.5)) * scale;
    // Zbrojony żelbetowy cokół bunkra + pancerne grodzie
    this.drawIsoBox(ctx, 0, 2 * scale, 24 * scale, 18 * scale, h, '#334155', '#1e293b', '#475569');
    this.drawIsoBox(ctx, 0, -h + 2 * scale, 16 * scale, 12 * scale, 2.2 * scale, '#475569', '#334155', '#64748b');
    // Otwarta studnia startowa (ciemny okrąg) + wyłaniająca się rakieta
    ctx.fillStyle = '#090d16';
    ctx.beginPath();
    ctx.ellipse(0, -h - 0.5 * scale, 5.2 * scale, 2.7 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    this.drawIsoCylinder(ctx, 0, -h - 0.8 * scale, 2.2 * scale, 1.1 * scale, 12 * scale, '#e2e8f0', '#94a3b8', '#ef4444');
    // Ostra głowica stożkowa
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.moveTo(-2.2 * scale, -h - 12.8 * scale);
    ctx.lineTo(0, -h - 17.5 * scale);
    ctx.lineTo(2.2 * scale, -h - 12.8 * scale);
    ctx.closePath();
    ctx.fill();
    // Pasek taktyczny i wieżyczka telemetryczna
    this.drawIsoBox(ctx, -8 * scale, -h + 2 * scale, 4 * scale, 3 * scale, 7 * scale, '#1e293b', '#0f172a', ownerColor);
  }

  private drawAntiMissileShield(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (7 + Math.min(3, level * 0.6)) * scale;
    // Okrągła baza radarowo-energetyczna
    this.drawIsoBox(ctx, 0, 2 * scale, 22 * scale, 16 * scale, h, '#1e293b', '#0f172a', '#334155');
    // Boczne wyrzutnie pocisków przechwytujących
    this.drawIsoBox(ctx, -6 * scale, -h + 2 * scale, 6 * scale, 4.5 * scale, 5.5 * scale, '#38bdf8', '#0284c7', '#bae6fd');
    this.drawIsoBox(ctx, 6 * scale, -h + 2 * scale, 6 * scale, 4.5 * scale, 5.5 * scale, '#38bdf8', '#0284c7', '#bae6fd');
    // Kopuła radaru fazowanego Aegis
    this.drawIsoCylinder(ctx, 0, -h, 4.6 * scale, 2.4 * scale, 5.5 * scale, '#e0f2fe', '#0284c7', ownerColor);
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(0, -h - 5.5 * scale, 3.6 * scale, Math.PI, 0);
    ctx.fill();
  }

  private drawGiantFoundry(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (14 + Math.min(4, level * 0.7)) * scale;
    // Potężny cokół odlewniczy + dwie monumentalne hale konwertorowe
    this.drawIsoBox(ctx, -4 * scale, 2 * scale, 18 * scale, 15 * scale, h, '#9a3412', '#7c2d12', '#c2410c');
    this.drawIsoBox(ctx, 6 * scale, 1 * scale, 13 * scale, 12 * scale, h * 0.78, '#78350f', '#451a03', '#ea580c');
    // Wielkie kominy przemysłowe + złota korona właściciela
    this.drawIsoCylinder(ctx, -6 * scale, -h + 2 * scale, 2.8 * scale, 1.4 * scale, 10 * scale, '#cbd5e1', '#64748b', '#f97316');
    this.drawIsoCylinder(ctx, 0, -h + 1 * scale, 2.6 * scale, 1.3 * scale, 11 * scale, '#cbd5e1', '#64748b', '#fb923c');
    this.drawIsoBox(ctx, 5 * scale, -h * 0.78 + 1 * scale, 8 * scale, 4 * scale, 3 * scale, '#f59e0b', '#b45309', ownerColor);
  }

  private drawGiantUtilityCore(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (11 + Math.min(4, level * 0.6)) * scale;
    // Platforma hydro-energetyczna + zbiorniki odwróconej osmozy
    this.drawIsoBox(ctx, 0, 2 * scale, 24 * scale, 16 * scale, h * 0.65, '#0f766e', '#115e59', '#14b8a6');
    this.drawIsoCylinder(ctx, -6 * scale, -h * 0.4, 4.2 * scale, 2.1 * scale, 9 * scale, '#38bdf8', '#0284c7', '#e0f2fe');
    this.drawIsoCylinder(ctx, 6 * scale, -h * 0.4, 4.2 * scale, 2.1 * scale, 9 * scale, '#38bdf8', '#0284c7', '#e0f2fe');
    // Centralna turbina kogeneracyjna ze złotym rdzeniem
    this.drawIsoBox(ctx, 0, -h * 0.65, 9 * scale, 7 * scale, 8 * scale, '#fbbf24', '#d97706', ownerColor);
  }

  private drawGiantConglomerateVault(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (20 + Math.min(6, level * 0.8)) * scale;
    // Bazaltowy postument skarbcowy + złocony wieżowiec holdingu
    this.drawIsoBox(ctx, 0, 2.5 * scale, 24 * scale, 17 * scale, 7 * scale, '#1e293b', '#0f172a', '#475569');
    this.drawIsoBox(ctx, 0, -4 * scale, 15 * scale, 12 * scale, h, '#ca8a04', '#854d0e', '#facc15');
    this.drawIsoBox(ctx, 0, -4 * scale - h, 8 * scale, 6 * scale, 6 * scale, '#fef08a', '#eab308', ownerColor);
  }

  private drawGiantResearchSpire(ctx: CanvasRenderingContext2D, scale: number, level: number, ownerColor: string): void {
    const h = (18 + Math.min(5, level * 0.8)) * scale;
    // Kopuła kwantowa + strzelista iglica badawcza
    this.drawIsoBox(ctx, 0, 2 * scale, 22 * scale, 16 * scale, 6 * scale, '#312e81', '#1e1b4b', '#6366f1');
    this.drawIsoCylinder(ctx, 0, -3 * scale, 5.5 * scale, 2.8 * scale, h, '#818cf8', '#4338ca', '#c7d2fe');
    this.drawIsoCylinder(ctx, 0, -3 * scale - h, 2.2 * scale, 1.1 * scale, 9 * scale, '#fef08a', '#f59e0b', ownerColor);
  }

  private drawSewagePlant(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, -4 * scale, 2 * scale, 14 * scale, 11 * scale, 7 * scale, '#475569', '#334155', '#64748b');
    this.drawIsoCylinder(ctx, 6 * scale, 1 * scale, 4.5 * scale, 2.3 * scale, 5 * scale, '#0d9488', '#115e59', '#5eead4');
  }

  private drawBioSewagePlant(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    this.drawIsoBasin(ctx, -5.5 * scale, 2 * scale, 11 * scale, 8 * scale, '#047857', '#0d9488', scale);
    this.drawIsoBasin(ctx, 4.5 * scale, 2.5 * scale, 10 * scale, 7 * scale, '#047857', '#14b8a6', scale);
    this.drawIsoCylinder(ctx, 6 * scale, -3.5 * scale, 3.6 * scale, 1.8 * scale, (7 + level * 0.7) * scale, '#34d399', '#059669', '#a7f3d0');
  }

  private drawClosedLoopSewagePlant(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (10 + level * 0.9) * scale;
    this.drawIsoBox(ctx, -3 * scale, 2 * scale, 18 * scale, 14 * scale, h, '#0f766e', '#115e59', '#14b8a6');
    this.drawIsoCylinder(ctx, 6.5 * scale, -1 * scale, 3 * scale, 1.5 * scale, h + 5 * scale, '#e0f2fe', '#38bdf8', '#ffffff');
    this.drawIsoCylinder(ctx, -7 * scale, -2 * scale, 2.5 * scale, 1.3 * scale, h + 3 * scale, '#bae6fd', '#0284c7', '#e0f2fe');
  }

  private drawWasteLandfill(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    this.drawIsoBox(ctx, -3 * scale, 2 * scale, 22 * scale, 16 * scale, 3.5 * scale, '#78716c', '#57534e', '#a8a29e');
    this.drawIsoBox(ctx, -4 * scale, -1 * scale, 11 * scale, 8 * scale, Math.min(9, 4 + level * 0.8) * scale, '#a8a29e', '#78716c', '#d6d3d1');
    this.drawIsoBox(ctx, 6 * scale, 0.5 * scale, 9 * scale, 8 * scale, 7.5 * scale, '#94a3b8', '#475569', '#cbd5e1');
  }

  private drawWasteIncinerator(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (10 + level * 0.9) * scale;
    this.drawIsoBox(ctx, -2 * scale, 1.5 * scale, 19 * scale, 14 * scale, h, '#78350f', '#451a03', '#9a3412');
    this.drawIsoWallStrip(ctx, -2 * scale, 1.5 * scale, 19 * scale, 14 * scale, 'L', 0.25, 0.65, 3 * scale, 5 * scale, '#f97316');
    this.drawIsoCylinder(ctx, 5 * scale, -1 * scale, 2.2 * scale, 1.1 * scale, h + 10 * scale, '#57534e', '#292524', '#ef4444');
  }

  private drawRecyclingPlant(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (10 + level * 0.9) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 21 * scale, 15 * scale, h, '#15803d', '#166534', '#22c55e');
    this.drawSawtoothRoof(ctx, 0, -h + 1.5 * scale, 18 * scale, 3, 2.8 * scale, '#166534', '#bbf7d0');
    this.drawIsoCylinder(ctx, -7 * scale, 2 * scale, 2.8 * scale, 1.4 * scale, 5 * scale, '#4ade80', '#16a34a', '#bbf7d0');
  }

  private drawPlasmaGasificationPlant(ctx: CanvasRenderingContext2D, scale: number, level: number): void {
    const h = (13 + level) * scale;
    this.drawIsoBox(ctx, 0, 2 * scale, 22 * scale, 16 * scale, 9 * scale, '#1e293b', '#0f172a', '#334155');
    this.drawIsoCylinder(ctx, -5 * scale, -3 * scale, 3 * scale, 1.5 * scale, h, '#475569', '#1e293b', '#38bdf8');
    this.drawIsoCylinder(ctx, 5 * scale, -3 * scale, 3 * scale, 1.5 * scale, h, '#475569', '#1e293b', '#c084fc');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PARKI, MONUMENTY I WIEŻA SEZONU 1
  // ═══════════════════════════════════════════════════════════════════════════

  private drawCityPark(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, 0, 2 * scale, 24 * scale, 17 * scale, 2.2 * scale, '#15803d', '#14532d', '#22c55e');
    this.drawIsoBasin(ctx, 0, -0.5 * scale, 9 * scale, 6 * scale, '#cbd5e1', '#38bdf8', scale);
    for (const [tx, ty] of [
      [-8, -2],
      [8, -2],
      [-5, 3],
      [6, 3],
    ]) {
      ctx.fillStyle = '#166534';
      ctx.beginPath();
      ctx.arc(tx * scale, (ty - 4) * scale, 3.2 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawMonumentFountain(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBasin(ctx, 0, 2 * scale, 24 * scale, 17 * scale, '#94a3b8', '#0284c7', scale);
    this.drawIsoCylinder(ctx, 0, 0, 3 * scale, 1.5 * scale, 9 * scale, '#e2e8f0', '#94a3b8', '#7dd3fc');
  }

  private drawMonumentObelisk(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, 0, 2 * scale, 22 * scale, 16 * scale, 2.5 * scale, '#334155', '#0f172a', '#475569');
    this.drawIsoBox(ctx, 0, 0, 8 * scale, 6 * scale, 5 * scale, '#cbd5e1', '#64748b');
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(-2.8 * scale, -5 * scale);
    ctx.lineTo(0, -24 * scale);
    ctx.lineTo(2.8 * scale, -5 * scale);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(-1.5 * scale, -18 * scale);
    ctx.lineTo(0, -25 * scale);
    ctx.lineTo(1.5 * scale, -18 * scale);
    ctx.closePath();
    ctx.fill();
  }

  private drawMonumentHelipad(ctx: CanvasRenderingContext2D, scale: number, ownerColor: string): void {
    this.drawIsoBox(ctx, 0, 2 * scale, 25 * scale, 18 * scale, 2.8 * scale, '#1e293b', '#0f172a', '#334155');
    this.drawIsoDiamond(ctx, 0, -1 * scale, 8.5 * scale, 4.2 * scale, '#0f172a', '#fbbf24');
    ctx.fillStyle = ownerColor;
    ctx.fillRect(4.5 * scale, -5 * scale, 6 * scale, 2 * scale);
  }

  private drawMonumentFounder(ctx: CanvasRenderingContext2D, scale: number): void {
    this.drawIsoBox(ctx, 0, 2 * scale, 24 * scale, 17 * scale, 2.4 * scale, '#15803d', '#14532d', '#22c55e');
    this.drawIsoBox(ctx, 0, 0, 10 * scale, 8 * scale, 6 * scale, '#475569', '#1e293b');
    this.drawIsoCylinder(ctx, 0, -6 * scale, 2.4 * scale, 1.2 * scale, 11 * scale, '#fbbf24', '#b45309', '#fde047');
  }

  private drawSeason1DominionSpire(
    ctx: CanvasRenderingContext2D,
    scale: number,
    ownerColor: string
  ): void {
    this.drawIsoBox(ctx, 0, 2 * scale, 24 * scale, 18 * scale, 3 * scale, '#1e293b', '#0f172a');
    this.drawIsoBox(ctx, 0, 0, 17 * scale, 13 * scale, 17 * scale, '#1e3a5f', '#091b34');
    this.drawIsoWindowBands(ctx, 0, 0, 17 * scale, 13 * scale, 17 * scale, 4, '#38bdf8', '#0284c7', scale);
    this.drawIsoBox(ctx, 0, -17 * scale, 11 * scale, 8 * scale, 13 * scale, '#d97706', '#78350f', '#fde047');
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 1.4 * scale;
    ctx.beginPath();
    ctx.moveTo(0, -30 * scale);
    ctx.lineTo(0, -41 * scale);
    ctx.stroke();
  }

  private drawGenericFacility(
    ctx: CanvasRenderingContext2D,
    scale: number,
    pal: BuildingPalette,
    level: number
  ): void {
    const h = (12 + level * 1.4) * scale;
    this.drawIsoBox(ctx, 0, 1.5 * scale, 21 * scale, 15 * scale, h, pal.left, pal.right, pal.roof);
    this.drawIsoWindowBands(ctx, 0, 1.5 * scale, 21 * scale, 15 * scale, h, 3, '#bae6fd', '#38bdf8', scale);
  }

  private drawVisualTierDetails(
    ctx: CanvasRenderingContext2D,
    scale: number,
    visualTier: number,
    building: Building,
    ownerColor: string
  ): void {
    // Subtelne architektoniczne oznaczenie poziomu ulepszeń na bryle (zero neonowych pudełek)
    if (visualTier >= 2) {
      ctx.strokeStyle = ownerColor;
      ctx.lineWidth = 1.1 * scale;
      ctx.beginPath();
      ctx.moveTo(-9 * scale, -14 * scale);
      ctx.lineTo(-9 * scale, -24 * scale);
      ctx.stroke();
      ctx.fillStyle = '#e0f2fe';
      ctx.beginPath();
      ctx.arc(-9 * scale, -24.5 * scale, 1.2 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    const hasHeli =
      hasBuildingTechDone(building, (t) => Boolean(t.effects.helicopterDispatch)) ||
      visualTier >= 3;
    if (hasHeli && (building.category === 'safety' || building.type === 'militaryBase')) {
      this.drawIsoDiamond(ctx, -5 * scale, -19 * scale, 4.5 * scale, 2.2 * scale, '#0f172a', '#fbbf24');
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // LEKKIE ANIMACJE NA ŻYWO (60 FPS OVERLAYS)
  // ═══════════════════════════════════════════════════════════════════════════

  private drawDynamicOverlays(
    ctx: CanvasRenderingContext2D,
    scale: number,
    building: Building,
    level: number,
    visualTier: number,
    _ownerColor: string
  ): void {
    switch (building.type) {
      case 'oilWell': {
        const rock = Math.sin(this.frameCount * 0.09) * 3 * scale;
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.6 * scale;
        ctx.beginPath();
        ctx.moveTo(-1 * scale, -10 * scale + rock);
        ctx.lineTo(11 * scale, -14 * scale - rock);
        ctx.stroke();
        break;
      }
      case 'windFarm':
      case 'renewableFarm': {
        const rx = building.type === 'renewableFarm' ? 6 * scale : 0;
        const topY = building.type === 'renewableFarm' ? -(22 + level * 1.3) * scale : -(24 + level * 1.5) * scale;
        const angle = this.frameCount * 0.06;
        ctx.save();
        ctx.translate(rx, topY);
        ctx.rotate(angle);
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.35 * scale;
        for (let b = 0; b < 3; b++) {
          const a = (b * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * 10.5 * scale, Math.sin(a) * 10.5 * scale);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }
      case 'amusementPark': {
        const cx = 4.5 * scale;
        const cy = -18 * scale;
        const r = 10.5 * scale;
        ctx.strokeStyle = '#f472b6';
        ctx.lineWidth = 1.35 * scale;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 0.8 * scale;
        for (let i = 0; i < 6; i++) {
          const a = this.frameCount * 0.03 + (i * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          ctx.stroke();
        }
        break;
      }
      case 'coalPowerPlant':
        this.drawSmoke(ctx, -4 * scale, -(24 + level * 1.3) * scale, scale * 0.75);
        this.drawSmoke(ctx, 5 * scale, -(24 + level * 1.3) * scale, scale * 0.75);
        break;
      case 'steelMill':
        this.drawSmoke(ctx, -8 * scale, -(24 + level * 1.2) * scale, scale * 0.85);
        break;
      case 'oilRefinery':
        this.drawSmoke(ctx, 3.5 * scale, -(19 + level * 0.9) * scale, scale * 0.65);
        break;
      case 'wasteIncinerator':
        this.drawSmoke(ctx, 5 * scale, -(20 + level * 0.9) * scale, scale * 0.9);
        break;
      case 'nuclearPowerPlant':
        this.drawSteam(ctx, -1 * scale, -(18 + level * 1.4) * scale, scale * 0.85);
        this.drawSteam(ctx, 8 * scale, -(18 + level * 1.4) * scale, scale * 0.85);
        break;
      case 'geothermalPlant':
        this.drawSteam(ctx, 7.5 * scale, -(16 + level) * scale, scale * 0.7);
        break;
      case 'desalinationPlant':
        this.drawSteam(ctx, 6 * scale, -(16 + level * 0.8) * scale, scale * 0.65);
        break;
      case 'fusionReactor': {
        const pulse = 0.55 + Math.sin(this.frameCount * 0.14) * 0.35;
        ctx.fillStyle = `rgba(125, 211, 252, ${pulse})`;
        ctx.beginPath();
        ctx.ellipse(0, -(11 + level * 0.7) * scale, 4.5 * scale, 2.2 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'plasmaGasificationPlant': {
        const pulse = Math.floor(this.frameCount / 5) % 2 === 0;
        ctx.strokeStyle = pulse ? '#38bdf8' : '#c084fc';
        ctx.lineWidth = 1.6 * scale;
        ctx.beginPath();
        ctx.moveTo(-5 * scale, -(14 + level) * scale);
        ctx.lineTo(5 * scale, -(14 + level) * scale);
        ctx.stroke();
        break;
      }
      case 'missileSilo': {
        const blink = Math.floor(this.frameCount / 16) % 2 === 0;
        ctx.fillStyle = blink ? '#ef4444' : '#7f1d1d';
        ctx.beginPath();
        ctx.arc(-8 * scale, -(12 + Math.min(3, level * 0.5)) * scale, 1.4 * scale, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'antiMissileShield': {
        const sweepAngle = (this.frameCount * 0.08) % (Math.PI * 2);
        const cx = 0;
        const cy = -(11 + Math.min(3, level * 0.6)) * scale;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
        ctx.lineWidth = 1.4 * scale;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(sweepAngle) * 6.5 * scale, cy + Math.sin(sweepAngle) * 3.5 * scale);
        ctx.stroke();
        break;
      }
      default:
        break;
    }

    if (visualTier >= 4) {
      const aura = 0.45 + Math.sin(this.frameCount * 0.12) * 0.25;
      ctx.strokeStyle = `rgba(250, 204, 21, ${aura})`;
      ctx.lineWidth = 1.3 * scale;
      ctx.beginPath();
      ctx.ellipse(0, 1.5 * scale, 19 * scale, 9.5 * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawSmoke(ctx: CanvasRenderingContext2D, x: number, topY: number, scale: number): void {
    for (let i = 0; i < 3; i++) {
      const age = ((this.frameCount * 0.4 + i * 18) % 54) / 54;
      const sy = topY - age * 16 * scale;
      const sx = x + Math.sin(this.frameCount * 0.03 + i) * 2.2 * scale;
      ctx.fillStyle = `rgba(148,163,184,${0.32 * (1 - age)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, (1.1 + age * 3.1) * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawSteam(ctx: CanvasRenderingContext2D, x: number, topY: number, scale: number): void {
    for (let i = 0; i < 3; i++) {
      const age = ((this.frameCount * 0.32 + i * 16) % 48) / 48;
      const sy = topY - age * 19 * scale;
      const sx = x + Math.sin(this.frameCount * 0.02 + i * 2) * 3 * scale;
      ctx.fillStyle = `rgba(226,232,240,${0.26 * (1 - age)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, (1.8 + age * 3.8) * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawSelectionGlow(ctx: CanvasRenderingContext2D, tileW: number, tileH: number): void {
    const pulse = Math.sin(this.frameCount * 0.08) * 0.25 + 0.75;
    ctx.strokeStyle = `rgba(245, 158, 11, ${pulse})`;
    ctx.lineWidth = 2.2;
    const hw = tileW * 0.44;
    const hh = tileH * 0.44;
    ctx.beginPath();
    ctx.moveTo(0, -hh);
    ctx.lineTo(hw, 0);
    ctx.lineTo(0, hh);
    ctx.lineTo(-hw, 0);
    ctx.closePath();
    ctx.stroke();
  }

  private drawUpgradeScaffolding(ctx: CanvasRenderingContext2D, scale: number): void {
    const pulse = 0.55 + Math.sin(this.frameCount * 0.14) * 0.35;
    ctx.strokeStyle = `rgba(56, 189, 248, ${pulse})`;
    ctx.lineWidth = 1.3 * scale;
    ctx.setLineDash([2.5 * scale, 2 * scale]);
    ctx.strokeRect(-14 * scale, -26 * scale, 28 * scale, 26 * scale);
    ctx.setLineDash([]);
  }

  private drawDamageSmoke(ctx: CanvasRenderingContext2D, scale: number): void {
    for (let i = 0; i < 2; i++) {
      const age = ((this.frameCount * 0.6 + i * 24) % 48) / 48;
      const sy = -18 * scale - age * 14 * scale;
      const sx = Math.sin(this.frameCount * 0.05 + i) * 3 * scale;
      ctx.fillStyle = `rgba(60, 60, 70, ${0.45 * (1 - age)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, (2 + age * 3) * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawFireHazard(ctx: CanvasRenderingContext2D, scale: number): void {
    for (let i = 0; i < 4; i++) {
      const wobble = Math.sin(this.frameCount * 0.25 + i * 1.7) * 3 * scale;
      const fx = (-6 + i * 4) * scale + wobble * 0.4;
      const fh = (10 + ((this.frameCount + i * 7) % 6)) * scale;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(249, 115, 22, 0.88)' : 'rgba(239, 68, 68, 0.9)';
      ctx.beginPath();
      ctx.moveTo(fx - 3.5 * scale, -4 * scale);
      ctx.lineTo(fx + wobble * 0.3, -4 * scale - fh);
      ctx.lineTo(fx + 3.5 * scale, -4 * scale);
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawRobberyAlert(ctx: CanvasRenderingContext2D, scale: number): void {
    const flash = Math.floor(this.frameCount / 7) % 2 === 0;
    ctx.strokeStyle = flash ? 'rgba(239, 68, 68, 0.85)' : 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 2.2 * scale;
    ctx.beginPath();
    ctx.ellipse(0, -6 * scale, 17 * scale, 9 * scale, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawHazmatAura(ctx: CanvasRenderingContext2D, scale: number): void {
    const pulse = 0.45 + Math.sin(this.frameCount * 0.14) * 0.25;
    ctx.fillStyle = `rgba(163, 230, 53, ${pulse * 0.35})`;
    ctx.beginPath();
    ctx.ellipse(0, -4 * scale, 16 * scale, 9 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(163, 230, 53, ${pulse})`;
    ctx.lineWidth = 1.4 * scale;
    ctx.stroke();
  }

  private drawHazardDestructionBar(ctx: CanvasRenderingContext2D, scale: number, pctRaw: number): void {
    const pct = Math.max(0, Math.min(1, pctRaw / 100));
    const w = 24 * scale;
    const h = 3 * scale;
    const x = -w / 2;
    const y = -28 * scale;
    ctx.fillStyle = 'rgba(11, 15, 23, 0.9)';
    ctx.fillRect(x - 1 * scale, y - 1 * scale, w + 2 * scale, h + 2 * scale);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(x, y, w * pct, h);
  }

  private drawFuelGaugeBar(
    ctx: CanvasRenderingContext2D,
    scale: number,
    building: Building,
    isSel: boolean
  ): void {
    if (building.fuelLevel === undefined) return;
    if (building.fuelLevel >= 70 && !isSel && !building.status.noFuel) return;

    const w = 24 * scale;
    const h = 3.2 * scale;
    const x = -w / 2;
    const y = 9.5 * scale;
    const pct = Math.max(0, Math.min(1, building.fuelLevel / 100));

    ctx.fillStyle = 'rgba(11, 15, 23, 0.92)';
    ctx.fillRect(x - 1 * scale, y - 1 * scale, w + 2 * scale, h + 2 * scale);

    ctx.fillStyle =
      building.fuelLevel >= 60 ? '#10b981' : building.fuelLevel >= 25 ? '#f59e0b' : '#ef4444';
    if (pct > 0) {
      ctx.fillRect(x, y, w * pct, h);
    }

    ctx.strokeStyle = building.status.noFuel ? '#ef4444' : '#334155';
    ctx.lineWidth = Math.max(0.8, 0.9 * scale);
    ctx.strokeRect(x - 1 * scale, y - 1 * scale, w + 2 * scale, h + 2 * scale);
  }

  private drawOwnerAndLevelBadge(
    ctx: CanvasRenderingContext2D,
    scale: number,
    level: number,
    ownerColor: string
  ): void {
    if (scale < 0.45) return;
    const label = level <= 0 ? '✕' : level >= 1 && level <= 10 ? ROMAN[level - 1] : String(level);
    const x = 13 * scale;
    const y = -3 * scale;

    ctx.fillStyle = 'rgba(11, 15, 23, 0.88)';
    ctx.beginPath();
    ctx.roundRect(x - 7 * scale, y - 4 * scale, 14 * scale, 8 * scale, 3 * scale);
    ctx.fill();
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 1 * scale;
    ctx.stroke();

    ctx.fillStyle = level <= 0 ? '#fca5a5' : '#f8fafc';
    ctx.font = `700 ${Math.max(6, Math.round(5 * scale))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + 0.3 * scale);
  }

  private drawStatusIcons(ctx: CanvasRenderingContext2D, scale: number, building: Building): void {
    const noRoad =
      !building.destroyedRuins &&
      building.type !== 'corporateHQ' &&
      building.type !== 'cityPark' &&
      building.type !== 'monumentFountain' &&
      building.type !== 'monumentObelisk' &&
      building.type !== 'monumentHelipad' &&
      building.type !== 'monumentFounder' &&
      building.type !== 'season1DominionSpire' &&
      (building.status.noRoadLink || building.logisticsMode === 'isolated');

    const icons: string[] = [];
    if (building.status.onFire || building.activeHazard?.kind === 'fire') icons.push('🔥');
    if (building.status.robberyActive || building.activeHazard?.kind === 'robbery') icons.push('🚨');
    if (building.status.onStrike) icons.push('✊');
    if (
      building.status.hazmatIncident ||
      (building.activeHazard &&
        building.activeHazard.kind !== 'fire' &&
        building.activeHazard.kind !== 'robbery')
    ) {
      icons.push('☣️');
    }
    if (building.status.missingInputs) icons.push('⛔');
    if (building.status.noFuel) icons.push('⛽');
    if (building.status.sewageCrisis) icons.push('🚰');
    if (building.status.wasteCrisis) icons.push('🗑️');
    if (building.status.disasterStruck) icons.push('🌪️');
    if (building.status.breakdown) icons.push('⚠️');
    if (building.status.noPower) icons.push('⚡');
    if (building.status.noWater || building.status.droughtHit) icons.push('💧');
    if (building.status.storageFull) icons.push('📦');
    if (building.status.upgradeActive) icons.push('✨');
    if (building.status.boycotted) icons.push('📢');

    if (noRoad) {
      const pulseWave = 0.5 + 0.5 * Math.sin(this.frameCount * 0.22);
      const badgeY = -36 * scale - pulseWave * 1.6 * scale;
      const radius = (6.8 + pulseWave * 1.1) * scale;

      ctx.save();
      ctx.beginPath();
      ctx.arc(0, badgeY, radius + 2.2 * scale, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(239, 68, 68, ${(0.22 + pulseWave * 0.25).toFixed(2)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, badgeY, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#7f1d1d';
      ctx.fill();
      ctx.strokeStyle = pulseWave > 0.5 ? '#fca5a5' : '#ef4444';
      ctx.lineWidth = 1.6 * scale;
      ctx.stroke();

      ctx.font = `${Math.max(7, Math.round(7 * scale))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🛣️', 0, badgeY + 0.4 * scale);

      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.1 * scale;
      ctx.beginPath();
      ctx.moveTo(-radius * 0.62, badgeY + radius * 0.62);
      ctx.lineTo(radius * 0.62, badgeY - radius * 0.62);
      ctx.stroke();

      ctx.fillStyle = '#fef2f2';
      ctx.font = `900 ${Math.max(6, Math.round(6 * scale))}px sans-serif`;
      ctx.fillText('!', radius * 0.72, badgeY - radius * 0.72);
      ctx.restore();
    }

    if (icons.length === 0) return;

    const bounce = Math.sin(this.frameCount * 0.1) * 1.4 * scale;
    const y = (noRoad ? -48 : -34) * scale + bounce;
    const spacing = 8 * scale;
    const startX = -((icons.length - 1) * spacing) / 2;

    ctx.font = `${Math.max(8, Math.round(7.5 * scale))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < icons.length; i++) {
      ctx.fillText(icons[i], startX + i * spacing, y);
    }
  }
}
