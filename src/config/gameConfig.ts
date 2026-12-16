import type {
  BuildingCategory,
  CorporationLevel,
  DifficultyPreset,
  EmergencyServiceKind,
  GameMode,
  GovernmentKind,
  MapHeatmapMode,
  MutatorFlags,
  ScenarioId,
  TerrainType,
  TollRate,
} from '../engine/types';

// ─── Configurable Game Title (Single Source of Truth) ─────────────────────────

export const CURRENT_SAVE_SCHEMA_VERSION = 3;
export const APP_VERSION_LABEL = 'v1.5 Open Beta';
export const CONTACT_EMAIL = 'marketdominion@o2.pl';
export const CONTACT_MAILTO_URL = `mailto:${CONTACT_EMAIL}?subject=Market%20Dominion%20-%20Contact`;
export const BUG_REPORT_MAILTO_URL = `mailto:${CONTACT_EMAIL}?subject=Market%20Dominion%20-%20Bug%20Report`;

export function isRanked1hMode(mode?: GameMode): boolean {
  return mode === 'ranked_1h_autarky';
}

export function isClosedEconomyMode(mode?: GameMode): boolean {
  return mode === 'mp_fast' || mode === 'mp_long' || mode === 'ranked_1h_autarky';
}

export const GAME_CONFIG = {
  title: 'Market Dominion',
  subtitle: 'Symulator Imperium Biznesowego & Giełdy Surowców',
  version: '1.5.0-beta',
  startingCash: 5_000_000,
  challengeDurationSeconds: 3600,
  mpFastDurationSeconds: 3600,
  defaultMapSize: 24,
  tickIntervalMs: 1000,
  ticksPerGameMonth: 30,
  maxMpLoans: 3,
  maxPlayers: 8,
  baseTaxRateCIT: 0.19,
  vatExciseRate: 0.08,
  propertyTaxPerPlotPerTick: 45,
  playerRoadCost: 18_000,
  highwayCost: 68_000,
  bridgeCost: 85_000,
  highwayInputs: {} as Record<string, number>,
  areaSurveyMultiplier: 2.3,
  baseWagePerWorkerPerTick: 18,
  baseZUSRate: 0.2048,
  baseElectricityMarketPrice: 12,
  baseWaterMarketPrice: 5,
  baseTransportCostPerTile: 3.5,
  surveyCost: 8_500,
  baseLoanInterestRate: 0.068,
  monopolyVictoryShare: 75,
  theme: {
    bgPrimary: '#0b0f17',
    bgSecondary: '#111827',
    bgCard: '#151c28',
    border: '#243044',
    emerald: '#10b981',
    crimson: '#f43f5e',
    gold: '#f59e0b',
    sky: '#38bdf8',
  },
} as const;

export const GAME_TITLE = GAME_CONFIG.title;

export const DOMINATION_THRESHOLD_OPTIONS = [65, 70, 75, 80, 85, 90, 95] as const;
export const DEFAULT_DOMINATION_THRESHOLD = 75;

export const DEFAULT_BILLIONAIRE_TARGET = 1_000_000_000;

export interface BillionaireTargetOption {
  value: number;
  plLabel: string;
  enLabel: string;
  timeHintPl: string;
  timeHintEn: string;
}

export const BILLIONAIRE_TARGET_OPTIONS: readonly BillionaireTargetOption[] = [
  {
    value: 100_000_000,
    plLabel: '100 mln zł',
    enLabel: '$100M',
    timeHintPl: '~20–35 min (szybka partia)',
    timeHintEn: '~20–35 min (fast match)',
  },
  {
    value: 250_000_000,
    plLabel: '250 mln zł',
    enLabel: '$250M',
    timeHintPl: '~35–55 min (zbalansowana)',
    timeHintEn: '~35–55 min (balanced)',
  },
  {
    value: 500_000_000,
    plLabel: '500 mln zł',
    enLabel: '$500M',
    timeHintPl: '~50–80 min (rozbudowana)',
    timeHintEn: '~50–80 min (deep campaign)',
  },
  {
    value: 1_000_000_000,
    plLabel: '1 mld zł',
    enLabel: '$1B',
    timeHintPl: '~75–120+ min (klasyczny wyścig o miliard)',
    timeHintEn: '~75–120+ min (classic billionaire race)',
  },
];

export function formatBillionaireTargetLabel(target: number, lang: 'pl' | 'en'): string {
  const matched = BILLIONAIRE_TARGET_OPTIONS.find((opt) => opt.value === target);
  if (matched) return lang === 'en' ? matched.enLabel : matched.plLabel;
  if (lang === 'en') {
    if (target >= 1_000_000_000) return `$${Number((target / 1_000_000_000).toFixed(2))}B`;
    return `$${Math.round(target / 1_000_000)}M`;
  }
  if (target >= 1_000_000_000) {
    return `${String(Number((target / 1_000_000_000).toFixed(2))).replace('.', ',')} mld zł`;
  }
  return `${Math.round(target / 1_000_000)} mln zł`;
}

export function formatCapitalRaceShort(amount: number, lang: 'pl' | 'en'): string {
  const abs = Math.max(0, amount);
  if (lang === 'en') {
    if (abs >= 1_000_000_000) return `$${Number((abs / 1_000_000_000).toFixed(2))}B`;
    if (abs >= 10_000_000) return `$${Math.round(abs / 1_000_000)}M`;
    if (abs >= 1_000_000) return `$${Number((abs / 1_000_000).toFixed(1))}M`;
    if (abs >= 1_000) return `$${Math.round(abs / 1_000)}K`;
    return `$${Math.round(abs)}`;
  }
  if (abs >= 1_000_000_000) {
    return `${String(Number((abs / 1_000_000_000).toFixed(2))).replace('.', ',')} mld`;
  }
  if (abs >= 10_000_000) return `${Math.round(abs / 1_000_000)} mln`;
  if (abs >= 1_000_000) return `${Number((abs / 1_000_000).toFixed(1)).toString().replace('.', ',')} mln`;
  if (abs >= 1_000) return `${Math.round(abs / 1_000)} tys.`;
  return `${Math.round(abs)} zł`;
}

export const CORPORATION_LEVELS: Record<
  CorporationLevel,
  {
    level: CorporationLevel;
    name: string;
    minNetWorth: number;
    minBuildings: number;
    requiresTechOrEdu: string;
    description: string;
  }
> = {
  1: {
    level: 1,
    name: 'Start-up',
    minNetWorth: 0,
    minBuildings: 0,
    requiresTechOrEdu: 'Brak wymagań',
    description: 'Podstawowe działki, własne drogi, węgiel, żelazo, stal, woda i podstawowe usługi.',
  },
  2: {
    level: 2,
    name: 'Przedsiębiorstwo',
    minNetWorth: 5_400_000,
    minBuildings: 2,
    requiresTechOrEdu: 'Min. 2 obiekty i 5,4 mln zł wyceny',
    description: 'Odblokowuje Miedź, Ropę, Chemię, Szpital Pracowniczy, Port Towarowy i Parki Rozrywki.',
  },
  3: {
    level: 3,
    name: 'Grupa Kapitałowa',
    minNetWorth: 7_800_000,
    minBuildings: 4,
    requiresTechOrEdu: 'Min. 4 obiekty, Szkoła Średnia i 7,8 mln zł wyceny',
    description: 'Odblokowuje Złoto, Jubilerstwo, Metale Rzadkie, Elektronikę, Banki i Fundacje.',
  },
  4: {
    level: 4,
    name: 'Koncern',
    minNetWorth: 11_500_000,
    minBuildings: 6,
    requiresTechOrEdu: 'Min. 6 obiektów, Uniwersytet i 11,5 mln zł wyceny',
    description: 'Odblokowuje Bazy HAZMAT, Lotniska Cargo, Półprzewodniki, Uran i Zbrojeniówkę.',
  },
  5: {
    level: 5,
    name: 'Megakorporacja',
    minNetWorth: 17_000_000,
    minBuildings: 8,
    requiresTechOrEdu: 'Min. 8 obiektów, Lab R&D i 17 mln zł wyceny',
    description: 'Odblokowuje Elektrownię Atomową oraz Centrum Przemysłowo-Kosmiczne.',
  },
};

export const SPEED_OPTIONS: { value: 0 | 0.5 | 1 | 2 | 5 | 10; label: string }[] = [
  { value: 0, label: 'Pauza' },
  { value: 0.5, label: '0.5×' },
  { value: 1, label: '1×' },
  { value: 2, label: '2×' },
  { value: 5, label: '5×' },
  { value: 10, label: '10×' },
];

export const TERRAIN_NAMES: Record<TerrainType, string> = {
  grass: 'Równina',
  forest: 'Las',
  water: 'Woda / Rzeka',
  mountain: 'Góry',
  desert: 'Pustkowia',
  coastal: 'Wybrzeże',
  urban: 'Strefa Miejska',
};

export const BUILDING_CATEGORIES: { key: BuildingCategory; label: string; icon: string }[] = [
  { key: 'mining', label: 'Wydobycie', icon: '⛏️' },
  { key: 'processing', label: 'Przetwórstwo', icon: '🏭' },
  { key: 'energy', label: 'Energetyka', icon: '⚡' },
  { key: 'waste', label: 'Ścieki i Odpady', icon: '♻️' },
  { key: 'logistics', label: 'Logistyka', icon: '🚛' },
  { key: 'real_estate', label: 'Nieruchomości', icon: '🏢' },
  { key: 'attractions', label: 'Atrakcje i Luksus', icon: '🎡' },
  { key: 'finance', label: 'Finanse', icon: '🏦' },
  { key: 'education', label: 'Edukacja i R&D', icon: '🎓' },
  { key: 'safety', label: 'Zdrowie i Straż', icon: '🚒' },
  { key: 'influence', label: 'Wpływy', icon: '🏛️' },
  { key: 'military', label: 'Bezpieczeństwo', icon: '🛡️' },
];

export const MAP_SIZES = [
  { value: 20, label: 'Kompaktowa (20×20)' },
  { value: 24, label: 'Standardowa (24×24)' },
  { value: 32, label: 'Duża (32×32 · do 8 graczy)' },
  { value: 40, label: 'Kontynentalna (40×40 · Epicka)' },
];

export const PLAYER_COLORS = [
  '#10b981',
  '#38bdf8',
  '#f59e0b',
  '#f43f5e',
  '#a855f7',
  '#ec4899',
  '#14b8a6',
  '#f97316',
];

export const DIFFICULTY_LABELS = [
  'Łatwy',
  'Normalny',
  'Ambitny',
  'Ekspert',
  'Rekin Biznesu',
];

export const TOLL_RATE_CONFIG: Record<
  TollRate,
  { label: string; feePerPass: number; weightPenalty: number }
> = {
  free: { label: 'Darmowa (0 zł)', feePerPass: 0, weightPenalty: 0 },
  low: { label: 'Niska (750 zł)', feePerPass: 750, weightPenalty: 0.3 },
  standard: { label: 'Standardowa (1 800 zł)', feePerPass: 1_800, weightPenalty: 0.9 },
  high: { label: 'Wysoka (3 800 zł)', feePerPass: 3_800, weightPenalty: 2.2 },
  prohibitive: { label: 'Zaporowa (7 500 zł)', feePerPass: 7_500, weightPenalty: 5.5 },
};

export const SERVICE_VEHICLE_COST: Record<EmergencyServiceKind, number> = {
  fire: 55_000,
  hazmat: 95_000,
  medical: 65_000,
  police: 60_000,
};

export const HEATMAP_MODE_OPTIONS: { key: MapHeatmapMode; icon: string; label: string }[] = [
  { key: 'standard', icon: '🗺️', label: 'Standard' },
  { key: 'response_time', icon: '🚑', label: 'Czas Służb' },
  { key: 'security', icon: '🚓', label: 'Bezpieczeństwo' },
  { key: 'environment', icon: '🌿', label: 'Atrakcyjność' },
  { key: 'logistics', icon: '🛣️', label: 'Drogi i Myto' },
];

export const AI_STRATEGY_LABELS: Record<string, string> = {
  industrialist: 'Baron Surowcowo-Przemysłowy',
  energyMagnate: 'Monopolista Energetyczno-Tech',
  realEstate: 'Magnat Nieruchomości',
  shadowBroker: 'Szara Eminencja',
  military: 'Korporacyjny Kondotier',
  supplyChain: 'Architekt Łańcuchów B2B',
};

export interface DifficultyPresetConfig {
  id: DifficultyPreset;
  label: string;
  badge: string;
  description: string;
  startingCashMult: number;
  taxMult: number;
  maintenanceMult: number;
  interestDelta: number;
  utilityPenaltyMult: number;
  marketVolatilityMult: number;
  bailiffGraceTicks: number;
  crashFreqMult: number;
}

export const DIFFICULTY_PRESETS: Record<DifficultyPreset, DifficultyPresetConfig> = {
  rozruch: {
    id: 'rozruch',
    label: 'Rozruch (Łatwy)',
    badge: '🟢',
    description: '+30% gotówki startowej, niższe podatki i odsetki, łagodniejsze kary za deficyt mediów, rzadsze krachy.',
    startingCashMult: 1.3,
    taxMult: 0.85,
    maintenanceMult: 0.88,
    interestDelta: -0.015,
    utilityPenaltyMult: 0.65,
    marketVolatilityMult: 0.85,
    bailiffGraceTicks: 16,
    crashFreqMult: 0.55,
  },
  standard: {
    id: 'standard',
    label: 'Standardowy (Zbalansowany)',
    badge: '🔵',
    description: 'Domyślny, wyważony balans gospodarki, giełdy i służb ratunkowych.',
    startingCashMult: 1.0,
    taxMult: 1.0,
    maintenanceMult: 1.0,
    interestDelta: 0,
    utilityPenaltyMult: 1.0,
    marketVolatilityMult: 1.0,
    bailiffGraceTicks: 12,
    crashFreqMult: 1.0,
  },
  kryzysowy: {
    id: 'kryzysowy',
    label: 'Kryzysowy (Trudny)',
    badge: '🟠',
    description: '-15% gotówki startowej, wyższe podatki i koszty utrzymania, ostrzejsze kary mediów, szybszy komornik.',
    startingCashMult: 0.85,
    taxMult: 1.15,
    maintenanceMult: 1.12,
    interestDelta: 0.018,
    utilityPenaltyMult: 1.25,
    marketVolatilityMult: 1.22,
    bailiffGraceTicks: 9,
    crashFreqMult: 1.35,
  },
  przetrwanie: {
    id: 'przetrwanie',
    label: 'Przetrwanie (Hardkor)',
    badge: '🔴',
    description: '-22% gotówki na start, drogie kredyty, wysoka zmienność giełdy i surowe kary za brak służb i mediów.',
    startingCashMult: 0.78,
    taxMult: 1.2,
    maintenanceMult: 1.18,
    interestDelta: 0.03,
    utilityPenaltyMult: 1.38,
    marketVolatilityMult: 1.35,
    bailiffGraceTicks: 9,
    crashFreqMult: 1.4,
  },
};

export interface ScenarioDefinition {
  id: ScenarioId;
  name: string;
  icon: string;
  tagline: string;
  description: string;
  recommendedPlayers: string;
  mpOnly?: boolean;
  minAiBotsSp?: number;
  minPlayersMp?: number;
  rulesPl: string[];
}

export const SCENARIO_DEFINITIONS: ScenarioDefinition[] = [
  {
    id: 'sandbox',
    name: 'Klasyczny Sandbox',
    icon: '🗺️',
    tagline: 'Czysta rywalizacja na równych zasadach',
    description: 'Standardowy start bez narzuconych ograniczeń — wolna gra ekonomiczna, dyplomacja i budowa imperium.',
    recommendedPlayers: '1–8 graczy',
    rulesPl: ['0% modyfikatorów startowych', 'Pełna swoboda strategii', 'Wszystkie warunki zwycięstwa'],
  },
  {
    id: 'fallen_giant',
    name: 'Upadek Giganta',
    icon: '🏛️',
    tagline: 'Wyścig o 4 unikatowe Mega-Struktury upadłego monopolu na aukcjach Syndykatu',
    description:
      'Stary monopolista upadł — w centrum mapy stoją 4 gigantyczne, nieosiągalne w normalnej budowie obiekty Syndykatu. Rozwiń bazę, zgromadź kapitał i wygrywaj licytacje od 12. tury!',
    recommendedPlayers: '1–8 graczy',
    rulesPl: [
      '4 unikatowe Mega-Struktury w centrum mapy',
      'Dostępne wyłącznie w aukcjach Syndykatu (od 12. tury)',
      'Niesprzedany kolos wraca z -12% ceny wywoławczej',
    ],
  },
  {
    id: 'green_transition',
    name: 'Zielona Transformacja',
    icon: '🌿',
    tagline: 'Wysokie kary CO₂ i +28% premii dla OZE oraz recyklingu',
    description: 'Od 40. tury wchodzi ostry podatek emisyjny i zakaz nowych spalarni. OZE, lit, baterie, oczyszczalnie i fuzja dostają -30% kosztów utrzymania.',
    recommendedPlayers: '1–8 graczy',
    rulesPl: ['+28% przychodu i -30% utrzymania OZE', 'Kary CO₂ do 5 200 zł/t', 'Zakaz spalarni po 40. turze'],
  },
  {
    id: 'cold_war',
    name: 'Zimna Wojna Korporacji',
    icon: '⚔️',
    tagline: '2 wrogie bloki NORD vs SUD z tańszym wywiadem i kryzysami',
    description: 'Spółki startują w dwóch blokach z embargiem handlowym. Tańszy o 35% wywiad/sabotaż, wyższy popyt na Uran, Stal i Ropę oraz agresywne AI.',
    recommendedPlayers: '3–8 graczy',
    minAiBotsSp: 2,
    minPlayersMp: 2,
    rulesPl: ['Min. 2 boty AI (SP) / 2 graczy (MP)', 'Wywiad i sabotaż -35% kosztu, -40% CD', '+28% popytu: Uran, Stal, Ropa'],
  },
  {
    id: 'gold_rush',
    name: 'Gorączka Złota i Diamentów',
    icon: '💎',
    tagline: 'Gęste żyły złota i diamentów, tańszy georadar oraz wielkie boom-y',
    description: 'Znacznie gęstsze i bogatsze złoża złota, diamentów i litu, geologia tańsza o 45%, +22% tempa wydobycia kruszców oraz wyższa zmienność giełdy.',
    recommendedPlayers: '1–8 graczy',
    rulesPl: ['Badania geologiczne i Georadar -45%', '+22% wydobycia Złota/Diamentów', 'Częstsze bańki cenowe +35%'],
  },
  {
    id: 'missile_warfare',
    name: 'Wojna Rakietowa (Online PvP)',
    icon: '🚀',
    tagline: 'Starcie rakietowe gracz kontra gracz — Silosy, Tarcze Antyrakietowe i Sankcje',
    description: 'Ekskluzywny tryb Online PvP (bez botów AI!). Buduj Silosy Rakietowe i Tarcze Antyrakietowe w gospodarce wojennej, niszcz wrogą infrastrukturę i chroń swoją sieć.',
    recommendedPlayers: '2–8 graczy (tylko Online)',
    mpOnly: true,
    minPlayersMp: 2,
    rulesPl: ['Tylko Online PvP (0 botów AI)', 'Silosy Rakietowe & Tarcze 5-polowe', 'Surowcowe salwy EMP i Balistyczne'],
  },
];

export const DEFAULT_MUTATORS: MutatorFlags = {
  fogOfWar: false,
  noLoans: false,
  volatileMarket: false,
  freeLocalRoads: false,
  extremeClimate: false,
  globalBreakthroughs: false,
};

export interface GovernmentConfig {
  id: GovernmentKind;
  name: string;
  badge: string;
  summary: string;
  taxDelta: number;
  zusMult: number;
  roadDiscount: number;
  strikeRiskMult: number;
  greenSubsidyMult: number;
  coalPenaltyMult: number;
  interestDelta: number;
  tenderBonusMult: number;
}

export const GOVERNMENT_CONFIGS: Record<GovernmentKind, GovernmentConfig> = {
  free_market: {
    id: 'free_market',
    name: 'Rząd Wolnorynkowy',
    badge: '📈',
    summary: '-3% CIT, -20% kosztu dróg i inwestycji, ale +45% ryzyka strajków przy niskich płacach.',
    taxDelta: -0.03,
    zusMult: 0.9,
    roadDiscount: 0.2,
    strikeRiskMult: 1.45,
    greenSubsidyMult: 1.0,
    coalPenaltyMult: 0.85,
    interestDelta: 0.005,
    tenderBonusMult: 0.85,
  },
  ecological: {
    id: 'ecological',
    name: 'Rząd Ekologiczny',
    badge: '🌿',
    summary: '+25% dotacji dla OZE/recyklingu i parków, ale +55% kar za spaliny, węgiel i spalarnie.',
    taxDelta: 0.01,
    zusMult: 1.02,
    roadDiscount: 0,
    strikeRiskMult: 0.95,
    greenSubsidyMult: 1.25,
    coalPenaltyMult: 1.55,
    interestDelta: 0,
    tenderBonusMult: 1.05,
  },
  interventionist: {
    id: 'interventionist',
    name: 'Rząd Interwencjonistyczny',
    badge: '🏛️',
    summary: '-1.5 p.p. stóp kredytów i +35% nagród za przetargi rządowe, ale +12% składek ZUS.',
    taxDelta: 0.02,
    zusMult: 1.12,
    roadDiscount: 0,
    strikeRiskMult: 0.72,
    greenSubsidyMult: 1.05,
    coalPenaltyMult: 1.0,
    interestDelta: -0.015,
    tenderBonusMult: 1.35,
  },
};

export interface TutorialStep {
  title: string;
  content: string;
  targetSelector?: string;
  position: 'top' | 'bottom' | 'left' | 'right' | 'center';
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: `Witaj w ${GAME_CONFIG.title}!`,
    content:
      'Wcielasz się w prywatnego przedsiębiorcę budującego imperium gospodarcze. Zaczynasz jako Start-up (Poziom 1) i stopniowo odblokowujesz miedź, złoto, porty, lotniska cargo, jednostki HAZMAT oraz atom.',
    position: 'center',
  },
  {
    title: 'Działki, Drogi i Negocjacje Wykupu',
    content:
      'Kliknij działkę, aby ją kupić, przebadać geologicznie lub położyć własną drogę asfaltową łączącą kopalnie. Możesz też składać oferty wykupu działek innym graczom i botom AI!',
    targetSelector: '#game-canvas',
    position: 'right',
  },
  {
    title: 'Bilans Prądu, Wody i Logistyka Wielomodalna',
    content:
      'Kliknij ikonę ⚡ Prąd lub 💧 Woda w górnym pasku, aby podejrzeć bilans produkcji vs zapotrzebowania. Gdy brakuje drogi lądowej, postaw Port Towarowy lub Lotnisko Cargo!',
    targetSelector: '#top-ticker',
    position: 'bottom',
  },
  {
    title: 'Bezpieczeństwo, Szpitale i HAZMAT',
    content:
      'Przemysł ciężki narażony jest na pożary, a zakłady chemiczne i uranowe na skażenia. Remiza Straży gasi pożary, Szpital chroni załogę, a Baza HAZMAT zabezpiecza chemię i atom.',
    targetSelector: '#toolbar-dock',
    position: 'top',
  },
  {
    title: 'Powodzenia w budowie imperium!',
    content:
      'Gra zapisuje się automatycznie co kilka sekund oraz przy wyjściu z karty. Rozwijaj drzewka technologiczne, kontroluj gazety i zdobądź dominację na rynku!',
    position: 'center',
  },
];
