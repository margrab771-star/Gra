import React, { useState } from 'react';
import {
  BILLIONAIRE_TARGET_OPTIONS,
  DEFAULT_BILLIONAIRE_TARGET,
  DEFAULT_DOMINATION_THRESHOLD,
  DEFAULT_MUTATORS,
  DIFFICULTY_LABELS,
  DIFFICULTY_PRESETS,
  DOMINATION_THRESHOLD_OPTIONS,
  GAME_CONFIG,
  MAP_SIZES,
  PLAYER_COLORS,
  SCENARIO_DEFINITIONS,
  formatBillionaireTargetLabel,
} from '../../config/gameConfig';
import {
  getAiDifficultyTooltip,
  getArchetypeTooltip,
  getDifficultyPresetTooltip,
  getDisastersTooltip,
  getMapSizeTooltip,
  getScenarioTooltip,
  getTempoTooltip,
  getVictoryTooltip,
} from '../../config/lobbyTooltips';
import { ARCHETYPE_LIST } from '../../data/archetypes';
import {
  ARCHETYPE_SHOP_ITEM_ID,
  SCENARIO_SHOP_ITEM_ID,
  SHOP_ITEMS,
  computeRewardMultiplier,
  isArchetypeUnlocked,
  isScenarioUnlocked,
} from '../../data/shopCatalog';
import { getRanked1hLeagueSpec } from '../../data/weeklyChallenge';
import {
  localizeArchetype,
  localizeDifficultyLabel,
  localizeDifficultyPreset,
  localizeMapSizeLabel,
  localizeScenario,
} from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import type {
  ArchetypeId,
  DifficultyPreset,
  GameMode,
  GameSettings,
  MutatorFlags,
  ScenarioId,
  UserAccountProfile,
  VictoryMode,
} from '../../engine/types';
import { AudioControl } from '../HUD/AudioControl';
import { DarkToggle } from '../HUD/DarkControls';
import { InfoTooltip } from '../HUD/InfoTooltip';
import { LanguageSwitcher } from '../HUD/LanguageSwitcher';
import { MCoinIcon } from '../HUD/MCoinIcon';

interface GameSetupProps {
  activeProfile: UserAccountProfile;
  defaultPlayerName?: string;
  onOpenShop: () => void;
  onStart: (
    settings: GameSettings,
    playerName: string,
    companyName: string,
    color: string,
    withTutorial: boolean,
    options?: { archetype?: ArchetypeId }
  ) => void;
  onBack: () => void;
}

type SetupStepTab = 1 | 2 | 3;

export const GameSetup: React.FC<GameSetupProps> = ({
  activeProfile,
  defaultPlayerName,
  onOpenShop,
  onStart,
  onBack,
}) => {
  const { lang, t } = useI18n();
  const [step, setStep] = useState<SetupStepTab>(1);
  const [mode, setMode] = useState<'challenge1h' | 'endless' | 'ranked_1h_autarky'>('challenge1h');
  const rankedSpec = getRanked1hLeagueSpec();
  const isRankedLeague = mode === 'ranked_1h_autarky';
  const [playerName, setPlayerName] = useState(defaultPlayerName || 'Prezes');
  const [companyName, setCompanyName] = useState('Dominion Capital S.A.');
  const [color, setColor] = useState(PLAYER_COLORS[0]);
  const [archetype, setArchetype] = useState<ArchetypeId>('standard');
  const [difficultyPreset, setDifficultyPreset] = useState<DifficultyPreset>('standard');
  const [scenarioId, setScenarioId] = useState<ScenarioId>('sandbox');
  const [mutators, setMutators] = useState<MutatorFlags>({ ...DEFAULT_MUTATORS });
  const [playerCount, setPlayerCount] = useState(1);
  const [aiDifficulty, setAiDifficulty] = useState(2);
  const [mapSize, setMapSize] = useState(24);
  const [disastersEnabled, setDisastersEnabled] = useState(false);
  const [victoryMode, setVictoryMode] = useState<VictoryMode>('solo');
  const [dominationThreshold, setDominationThreshold] = useState<number>(
    DEFAULT_DOMINATION_THRESHOLD
  );
  const [netWorthTarget, setNetWorthTarget] = useState<number>(DEFAULT_BILLIONAIRE_TARGET);
  const [withTutorial, setWithTutorial] = useState(false);

  const MUTATOR_META: { key: keyof MutatorFlags; label: string; desc: string; featured?: boolean }[] =
    lang === 'en'
      ? [
          {
            key: 'globalBreakthroughs',
            label: '⚡ Global Market Breakthroughs',
            desc: 'A mid-game megatrend permanently reshapes key sectors (+15% XP & M).',
            featured: true,
          },
          {
            key: 'fogOfWar',
            label: '🌫️ Building Fog of War',
            desc: 'Rival structures stay hidden until scanned by intelligence.',
          },
          {
            key: 'noLoans',
            label: '🚫 No Bank Loans',
            desc: 'Zero bank loans or corporate bonds — self-fund expansion from cashflow.',
          },
          {
            key: 'volatileMarket',
            label: '📊 Volatile Market x2',
            desc: 'Stronger commodity swings, sharper booms and crashes.',
          },
          {
            key: 'freeLocalRoads',
            label: '🛣️ Free Local Roads',
            desc: 'Local asphalt roads cost $0 (highways keep standard cost).',
          },
          {
            key: 'extremeClimate',
            label: '⛈️ Extreme Climate',
            desc: 'More frequent disasters and stricter emergency service demand.',
          },
        ]
      : [
          {
            key: 'globalBreakthroughs',
            label: '⚡ Globalne Przełomy Rynkowe',
            desc: 'Megatrend z Gazety trwale zmienia ekonomię sektorów (+15% XP & M).',
            featured: true,
          },
          {
            key: 'fogOfWar',
            label: '🌫️ Mgła Wojny Budynków',
            desc: 'Rywale widzą budynki jako „Obiekt Nieznany” do czasu skanu wywiadu.',
          },
          {
            key: 'noLoans',
            label: '🚫 Bez Kredytów Bankowych',
            desc: 'Zero pożyczek i obligacji — rozwój wyłącznie z przychodów.',
          },
          {
            key: 'volatileMarket',
            label: '📊 Szalona Giełda x2',
            desc: 'Mocniejsze wahania cen surowców, częstsze hossy i krachy.',
          },
          {
            key: 'freeLocalRoads',
            label: '🛣️ Darmowe Drogi Lokalne',
            desc: 'Lokalne drogi za 0 zł (autostrady zachowują pełny koszt).',
          },
          {
            key: 'extremeClimate',
            label: '⛈️ Ekstremalny Klimat',
            desc: 'Częstsze katastrofy i wyższe wymagania służb ratunkowych.',
          },
        ];

  const selectedArchetype = localizeArchetype(
    ARCHETYPE_LIST.find((a) => a.id === archetype) ?? ARCHETYPE_LIST[0],
    lang
  );
  const selectedPreset = localizeDifficultyPreset(DIFFICULTY_PRESETS[difficultyPreset], lang);
  const selectedScenario = localizeScenario(
    SCENARIO_DEFINITIONS.find((s) => s.id === scenarioId) ?? SCENARIO_DEFINITIONS[0],
    lang
  );

  const archetypeUnlocked = isArchetypeUnlocked(activeProfile.unlockedCosmetics, archetype);
  const scenarioUnlocked = isScenarioUnlocked(activeProfile.unlockedCosmetics, scenarioId);
  const rewardInfo = computeRewardMultiplier({
    difficultyPreset,
    aiDifficulty,
    aiCount: Math.max(0, playerCount - 1),
    mutators,
    victoryMode,
    dominationThreshold,
    netWorthTarget,
  });
  const activeMutatorCount = Object.values(mutators).filter(Boolean).length;

  const handleLaunch = () => {
    if (isRankedLeague) {
      const settings: GameSettings = {
        mode: 'ranked_1h_autarky',
        playerCount: 1,
        aiDifficulty: 2,
        mapSize: rankedSpec.mapSize,
        challengeDurationSeconds: rankedSpec.durationSeconds,
        economyMultiplier: 1.0,
        disastersEnabled: false,
        victoryMode: 'solo',
        dominationThreshold: 75,
        difficultyPreset: rankedSpec.difficultyPreset,
        scenarioId: 'sandbox',
        mutators: { ...DEFAULT_MUTATORS },
        mapSeed: rankedSpec.seed,
        rankedWeekKey: rankedSpec.weekKey,
      };
      onStart(settings, playerName, companyName, color, false, { archetype: 'standard' });
      return;
    }
    if (!archetypeUnlocked || !scenarioUnlocked || selectedScenario.mpOnly) return;
    const settings: GameSettings = {
      mode: mode as GameMode,
      playerCount,
      aiDifficulty,
      mapSize,
      challengeDurationSeconds:
        mode === 'challenge1h' ? GAME_CONFIG.challengeDurationSeconds : 0,
      economyMultiplier: 1.0,
      disastersEnabled,
      victoryMode,
      dominationThreshold,
      netWorthTarget,
      difficultyPreset,
      scenarioId,
      mutators,
    };
    onStart(settings, playerName, companyName, color, withTutorial, { archetype });
  };

  return (
    <div className="min-h-dvh w-full bg-[#080c14] text-slate-100 flex flex-col justify-center p-2 sm:p-4 overflow-y-auto overflow-x-hidden">
      <div className="w-full sm:w-[95vw] max-w-[1220px] mx-auto my-auto lg:max-h-[94dvh] rounded-2xl bg-[#111827] border border-[#243044] shadow-2xl flex flex-col lg:overflow-hidden">
        {/* Górny pasek nagłówka */}
        <div className="px-4 sm:px-5 py-2.5 sm:py-3 border-b border-[#243044] bg-[#0b0f17] flex flex-wrap items-center justify-between gap-2 shrink-0 rounded-t-2xl">
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl 2xl:text-2xl font-extrabold text-white tracking-tight">
              {t('setup.title')}
            </h2>
            <p className="text-[11px] sm:text-xs 2xl:text-sm text-slate-400">{t('setup.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <AudioControl compact />
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={onBack}
              className="px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl bg-[#1a2438] hover:bg-[#24314a] text-xs sm:text-sm text-slate-200 font-semibold cursor-pointer"
            >
              {t('common.back')}
            </button>
          </div>
        </div>

        {/* Pasek 3 dużych zakładek konfiguracji */}
        <div className="px-4 sm:px-5 py-2 sm:py-2.5 bg-[#0d131f] border-b border-[#243044] grid grid-cols-1 md:grid-cols-3 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setStep(1)}
            className={`px-4 py-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 cursor-pointer ${
              step === 1
                ? 'bg-emerald-950/45 border-emerald-400 text-white shadow-md shadow-emerald-950/30'
                : 'bg-[#111827] border-[#243044] text-slate-300 hover:border-slate-500'
            }`}
          >
            <span className="font-bold text-sm md:text-base">{t('setup.step1')}</span>
            <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-[#243044] text-xs font-medium text-amber-300 shrink-0">
              {selectedArchetype.icon} {selectedArchetype.shortName}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStep(2)}
            className={`px-4 py-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 cursor-pointer ${
              step === 2
                ? 'bg-sky-950/45 border-sky-400 text-white shadow-md shadow-sky-950/30'
                : 'bg-[#111827] border-[#243044] text-slate-300 hover:border-slate-500'
            }`}
          >
            <span className="font-bold text-sm md:text-base">{t('setup.step2')}</span>
            <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-[#243044] text-xs font-mono text-sky-300 shrink-0">
              {mapSize}×{mapSize} ·{' '}
              {playerCount === 1 ? t('setup.soloTabBadge') : `${playerCount - 1} AI`}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStep(3)}
            className={`px-4 py-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 cursor-pointer ${
              step === 3
                ? 'bg-amber-950/45 border-amber-400 text-white shadow-md shadow-amber-950/30'
                : 'bg-[#111827] border-[#243044] text-slate-300 hover:border-slate-500'
            }`}
          >
            <span className="font-bold text-sm md:text-base">{t('setup.step3')}</span>
            <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-[#243044] text-xs font-mono text-amber-300 shrink-0">
              {victoryMode === 'billionaire'
                ? `💰 ${formatBillionaireTargetLabel(netWorthTarget, lang)}`
                : `${dominationThreshold}%`}
              {activeMutatorCount > 0 ? ` · +${activeMutatorCount}` : ''}
            </span>
          </button>
        </div>

        {/* Główny obszar wybranej zakładki */}
        <div className="flex-1 lg:overflow-y-auto p-3.5 sm:p-5 space-y-4">
          {/* ZAKŁADKA 1: Firma i Archetyp */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-[#0b0f17] border border-[#243044]">
                <div>
                  <label className="block text-xs md:text-sm font-semibold text-slate-300 mb-1.5">
                    {t('setup.ceoName')}
                  </label>
                  <input
                    type="text"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#111827] border border-[#2d3b52] text-sm md:text-base text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs md:text-sm font-semibold text-slate-300 mb-1.5">
                    {t('setup.companyName')}
                  </label>
                  <input
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#111827] border border-[#2d3b52] text-sm md:text-base text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs md:text-sm font-semibold text-slate-300 mb-1.5">
                    {t('setup.companyColor')}
                  </label>
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    {PLAYER_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        className={`w-8 h-8 rounded-xl border-2 transition-transform cursor-pointer ${
                          color === c ? 'border-white scale-110 shadow-lg' : 'border-transparent opacity-70 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm md:text-base text-slate-200 font-bold uppercase tracking-wider flex items-center gap-2">
                    <span>{t('setup.archetypeHeader')}</span>
                    <InfoTooltip {...getArchetypeTooltip(archetype)} />
                  </div>
                  <span className="text-xs md:text-sm text-slate-400">{t('setup.archetypeHint')}</span>
                </div>

                {/* Duże czytelne karty Archetypów BEZ ucinania opisów wielokropkiem */}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {ARCHETYPE_LIST.map((arch) => {
                    const locArch = localizeArchetype(arch, lang);
                    const unlocked = isArchetypeUnlocked(activeProfile.unlockedCosmetics, arch.id);
                    const reqUnlockId = ARCHETYPE_SHOP_ITEM_ID[arch.id];
                    const price = SHOP_ITEMS.find(
                      (it) => reqUnlockId && it.unlockIdsGranted.includes(reqUnlockId)
                    )?.priceMCoins;
                    const isSelected = archetype === arch.id;
                    return (
                      <button
                        key={arch.id}
                        type="button"
                        onClick={() => setArchetype(arch.id)}
                        className={`p-4 rounded-xl border text-left transition-all flex flex-col justify-between h-full gap-2 cursor-pointer ${
                          isSelected
                            ? unlocked
                              ? 'bg-[#162235] border-amber-400 text-white shadow-lg shadow-amber-950/30'
                              : 'bg-rose-950/30 border-rose-400/75 text-slate-100'
                            : unlocked
                              ? 'bg-[#0b0f17] border-[#243044] text-slate-200 hover:border-slate-500'
                              : 'bg-[#0b0f17]/75 border-[#1e293b] text-slate-300 opacity-90 hover:border-amber-500/45'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="font-bold flex items-center justify-between gap-2 text-sm md:text-base">
                            <span>
                              {locArch.icon} {locArch.name}
                            </span>
                            {!unlocked && price && (
                              <span className="px-2 py-0.5 rounded-lg bg-amber-950/60 border border-amber-400/45 text-amber-200 font-mono text-xs shrink-0">
                                🔒 {price} M
                              </span>
                            )}
                          </div>
                          <p className="text-xs md:text-sm text-slate-300 leading-relaxed">
                            {locArch.tagline}
                          </p>
                        </div>
                        {locArch.pros[0] && (
                          <div className="text-xs text-emerald-300/90 leading-snug pt-1 border-t border-[#1e293b]">
                            • {locArch.pros[0]}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                {!archetypeUnlocked && (
                  <div className="p-3.5 rounded-xl bg-amber-950/35 border border-amber-500/50 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <span className="text-amber-200 font-medium">
                      🔒 {t('setup.unlockArchBanner', { name: selectedArchetype.name })}
                    </span>
                    <button
                      type="button"
                      onClick={onOpenShop}
                      className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <MCoinIcon size={14} />
                      <span>{t('setup.openShopBtn', { coins: activeProfile.mCoins })}</span>
                    </button>
                  </div>
                )}

                <div className="p-4 rounded-xl bg-[#0b0f17] border border-[#243044] grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <div className="text-xs font-bold text-emerald-400 uppercase tracking-wider mb-1.5">
                      {t('setup.pros', { name: selectedArchetype.shortName })}
                    </div>
                    <ul className="space-y-1 text-xs md:text-sm text-slate-200 leading-relaxed">
                      {selectedArchetype.pros.map((p) => (
                        <li key={p}>• {p}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="text-xs font-bold text-rose-400 uppercase tracking-wider mb-1.5">
                      {t('setup.cons')}
                    </div>
                    <ul className="space-y-1 text-xs md:text-sm text-slate-300 leading-relaxed">
                      {selectedArchetype.cons.map((c) => (
                        <li key={c}>• {c}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ZAKŁADKA 2: Świat i Tryb Gry */}
          {step === 2 && (
            <div className="space-y-5">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-sm md:text-base text-slate-200 font-bold">
                  <span>{t('setup.tempoLabel')}</span>
                  <InfoTooltip {...getTempoTooltip(mode)} />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => setMode('challenge1h')}
                    className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between h-full cursor-pointer ${
                      mode === 'challenge1h'
                        ? 'bg-emerald-950/40 border-emerald-400 text-white shadow-lg shadow-emerald-950/30'
                        : 'bg-[#0b0f17] border-[#243044] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="font-bold text-sm md:text-base">{t('setup.mode1h')}</div>
                    <div className="text-xs opacity-85 mt-1 leading-relaxed">
                      {t('setup.mode1hDesc')}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('endless')}
                    className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between h-full cursor-pointer ${
                      mode === 'endless'
                        ? 'bg-amber-950/40 border-amber-400 text-white shadow-lg shadow-amber-950/30'
                        : 'bg-[#0b0f17] border-[#243044] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="font-bold text-sm md:text-base">{t('setup.modeEndless')}</div>
                    <div className="text-xs opacity-85 mt-1 leading-relaxed">
                      {t('setup.modeEndlessDesc')}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('ranked_1h_autarky');
                      setDifficultyPreset('kryzysowy');
                      setPlayerCount(1);
                      setMapSize(24);
                      setScenarioId('sandbox');
                      setDisastersEnabled(false);
                    }}
                    className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between h-full cursor-pointer ${
                      isRankedLeague
                        ? 'bg-rose-950/45 border-rose-400 text-white shadow-lg shadow-rose-950/35'
                        : 'bg-[#0b0f17] border-rose-500/35 text-slate-200 hover:border-rose-400/70'
                    }`}
                  >
                    <div className="font-bold text-sm md:text-base flex items-center justify-between gap-1.5">
                      <span>🏆 {lang === 'en' ? '1h Hardcore League' : 'Liga 1h Hardcore'}</span>
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/50 text-rose-200 text-[10px] font-mono">
                        {rankedSpec.weekKey}
                      </span>
                    </div>
                    <div className="text-xs opacity-90 mt-1 leading-relaxed">
                      {lang === 'en'
                        ? 'Hard · Solo · Locked 1× · Read-only pause · Self-sufficient (no market imports) · Ironman'
                        : 'Hard · Solo · Blokada 1× · Pauza tylko do odczytu · Własna produkcja (bez zakupów z rynku) · Ironman'}
                    </div>
                  </button>
                </div>
                {isRankedLeague && (
                  <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/45 text-xs text-rose-100 space-y-1.5">
                    <div className="font-bold text-rose-200">
                      🔒{' '}
                      {lang === 'en'
                        ? `Official Rules Locked — Edition ${rankedSpec.weekKey}`
                        : `Oficjalne Zasady Zablokowane — Edycja ${rankedSpec.weekKey}`}
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-rose-500/35">
                        {lang === 'en' ? 'Difficulty: Hard (Locked)' : 'Trudność: Hard (Sztywna)'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-rose-500/35">
                        {lang === 'en' ? 'Solo (0 AI)' : 'Solo (0 AI)'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-rose-500/35">
                        {lang === 'en' ? 'Speed: 1× Only' : 'Prędkość: Tylko 1×'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-rose-500/35">
                        {lang === 'en' ? 'Self-sufficient (no market imports)' : 'Własna produkcja (bez zakupów z rynku)'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-rose-500/35">
                        Ironman
                      </span>
                    </div>
                    {activeProfile.isGuest && (
                      <div className="text-[11px] text-amber-200 pt-0.5">
                        ⚠️{' '}
                        {lang === 'en'
                          ? 'Guest mode: you can practice this week’s seed, but sign in to record verified scores on the Global 1h League Leaderboard.'
                          : 'Tryb Gościa: możesz zagrać treningowo na mapie tygodnia, ale oficjalny zapis wyniku w Rankingu Ligi 1h wymaga zalogowania.'}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#0b0f17] border border-[#243044] flex flex-col justify-between h-full gap-2.5">
                  <div className="space-y-2.5">
                  <label className="text-sm md:text-base text-slate-200 font-bold flex items-center gap-2">
                    <span>{t('setup.scenario')}</span>
                    <InfoTooltip {...getScenarioTooltip(scenarioId)} />
                  </label>
                  <select
                    value={scenarioId}
                    onChange={(e) => {
                      const nextId = e.target.value as ScenarioId;
                      setScenarioId(nextId);
                      if (nextId === 'cold_war') {
                        setPlayerCount((prev) => Math.max(3, prev));
                      }
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#151c28] border border-[#2d3b52] text-sm md:text-base text-slate-100"
                  >
                    {SCENARIO_DEFINITIONS.map((sc) => {
                      const locSc = localizeScenario(sc, lang);
                      const unlocked = isScenarioUnlocked(activeProfile.unlockedCosmetics, sc.id);
                      const reqUnlockId = SCENARIO_SHOP_ITEM_ID[sc.id];
                      const price = SHOP_ITEMS.find(
                        (it) => reqUnlockId && it.unlockIdsGranted.includes(reqUnlockId)
                      )?.priceMCoins;
                      return (
                        <option key={sc.id} value={sc.id} disabled={Boolean(sc.mpOnly)}>
                          {locSc.icon} {locSc.name}
                          {sc.mpOnly ? ` 🌐 (${t('setup.mpOnlyBadge')})` : ''}
                          {!unlocked && price ? ` 🔒 (${price} M)` : ''}
                        </option>
                      );
                    })}
                  </select>
                  <div className="text-xs md:text-sm text-slate-300 leading-relaxed">
                    {selectedScenario.description}
                  </div>
                  {selectedScenario.rulesPl && selectedScenario.rulesPl.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {selectedScenario.rulesPl.map((rule) => (
                        <span
                          key={rule}
                          className="px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-400/30 text-[11px] font-medium text-sky-200"
                        >
                          {rule}
                        </span>
                      ))}
                    </div>
                  )}
                  {selectedScenario.mpOnly && (
                    <div className="p-2.5 rounded-lg bg-sky-950/60 border border-sky-400/50 text-xs text-sky-200">
                      🌐 {t('setup.mpOnlyNotice')}
                    </div>
                  )}
                  </div>
                  {!scenarioUnlocked && (
                    <button
                      type="button"
                      onClick={onOpenShop}
                      className="mt-auto w-full py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 font-bold text-xs md:text-sm cursor-pointer"
                    >
                      {t('setup.unlockScenarioBtn')}
                    </button>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-[#0b0f17] border border-[#243044] flex flex-col h-full gap-2.5">
                  <label className="text-sm md:text-base text-slate-200 font-bold flex items-center gap-2">
                    <span>{t('setup.economyDiff')}</span>
                    <InfoTooltip {...getDifficultyPresetTooltip(difficultyPreset)} />
                  </label>
                  <select
                    value={difficultyPreset}
                    onChange={(e) => setDifficultyPreset(e.target.value as DifficultyPreset)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#151c28] border border-[#2d3b52] text-sm md:text-base text-slate-100"
                  >
                    {(Object.keys(DIFFICULTY_PRESETS) as DifficultyPreset[]).map((k) => {
                      const locP = localizeDifficultyPreset(DIFFICULTY_PRESETS[k], lang);
                      return (
                        <option key={k} value={k}>
                          {locP.badge} {locP.label}
                        </option>
                      );
                    })}
                  </select>
                  <div className="text-xs md:text-sm text-slate-300 leading-relaxed">
                    {selectedPreset.description}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-[#0b0f17] border border-[#243044]">
                <div>
                  <label className="block text-xs md:text-sm font-semibold text-slate-300 mb-1.5">
                    {t('setup.entities')}
                  </label>
                  <select
                    value={playerCount}
                    onChange={(e) => setPlayerCount(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#151c28] border border-[#2d3b52] text-sm md:text-base text-slate-100"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
                      const coldWarBlocked = scenarioId === 'cold_war' && n < 3;
                      return (
                        <option key={n} value={n} disabled={coldWarBlocked}>
                          {n === 1
                            ? t('setup.playerOnly')
                            : t('setup.playerPlusAi', { n, ai: n - 1 })}
                          {coldWarBlocked ? ` (${t('setup.coldWarMinAi')})` : ''}
                        </option>
                      );
                    })}
                  </select>
                  {scenarioId === 'cold_war' && (
                    <div className="text-[11px] text-amber-300/90 mt-1">
                      ⚔️ {t('setup.coldWarMinAi')}
                    </div>
                  )}
                </div>
                <div>
                  <label className="text-xs md:text-sm font-semibold text-slate-300 flex items-center gap-1.5 mb-1.5">
                    <span>{t('setup.aiLevel')}</span>
                    <InfoTooltip {...getAiDifficultyTooltip(aiDifficulty)} />
                  </label>
                  <select
                    value={aiDifficulty}
                    onChange={(e) => setAiDifficulty(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#151c28] border border-[#2d3b52] text-sm md:text-base text-slate-100"
                  >
                    {DIFFICULTY_LABELS.map((lbl, idx) => (
                      <option key={lbl} value={idx + 1}>
                        {localizeDifficultyLabel(idx, lbl, lang)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs md:text-sm font-semibold text-slate-300 flex items-center gap-1.5 mb-1.5">
                    <span>{t('setup.mapSize')}</span>
                    <InfoTooltip {...getMapSizeTooltip(mapSize)} />
                  </label>
                  <select
                    value={mapSize}
                    onChange={(e) => setMapSize(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#151c28] border border-[#2d3b52] text-sm md:text-base text-slate-100"
                  >
                    {MAP_SIZES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {localizeMapSizeLabel(m.value, m.label, lang)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* ZAKŁADKA 3: Zasady i Mutatory */}
          {step === 3 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#0b0f17] border border-[#243044] flex flex-col h-full gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm md:text-base font-bold text-slate-200 flex items-center gap-2">
                      <span>{t('setup.victoryCond')}</span>
                      <InfoTooltip
                        {...getVictoryTooltip(victoryMode, dominationThreshold, netWorthTarget)}
                      />
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <select
                      value={victoryMode}
                      onChange={(e) => setVictoryMode(e.target.value as VictoryMode)}
                      className="flex-1 min-w-[190px] bg-[#151c28] border border-[#2d3b52] rounded-xl px-3.5 py-2.5 text-sm md:text-base text-slate-100"
                    >
                      <option value="solo">{t('setup.victorySolo')}</option>
                      <option value="coalition">{t('setup.victoryCoalition')}</option>
                      <option value="billionaire">{t('setup.victoryBillionaire')}</option>
                    </select>
                    {victoryMode === 'billionaire' ? (
                      <select
                        aria-label={t('setup.netWorthTarget')}
                        value={netWorthTarget}
                        onChange={(e) => setNetWorthTarget(Number(e.target.value))}
                        className="bg-[#151c28] border border-amber-500/45 rounded-xl px-3.5 py-2.5 text-amber-300 font-mono font-bold text-sm md:text-base"
                      >
                        {BILLIONAIRE_TARGET_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {lang === 'en' ? opt.enLabel : opt.plLabel}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <select
                        aria-label={t('setup.threshold')}
                        value={dominationThreshold}
                        onChange={(e) => setDominationThreshold(Number(e.target.value))}
                        className="bg-[#151c28] border border-[#2d3b52] rounded-xl px-3.5 py-2.5 text-amber-300 font-mono font-bold text-sm md:text-base"
                      >
                        {DOMINATION_THRESHOLD_OPTIONS.map((pct) => (
                          <option key={pct} value={pct}>
                            {pct}%
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  {victoryMode === 'billionaire' ? (() => {
                    const activeOpt =
                      BILLIONAIRE_TARGET_OPTIONS.find((opt) => opt.value === netWorthTarget) ??
                      BILLIONAIRE_TARGET_OPTIONS[BILLIONAIRE_TARGET_OPTIONS.length - 1];
                    return (
                      <div className="text-xs text-amber-200/85 flex items-center gap-1.5 pt-0.5">
                        <span>⏱️</span>
                        <span>
                          {t('setup.billionaireTimeHint', {
                            time: lang === 'en' ? activeOpt.timeHintEn : activeOpt.timeHintPl,
                          })}
                        </span>
                      </div>
                    );
                  })() : playerCount === 1 ? (
                    <div className="text-xs text-sky-200/90 bg-sky-950/35 border border-sky-500/35 rounded-lg px-2.5 py-1.5 leading-relaxed">
                      {t('setup.soloNoDomNotice')}
                    </div>
                  ) : null}
                </div>

                <div className="p-4 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-3 flex flex-col justify-center">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex-1 text-sm">
                      <DarkToggle
                        checked={disastersEnabled}
                        onChange={setDisastersEnabled}
                        label={t('setup.disasters')}
                      />
                    </div>
                    <InfoTooltip {...getDisastersTooltip(disastersEnabled)} />
                  </div>
                  <div className="pt-2.5 border-t border-[#1e293b] text-sm">
                    <DarkToggle
                      checked={withTutorial}
                      onChange={setWithTutorial}
                      label={t('setup.tutorialToggle')}
                    />
                  </div>
                </div>
              </div>

              {/* Otwarty panel Mutatorów i Przełomów Rynkowych */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm md:text-base font-bold text-slate-100 flex items-center gap-2">
                      <span>{t('setup.mutatorsTitle')}</span>
                      {activeMutatorCount > 0 && (
                        <span className="px-2 py-0.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-300 font-mono text-xs">
                          {t('setup.mutatorsActive', { n: activeMutatorCount })}
                        </span>
                      )}
                    </div>
                    <p className="text-xs md:text-sm text-slate-400 mt-0.5">{t('setup.mutatorsSub')}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {MUTATOR_META.map((m) => (
                    <div
                      key={m.key}
                      className={`p-3.5 rounded-xl border transition-colors flex flex-col justify-between h-full gap-1.5 ${
                        m.featured
                          ? mutators[m.key]
                            ? 'bg-amber-950/35 border-amber-400/70'
                            : 'bg-[#0b0f17] border-amber-500/40'
                          : mutators[m.key]
                            ? 'bg-sky-950/25 border-sky-400/60'
                            : 'bg-[#0b0f17] border-[#243044]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 text-sm">
                          <DarkToggle
                            checked={mutators[m.key]}
                            onChange={(val) =>
                              setMutators((prev) => ({ ...prev, [m.key]: val }))
                            }
                            label={m.label}
                          />
                        </div>
                      </div>
                      {m.featured && (
                        <div className="mt-1.5 inline-block px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/45 text-amber-300 font-mono text-[10px] font-bold">
                          {t('setup.featuredRule')}
                        </div>
                      )}
                      <div className="text-xs text-slate-300 mt-1.5 leading-relaxed">{m.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Zawsze widoczna dolna belka: Mnożnik Nagród, Sklep, nawigacja kroków i przycisk Start */}
        <div className="px-4 sm:px-5 py-2.5 sm:py-3 border-t border-[#243044] bg-[#0b0f17] shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 rounded-b-2xl">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-950/45 via-[#121c2d] to-emerald-950/40 border border-amber-400/50 space-y-0.5">
              <div className="font-bold text-xs sm:text-sm text-amber-200 flex items-center gap-1.5 flex-wrap">
                <span>✨ {t('setup.rewardMult')}</span>
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 font-mono text-amber-300">
                  ×{rewardInfo.totalMultiplier.toFixed(2)} XP &amp;
                </span>
                <MCoinIcon size={15} />
                <span className="font-mono text-amber-300">M</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-300 flex flex-wrap gap-x-2">
                {rewardInfo.breakdown.map((b) => (
                  <span key={b}>• {b}</span>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenShop}
              className="px-3.5 py-2 rounded-xl bg-[#151c28] hover:bg-[#1e293d] border border-amber-400/50 text-amber-200 text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <MCoinIcon size={15} />
              <span>{t('setup.shopBtn', { coins: activeProfile.mCoins })}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="px-3.5 py-2.5 rounded-xl bg-[#151c28] hover:bg-[#1f293d] border border-[#2d3b52] text-slate-200 text-xs sm:text-sm font-semibold cursor-pointer"
              >
                {t('setup.prevStep')}
              </button>
            )}
            {step < 3 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                className="px-3.5 py-2.5 rounded-xl bg-sky-600/25 hover:bg-sky-600/40 border border-sky-400/50 text-sky-200 text-xs sm:text-sm font-bold cursor-pointer"
              >
                {t('setup.nextStep')}
              </button>
            )}
            <button
              type="button"
              disabled={!isRankedLeague && (!archetypeUnlocked || !scenarioUnlocked || Boolean(selectedScenario.mpOnly))}
              onClick={handleLaunch}
              className={`w-full sm:w-auto px-6 py-2.5 rounded-xl font-extrabold text-sm md:text-base shadow-lg cursor-pointer disabled:cursor-not-allowed ${
                isRankedLeague
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-500 disabled:bg-[#1a2233] disabled:text-slate-400 disabled:border disabled:border-[#243044] text-white'
              }`}
            >
              {isRankedLeague
                ? lang === 'en'
                  ? `🏆 Start 1h League (${rankedSpec.weekKey})`
                  : `🏆 Startuj Ligę 1h (${rankedSpec.weekKey})`
                : selectedScenario.mpOnly
                  ? `🌐 ${t('setup.mpOnlyBadge')}`
                  : !archetypeUnlocked || !scenarioUnlocked
                    ? t('setup.launchLocked')
                    : t('setup.launchBtn')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
