import React, { useEffect, useState } from 'react';
import {
  AI_STRATEGY_LABELS,
  BILLIONAIRE_TARGET_OPTIONS,
  DEFAULT_BILLIONAIRE_TARGET,
  DEFAULT_DOMINATION_THRESHOLD,
  DEFAULT_MUTATORS,
  DIFFICULTY_LABELS,
  DIFFICULTY_PRESETS,
  DOMINATION_THRESHOLD_OPTIONS,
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
import { ACHIEVEMENTS, TITLES_CATALOG } from '../../data/achievements';
import { ARCHETYPE_LIST, getArchetypeDefinition } from '../../data/archetypes';
import { getPvPDivisionById } from '../../data/battlePass';
import {
  ARCHETYPE_SHOP_ITEM_ID,
  SCENARIO_SHOP_ITEM_ID,
  SHOP_ITEMS,
  computeRewardMultiplier,
  isArchetypeUnlocked,
  isScenarioUnlocked,
} from '../../data/shopCatalog';
import { toPlayerCard } from '../../engine/profileManager';
import {
  localizeAchievement,
  localizeAiStrategy,
  localizeArchetype,
  localizeDifficultyLabel,
  localizeDifficultyPreset,
  localizeMapSizeLabel,
  localizePvPDivisionLabel,
  localizeScenario,
  localizeTitle,
} from '../../i18n/dataTranslations';
import { useI18n } from '../../i18n/useI18n';
import type {
  ArchetypeId,
  DifficultyPreset,
  LastMpSession,
  LobbyState,
  MutatorFlags,
  PlayerCardProfile,
  ScenarioId,
  UserAccountProfile,
  VictoryMode,
} from '../../engine/types';
import {
  fetchActivePublicLobbies,
  getLastSupabaseLobbyError,
  isSupabaseDirectoryConfigured,
  subscribePublicLobbySignals,
  subscribeSupabaseDirectoryError,
  type PublicLobbyListing,
} from '../../network/lobbyDirectory';
import {
  buildInviteLink,
  getForceTurnRelay,
  getPreferredTransportMode,
  getTurnDiagnostics,
  multiplayerManager,
  normalizeRoomCode,
  setForceTurnRelay,
  setPreferredTransportMode,
  testP2PReadiness,
} from '../../network/multiplayerManager';
import type {
  ConnectionStage,
  NetworkTransportMode,
  P2PReadinessReport,
} from '../../network/multiplayerManager';
import type { MpModeView } from '../../utils/hashRouter';
import { AudioControl } from '../HUD/AudioControl';
import { DarkToggle } from '../HUD/DarkControls';
import { InfoTooltip } from '../HUD/InfoTooltip';
import { LanguageSwitcher } from '../HUD/LanguageSwitcher';
import { MCoinIcon } from '../HUD/MCoinIcon';
import { ReportModal } from './LegalAndReportModal';
import { getProfanityErrorMessage, validateCleanText } from '../../utils/profanityFilter';

interface MultiplayerLobbyProps {
  activeProfile: UserAccountProfile;
  initialRoomCode: string | null;
  activeTab?: MpModeView;
  onChangeTab?: (tab: MpModeView) => void;
  lastMpSession: LastMpSession | null;
  lobbyState: LobbyState | null;
  isHost: boolean;
  localPlayerId: string;
  onCreateRoom: (
    name: string,
    company: string,
    color: string,
    options?: {
      archetype?: ArchetypeId;
      playerCard?: PlayerCardProfile;
      isPublic?: boolean;
      roomName?: string;
      roomPassword?: string;
    }
  ) => Promise<void>;
  onJoinRoom: (
    code: string,
    name: string,
    company: string,
    color: string,
    options?: { archetype?: ArchetypeId; playerCard?: PlayerCardProfile; password?: string }
  ) => Promise<void>;
  onStartMatch: () => void;
  onOpenTutorial?: () => void;
  onOpenShop?: () => void;
  onLeave: () => void;
}

const FRAME_BORDER_CLASSES: Record<string, string> = {
  frame_slate: 'border-[#243044]',
  frame_gold: 'border-amber-400/75',
  frame_emerald: 'border-emerald-400/75',
  frame_crimson: 'border-rose-500/80',
  frame_neon_pulse: 'frame-anim-neon',
  frame_golden_aura: 'frame-anim-gold',
  frame_crimson_matrix: 'frame-anim-crimson',
};

export const MultiplayerLobby: React.FC<MultiplayerLobbyProps> = ({
  activeProfile,
  initialRoomCode,
  activeTab,
  onChangeTab,
  lastMpSession,
  lobbyState,
  isHost,
  localPlayerId,
  onCreateRoom,
  onJoinRoom,
  onStartMatch,
  onOpenTutorial,
  onOpenShop,
  onLeave,
}) => {
  const { lang, t } = useI18n();
  const [internalModeView, setInternalModeView] = useState<MpModeView>(
    activeTab ?? (initialRoomCode ? 'join' : 'choose')
  );
  const modeView: MpModeView = activeTab ?? internalModeView;
  const selectModeTab = (tab: MpModeView) => {
    setInternalModeView(tab);
    setError(null);
    onChangeTab?.(tab);
  };
  const turnDiag = getTurnDiagnostics();
  const supabaseReady = isSupabaseDirectoryConfigured();
  const [isPublicRoom, setIsPublicRoom] = useState(true);
  const [roomNameInput, setRoomNameInput] = useState('Liga Wall Street');
  const [roomPasswordInput, setRoomPasswordInput] = useState('');
  const [joinPasswordInput, setJoinPasswordInput] = useState('');
  const [reportTarget, setReportTarget] = useState<{ targetName?: string; roomCode?: string } | null>(null);
  const [publicLobbies, setPublicLobbies] = useState<PublicLobbyListing[]>([]);
  const [directorySource, setDirectorySource] = useState<'supabase' | 'local'>('local');
  const [directoryError, setDirectoryError] = useState<string | null>(() =>
    getLastSupabaseLobbyError()
  );
  const [loadingLobbies, setLoadingLobbies] = useState(false);
  const [roomCodeInput, setRoomCodeInput] = useState(
    initialRoomCode ?? lastMpSession?.roomCode ?? ''
  );
  const [playerName, setPlayerName] = useState(
    lastMpSession?.playerName ?? (!activeProfile.isGuest ? activeProfile.nick : 'Prezes')
  );
  const [companyName, setCompanyName] = useState(
    lastMpSession?.companyName ?? 'Nexus Capital S.A.'
  );
  const [color, setColor] = useState(lastMpSession?.color ?? PLAYER_COLORS[1]);
  const [archetype, setArchetype] = useState<ArchetypeId>('standard');
  const [mutatorsOpen, setMutatorsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<ConnectionStage>('idle');
  const [stageLabel, setStageLabel] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [guestReady, setGuestReady] = useState(false);
  const [p2pTesting, setP2pTesting] = useState(false);
  const [p2pReport, setP2pReport] = useState<P2PReadinessReport | null>(null);
  const [showDiagnosticsModal, setShowDiagnosticsModal] = useState(false);
  const [transportMode, setTransportModeState] = useState<NetworkTransportMode>(() =>
    getPreferredTransportMode()
  );
  const [forceTurnRelay, setForceTurnRelayState] = useState<boolean>(() => getForceTurnRelay());

  const isEmergencyConnection = transportMode === 'supabase' || forceTurnRelay;

  const handleSelectConnectionMode = (mode: 'standard' | 'emergency') => {
    if (mode === 'standard') {
      setTransportModeState('peerjs');
      setPreferredTransportMode('peerjs');
      setForceTurnRelayState(false);
      setForceTurnRelay(false);
    } else if (supabaseReady) {
      setTransportModeState('supabase');
      setPreferredTransportMode('supabase');
      setForceTurnRelayState(false);
      setForceTurnRelay(false);
    } else {
      setTransportModeState('peerjs');
      setPreferredTransportMode('peerjs');
      setForceTurnRelayState(true);
      setForceTurnRelay(true);
    }
    setP2pReport(null);
  };

  const toggleForceTurnRelay = () => {
    const next = !forceTurnRelay;
    setForceTurnRelayState(next);
    setForceTurnRelay(next);
  };

  const MUTATOR_LIST: { key: keyof MutatorFlags; label: string; desc: string }[] =
    lang === 'en'
      ? [
          { key: 'fogOfWar', label: '🌫️ Fog of War', desc: 'Rival buildings hidden until scanned.' },
          { key: 'noLoans', label: '🚫 No Bank Loans', desc: 'Zero loans or corporate bonds.' },
          { key: 'volatileMarket', label: '📊 Volatile Market', desc: 'Stronger cycles and crashes.' },
          { key: 'freeLocalRoads', label: '🛣️ Free Local Roads', desc: 'Local asphalt segments cost $0.' },
          { key: 'extremeClimate', label: '⛈️ Extreme Climate', desc: 'More disasters & emergency demand.' },
          { key: 'globalBreakthroughs', label: '⚡ Global Breakthroughs', desc: 'Permanent megatrend (+15% XP & M).' },
        ]
      : [
          { key: 'fogOfWar', label: '🌫️ Mgła Wojny Budynków', desc: 'Budynki rywali ukryte do skanu wywiadu.' },
          { key: 'noLoans', label: '🚫 Bez Kredytów', desc: 'Zakaz pożyczek bankowych i obligacji.' },
          { key: 'volatileMarket', label: '📊 Szalona Giełda', desc: 'Mocniejsze cykle i częstsze krachy.' },
          { key: 'freeLocalRoads', label: '🛣️ Darmowe Drogi Lokalne', desc: 'Lokalne odcinki asfaltu za 0 zł.' },
          { key: 'extremeClimate', label: '⛈️ Ekstremalny Klimat', desc: 'Częstsze katastrofy i wyższe wymogi służb.' },
          { key: 'globalBreakthroughs', label: '⚡ Globalne Przełomy Rynkowe', desc: 'Megatrend z Gazety (+15% XP & M).' },
        ];

  useEffect(() => {
    const unsubErr = subscribeSupabaseDirectoryError((err) => setDirectoryError(err));
    multiplayerManager.setCallbacks({
      onConnectionStage: (nextStage, label) => {
        setStage(nextStage);
        setStageLabel(label);
      },
    });
    return () => {
      unsubErr();
      multiplayerManager.setCallbacks({ onConnectionStage: undefined });
    };
  }, []);

  const refreshPublicLobbies = async () => {
    setLoadingLobbies(true);
    try {
      const res = await fetchActivePublicLobbies();
      setPublicLobbies(res.lobbies);
      setDirectorySource(res.source);
      setDirectoryError(res.error);
    } finally {
      setLoadingLobbies(false);
    }
  };

  useEffect(() => {
    if (lobbyState || modeView !== 'browse') return;
    let cancelled = false;
    const syncList = () => {
      void fetchActivePublicLobbies().then((res) => {
        if (!cancelled) {
          setPublicLobbies(res.lobbies);
          setDirectorySource(res.source);
          setDirectoryError(res.error);
        }
      });
    };
    syncList();
    const unsub = subscribePublicLobbySignals(syncList);
    const timer = window.setInterval(syncList, 10_000);
    return () => {
      cancelled = true;
      unsub();
      clearInterval(timer);
    };
  }, [lobbyState, modeView]);

  const localPlayerCard = toPlayerCard(activeProfile);

  const handleCreate = async () => {
    const nickCheck = validateCleanText(playerName, { minLen: 2, maxLen: 24 });
    if (!nickCheck.ok) {
      setError(getProfanityErrorMessage(nickCheck, lang, lang === 'en' ? 'Nickname' : 'Nick'));
      return;
    }
    const compCheck = validateCleanText(companyName, { minLen: 2, maxLen: 36 });
    if (!compCheck.ok) {
      setError(getProfanityErrorMessage(compCheck, lang, lang === 'en' ? 'Company name' : 'Nazwa firmy'));
      return;
    }
    if (isPublicRoom && roomNameInput.trim()) {
      const roomCheck = validateCleanText(roomNameInput, { minLen: 2, maxLen: 42, checkReserved: false });
      if (!roomCheck.ok) {
        setError(getProfanityErrorMessage(roomCheck, lang, lang === 'en' ? 'Room name' : 'Nazwa pokoju'));
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await onCreateRoom(nickCheck.sanitized, compCheck.sanitized, color, {
        playerCard: localPlayerCard,
        isPublic: isPublicRoom,
        roomName: roomNameInput,
        roomPassword: roomPasswordInput.trim() || undefined,
      });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : lang === 'en'
            ? 'Failed to create room.'
            : 'Nie udało się utworzyć pokoju.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleJoinCode = async (targetCode: string, passwordOverride?: string) => {
    const clean = normalizeRoomCode(targetCode);
    if (!clean || clean.length < 5) {
      setError(lang === 'en' ? 'Enter a valid room code (e.g. MD-4821).' : 'Wpisz poprawny kod pokoju (np. MD-4821).');
      return;
    }
    const nickCheck = validateCleanText(playerName, { minLen: 2, maxLen: 24 });
    if (!nickCheck.ok) {
      setError(getProfanityErrorMessage(nickCheck, lang, lang === 'en' ? 'Nickname' : 'Nick'));
      return;
    }
    const compCheck = validateCleanText(companyName, { minLen: 2, maxLen: 36 });
    if (!compCheck.ok) {
      setError(getProfanityErrorMessage(compCheck, lang, lang === 'en' ? 'Company name' : 'Nazwa firmy'));
      return;
    }
    setRoomCodeInput(clean);
    setBusy(true);
    setError(null);
    try {
      await onJoinRoom(clean, nickCheck.sanitized, compCheck.sanitized, color, {
        playerCard: localPlayerCard,
        password: (passwordOverride ?? joinPasswordInput).trim() || undefined,
      });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : lang === 'en'
            ? 'Failed to join room.'
            : 'Nie udało się dołączyć do pokoju.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = () => handleJoinCode(roomCodeInput, joinPasswordInput);

  const handleTestNetwork = async () => {
    setP2pTesting(true);
    const report = await testP2PReadiness();
    setP2pReport(report);
    setP2pTesting(false);
  };

  const handleCopyInvite = () => {
    if (!lobbyState) return;
    const link = buildInviteLink(lobbyState.roomCode, multiplayerManager.currentTransport);
    navigator.clipboard?.writeText(link);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  };

  const diagnosticsFooterBar = (
    <>
      <div className="px-3.5 sm:px-5 py-2 border-t border-[#243044] bg-[#0b0f17] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 rounded-b-2xl">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-300 font-semibold">{t('lobby.transportLabel')}</span>
          {!lobbyState ? (
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#131b2b] border border-[#2d3b52] p-0.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSelectConnectionMode('standard')}
                title={t('lobby.transportP2PHint')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-45 ${
                  !isEmergencyConnection
                    ? 'bg-emerald-600/30 border border-emerald-400/60 text-emerald-100'
                    : 'text-slate-300 hover:text-white border border-transparent'
                }`}
              >
                {t('lobby.transportP2P')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSelectConnectionMode('emergency')}
                title={t('lobby.transportCloudHint')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-45 ${
                  isEmergencyConnection
                    ? 'bg-sky-600/35 border border-sky-400/60 text-sky-100'
                    : 'text-slate-300 hover:text-white border border-transparent'
                }`}
              >
                {t('lobby.transportCloud')}
              </button>
            </div>
          ) : (
            <span className="px-2.5 py-1 rounded-lg border border-[#2d3b52] bg-[#131b2b] text-[11px] font-semibold text-sky-200">
              {multiplayerManager.currentTransport === 'supabase'
                ? t('lobby.transportCloudShort')
                : t('lobby.transportP2P')}
            </span>
          )}
          <InfoTooltip
            title={t('lobby.connectionHelpTitle')}
            description={t('lobby.connectionHelpBody')}
          />
        </div>

        <button
          type="button"
          onClick={() => setShowDiagnosticsModal(true)}
          className="px-2.5 py-1 rounded-lg bg-[#131b2b] hover:bg-[#1a253b] border border-[#2d3b52] text-slate-400 hover:text-slate-200 text-[11px] font-medium transition-colors cursor-pointer"
        >
          {t('lobby.diagToggle')}
        </button>
      </div>

      {showDiagnosticsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowDiagnosticsModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#111827] border border-[#2d3b52] shadow-2xl p-4 space-y-3 text-xs"
          >
            <div className="flex items-start justify-between gap-2 border-b border-[#243044] pb-2">
              <div>
                <h3 className="text-sm font-bold text-slate-100">{t('lobby.p2pDiag')}</h3>
                <p className="text-[11px] text-slate-400">{t('lobby.diagModalDesc')}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowDiagnosticsModal(false)}
                className="w-7 h-7 rounded bg-[#1a2438] text-slate-400 hover:text-white flex items-center justify-center"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#0b0f17] border border-[#243044]">
                <span className="text-slate-400">{t('lobby.turnStatusLabel')}</span>
                <span
                  className={`px-2 py-0.5 rounded border font-mono text-[11px] font-semibold ${
                    turnDiag.configured
                      ? 'bg-emerald-950/50 border-emerald-500/45 text-emerald-300'
                      : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                  }`}
                  title={turnDiag.urls.join(', ')}
                >
                  {turnDiag.configured
                    ? `🟢 ${t('lobby.turnActive', { hosts: turnDiag.hostsLabel || 'TURN' })}`
                    : `🟡 ${t('lobby.turnFallback')}`}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#0b0f17] border border-[#243044]">
                <span className="text-slate-400">{t('lobby.supabaseStatusLabel')}</span>
                <span
                  className={`px-2 py-0.5 rounded border font-mono text-[11px] font-semibold ${
                    directoryError
                      ? 'bg-rose-950/50 border-rose-500/45 text-rose-300'
                      : supabaseReady
                        ? 'bg-sky-950/50 border-sky-500/45 text-sky-300'
                        : 'bg-[#151c28] border-[#243044] text-slate-300'
                  }`}
                  title={directoryError ?? undefined}
                >
                  {directoryError
                    ? `⚠️ ${directoryError}`
                    : supabaseReady
                      ? `🌐 ${t('lobby.supabaseConnected')}`
                      : `📡 ${t('lobby.supabaseLocal')}`}
                </span>
              </div>

              {transportMode === 'peerjs' && !lobbyState && (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#0b0f17] border border-[#243044]">
                  <span className="text-slate-300">{t('lobby.hotspotMode')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={forceTurnRelay}
                    disabled={busy}
                    onClick={toggleForceTurnRelay}
                    title={t('lobby.hotspotHint')}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                      forceTurnRelay
                        ? 'bg-emerald-500/35 border-emerald-400'
                        : 'bg-[#131b2b] border-[#334155]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                        forceTurnRelay
                          ? 'translate-x-4 bg-emerald-400'
                          : 'translate-x-0.5 bg-slate-500'
                      }`}
                    />
                  </button>
                </div>
              )}

              {p2pReport && (
                <div
                  className={`p-2.5 rounded-lg border text-[11px] ${
                    p2pReport.ok
                      ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
                      : 'bg-rose-950/35 border-rose-500/40 text-rose-200'
                  }`}
                >
                  {p2pReport.message} ({p2pReport.latencyMs} ms)
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={p2pTesting}
                onClick={handleTestNetwork}
                className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold disabled:opacity-40 cursor-pointer"
              >
                {p2pTesting ? t('lobby.p2pTesting') : t('lobby.p2pTest')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  // Aktywny Pokój Lobby: 2 kolumny dopasowane do monitora (max-h-[95vh])
  if (lobbyState) {
    const allHumansReady = lobbyState.players.filter((p) => !p.isAI).every((p) => p.ready);
    const humanCount = lobbyState.players.filter((p) => !p.isAI).length;
    const activeScenarioId = lobbyState.scenarioId ?? 'sandbox';
    const isMissileWarfare = activeScenarioId === 'missile_warfare';
    const isColdWar = activeScenarioId === 'cold_war';
    const minPlayersOk = isMissileWarfare
      ? humanCount >= 2
      : isColdWar
        ? lobbyState.players.length >= 2
        : true;
    const activeScenarioDef = localizeScenario(
      SCENARIO_DEFINITIONS.find((s) => s.id === activeScenarioId) ?? SCENARIO_DEFINITIONS[0],
      lang
    );
    const hostScenarioOk = isScenarioUnlocked(
      activeProfile.unlockedCosmetics,
      activeScenarioId,
      isHost ? undefined : lobbyState.hostUnlockedScenarios ?? [activeScenarioId]
    );
    const lobbyRewardMult = computeRewardMultiplier({
      difficultyPreset: lobbyState.difficultyPreset,
      aiDifficulty: lobbyState.aiDifficulty,
      aiCount: lobbyState.players.filter((p) => p.isAI).length,
      mutators: lobbyState.mutators,
      victoryMode: lobbyState.victoryMode,
      dominationThreshold: lobbyState.dominationThreshold,
      netWorthTarget: lobbyState.netWorthTarget,
    });

    return (
      <div className="min-h-dvh w-full bg-[#080c14] text-slate-100 flex flex-col justify-center p-2 sm:p-4 overflow-y-auto overflow-x-hidden">
        <div className="w-full sm:w-[95vw] max-w-[1280px] mx-auto my-auto lg:max-h-[95dvh] rounded-2xl bg-[#111827] border border-[#243044] shadow-2xl flex flex-col lg:overflow-hidden">
          <div className="px-3.5 sm:px-5 py-2.5 border-b border-[#243044] bg-[#0b0f17] flex flex-wrap items-center justify-between gap-2 shrink-0 rounded-t-2xl">
            <div>
              <div className="text-[11px] font-mono text-sky-400 flex items-center gap-2 flex-wrap">
                <span>
                  {multiplayerManager.currentTransport === 'supabase'
                    ? t('lobby.roomHeaderCloud')
                    : t('lobby.roomHeader')}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/45 text-amber-200 font-bold flex items-center gap-1">
                  ✨ ×{lobbyRewardMult.totalMultiplier.toFixed(2)} XP &amp; <MCoinIcon size={12} />M
                </span>
              </div>
              <h2 className="text-lg md:text-xl font-extrabold font-mono text-white tracking-wider flex items-center gap-2 flex-wrap">
                <span>{lobbyState.roomCode}</span>
                {lobbyState.hasPassword && (
                  <span
                    className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 font-sans text-[10px]"
                    title={t('lobby.passwordProtected')}
                  >
                    🔒 PIN
                  </span>
                )}
                {lobbyState.roomName && (
                  <span className="text-xs md:text-sm font-sans font-semibold text-slate-300">
                    · {lobbyState.roomName}
                  </span>
                )}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <AudioControl compact />
              <LanguageSwitcher compact />
              {onOpenShop && (
                <button
                  type="button"
                  onClick={onOpenShop}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-950/40 hover:bg-amber-900/50 border border-amber-400/50 text-amber-200 text-xs font-semibold flex items-center gap-1"
                >
                  <MCoinIcon size={13} />
                  <span>{activeProfile.mCoins} M</span>
                </button>
              )}
              {onOpenTutorial && (
                <button
                  type="button"
                  onClick={onOpenTutorial}
                  className="px-2.5 py-1.5 rounded-lg bg-[#182235] hover:bg-[#22314a] border border-amber-500/40 text-amber-200 text-xs font-semibold"
                >
                  🎓
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyInvite}
                className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
              >
                {copied ? t('lobby.copiedInvite') : t('lobby.copyInvite')}
              </button>
              <button
                type="button"
                onClick={onLeave}
                className="px-2.5 py-1.5 rounded-lg bg-[#1c2434] hover:bg-rose-950/60 text-xs text-slate-300"
              >
                {t('lobby.leave')}
              </button>
            </div>
          </div>

          <div className="flex-1 lg:overflow-y-auto p-3.5 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4 text-xs">
            {/* LEWA KOLUMNA: Ustawienia Hosta */}
            <div className="lg:col-span-6 space-y-3">
              {isHost && (
                <div className="p-2 rounded-lg bg-amber-950/30 border border-amber-500/35 text-[11px] text-amber-200">
                  ⚠️ {t('lobby.hostWarning')}
                </div>
              )}

              <div className="p-3 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="text-slate-400 flex items-center gap-1 mb-1 text-[11px]">
                      <span>{t('lobby.tempo')}</span>
                      <InfoTooltip {...getTempoTooltip(lobbyState.mode)} />
                    </label>
                    <select
                      disabled={!isHost}
                      value={lobbyState.mode}
                      onChange={(e) =>
                        multiplayerManager.updateLobbySettings({
                          mode: e.target.value as 'mp_fast' | 'mp_long',
                        })
                      }
                      className="w-full bg-[#151c28] border border-[#2d3b52] rounded px-2 py-1.5 text-slate-100 disabled:opacity-70"
                    >
                      <option value="mp_fast">{t('lobby.mpFast')}</option>
                      <option value="mp_long">{t('lobby.mpLong')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400 flex items-center gap-1 mb-1 text-[11px]">
                      <span>{t('setup.mapSize')}</span>
                      <InfoTooltip {...getMapSizeTooltip(lobbyState.mapSize)} />
                    </label>
                    <select
                      disabled={!isHost}
                      value={lobbyState.mapSize}
                      onChange={(e) =>
                        multiplayerManager.updateLobbySettings({ mapSize: Number(e.target.value) })
                      }
                      className="w-full bg-[#151c28] border border-[#2d3b52] rounded px-2 py-1.5 text-slate-100 disabled:opacity-70"
                    >
                      {MAP_SIZES.map((m) => (
                        <option key={m.value} value={m.value}>
                          {localizeMapSizeLabel(m.value, m.label, lang)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400 flex items-center gap-1 mb-1 text-[11px]">
                      <span>{t('setup.aiLevel')}</span>
                      <InfoTooltip {...getAiDifficultyTooltip(lobbyState.aiDifficulty)} />
                    </label>
                    <select
                      disabled={!isHost}
                      value={lobbyState.aiDifficulty}
                      onChange={(e) =>
                        multiplayerManager.updateLobbySettings({
                          aiDifficulty: Number(e.target.value),
                        })
                      }
                      className="w-full bg-[#151c28] border border-[#2d3b52] rounded px-2 py-1.5 text-slate-100 disabled:opacity-70"
                    >
                      {DIFFICULTY_LABELS.map((d, idx) => (
                        <option key={d} value={idx + 1}>
                          {localizeDifficultyLabel(idx, d, lang)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#1e293b]">
                  <div>
                    <label className="text-slate-400 flex items-center gap-1 mb-1 text-[11px]">
                      <span>{t('lobby.difficultyPvP')}</span>
                      <InfoTooltip
                        {...getDifficultyPresetTooltip(lobbyState.difficultyPreset ?? 'standard')}
                      />
                    </label>
                    <select
                      disabled={!isHost}
                      value={lobbyState.difficultyPreset ?? 'standard'}
                      onChange={(e) =>
                        multiplayerManager.updateLobbySettings({
                          difficultyPreset: e.target.value as DifficultyPreset,
                        })
                      }
                      className="w-full bg-[#151c28] border border-[#2d3b52] rounded px-2 py-1.5 text-slate-100 disabled:opacity-70"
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
                  </div>

                  <div>
                    <label className="text-slate-400 flex items-center gap-1 mb-1 text-[11px]">
                      <span>{t('lobby.scenario')}</span>
                      <InfoTooltip {...getScenarioTooltip(activeScenarioId)} />
                    </label>
                    <select
                      disabled={!isHost}
                      value={activeScenarioId}
                      onChange={(e) => {
                        const nextSc = e.target.value as ScenarioId;
                        if (isHost && !isScenarioUnlocked(activeProfile.unlockedCosmetics, nextSc)) {
                          return;
                        }
                        multiplayerManager.updateLobbySettings({ scenarioId: nextSc });
                      }}
                      className="w-full bg-[#151c28] border border-[#2d3b52] rounded px-2 py-1.5 text-slate-100 disabled:opacity-70"
                    >
                      {SCENARIO_DEFINITIONS.map((sc) => {
                        const locSc = localizeScenario(sc, lang);
                        const unlockedForSelector =
                          !isHost || isScenarioUnlocked(activeProfile.unlockedCosmetics, sc.id);
                        const reqId = SCENARIO_SHOP_ITEM_ID[sc.id];
                        const price = SHOP_ITEMS.find(
                          (it) => reqId && it.unlockIdsGranted.includes(reqId)
                        )?.priceMCoins;
                        return (
                          <option key={sc.id} value={sc.id} disabled={isHost && !unlockedForSelector}>
                            {locSc.icon} {locSc.name}
                            {isHost && !unlockedForSelector && price ? ` 🔒 (${price} M)` : ''}
                          </option>
                        );
                      })}
                    </select>
                    {!isHost && (
                      <div className="text-[10px] text-emerald-300/85 mt-0.5">
                        {t('lobby.hostSharesScenario')}
                      </div>
                    )}
                    {activeScenarioDef.rulesPl && activeScenarioDef.rulesPl.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {activeScenarioDef.rulesPl.map((rule) => (
                          <span
                            key={rule}
                            className={`px-1.5 py-0.5 rounded text-[10px] border ${
                              isMissileWarfare
                                ? 'bg-rose-500/12 border-rose-400/35 text-rose-200'
                                : 'bg-sky-500/10 border-sky-400/30 text-sky-200'
                            }`}
                          >
                            {rule}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#1e293b]">
                  <div className={!isHost ? 'opacity-70 pointer-events-none' : ''}>
                    <DarkToggle
                      checked={lobbyState.isPublic ?? false}
                      onChange={(val) => multiplayerManager.updateLobbySettings({ isPublic: val })}
                      label={t('lobby.publicToggle')}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className={!isHost ? 'opacity-70 pointer-events-none flex-1' : 'flex-1'}>
                      <DarkToggle
                        checked={lobbyState.disastersEnabled ?? false}
                        onChange={(val) =>
                          multiplayerManager.updateLobbySettings({ disastersEnabled: val })
                        }
                        label={t('lobby.disasters')}
                      />
                    </div>
                    <InfoTooltip {...getDisastersTooltip(lobbyState.disastersEnabled ?? false)} />
                  </div>
                </div>

                <div className="pt-2 border-t border-[#1e293b] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-400 flex items-center gap-1">
                      <span>{t('setup.victoryCond')}</span>
                      <InfoTooltip
                        {...getVictoryTooltip(
                          lobbyState.victoryMode ?? 'solo',
                          lobbyState.dominationThreshold ?? DEFAULT_DOMINATION_THRESHOLD,
                          lobbyState.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET
                        )}
                      />
                    </span>
                    <div className="flex items-center gap-1.5">
                      <select
                        disabled={!isHost}
                        value={lobbyState.victoryMode ?? 'solo'}
                        onChange={(e) =>
                          multiplayerManager.updateLobbySettings({
                            victoryMode: e.target.value as VictoryMode,
                          })
                        }
                        className="bg-[#151c28] border border-[#2d3b52] rounded px-2 py-1 text-slate-100 disabled:opacity-70"
                      >
                        <option value="solo">{t('setup.victorySolo')}</option>
                        <option value="coalition">{t('setup.victoryCoalition')}</option>
                        <option value="billionaire">{t('setup.victoryBillionaire')}</option>
                      </select>
                      {lobbyState.victoryMode === 'billionaire' ? (
                        <select
                          aria-label={t('lobby.netWorthTarget')}
                          disabled={!isHost}
                          value={lobbyState.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET}
                          onChange={(e) =>
                            multiplayerManager.updateLobbySettings({
                              netWorthTarget: Number(e.target.value),
                            })
                          }
                          className="bg-[#151c28] border border-amber-500/45 rounded px-2 py-1 text-amber-300 font-mono font-semibold disabled:opacity-70"
                        >
                          {BILLIONAIRE_TARGET_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {lang === 'en' ? opt.enLabel : opt.plLabel}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <select
                          aria-label={t('lobby.domThreshold')}
                          disabled={!isHost}
                          value={lobbyState.dominationThreshold ?? DEFAULT_DOMINATION_THRESHOLD}
                          onChange={(e) =>
                            multiplayerManager.updateLobbySettings({
                              dominationThreshold: Number(e.target.value),
                            })
                          }
                          className="bg-[#151c28] border border-[#2d3b52] rounded px-2 py-1 text-amber-300 font-mono font-semibold disabled:opacity-70"
                        >
                          {DOMINATION_THRESHOLD_OPTIONS.map((pct) => (
                            <option key={pct} value={pct}>
                              {pct}%
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                  {lobbyState.victoryMode === 'billionaire' ? (() => {
                    const activeOpt =
                      BILLIONAIRE_TARGET_OPTIONS.find(
                        (opt) => opt.value === (lobbyState.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET)
                      ) ?? BILLIONAIRE_TARGET_OPTIONS[BILLIONAIRE_TARGET_OPTIONS.length - 1];
                    return (
                      <div className="text-[11px] text-amber-200/85 flex items-center gap-1.5">
                        <span>⏱️</span>
                        <span>
                          {t('setup.billionaireTimeHint', {
                            time: lang === 'en' ? activeOpt.timeHintEn : activeOpt.timeHintPl,
                          })}
                        </span>
                      </div>
                    );
                  })() : lobbyState.players.length <= 1 ? (
                    <div className="text-[11px] text-sky-200/90 bg-sky-950/35 border border-sky-500/35 rounded px-2 py-1">
                      {t('setup.soloNoDomNotice')}
                    </div>
                  ) : null}
                </div>

                {/* Mutatory */}
                <div className="rounded-lg bg-[#111827] border border-[#243044] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setMutatorsOpen((v) => !v)}
                    className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[#161f32]"
                  >
                    <span className="font-semibold text-slate-200">
                      {t('setup.mutatorsTitle')}{' '}
                      {Object.values(lobbyState.mutators ?? DEFAULT_MUTATORS).filter(Boolean).length >
                        0 && (
                        <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono text-[10px]">
                          {t('setup.mutatorsActive', {
                            n: Object.values(lobbyState.mutators ?? DEFAULT_MUTATORS).filter(Boolean)
                              .length,
                          })}
                        </span>
                      )}
                    </span>
                    <span className="text-slate-400">{mutatorsOpen ? '▲' : '▼'}</span>
                  </button>
                  {mutatorsOpen && (
                    <div className="px-2.5 pb-2.5 pt-2 border-t border-[#1e293b] grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {MUTATOR_LIST.map((m) => {
                        const activeMut = lobbyState.mutators ?? DEFAULT_MUTATORS;
                        return (
                          <div
                            key={m.key}
                            className={`p-2 rounded bg-[#0b0f17] border border-[#243044] flex flex-col justify-between h-full gap-1 ${
                              !isHost ? 'opacity-75 pointer-events-none' : ''
                            }`}
                          >
                            <DarkToggle
                              checked={Boolean(activeMut[m.key])}
                              onChange={(val) =>
                                multiplayerManager.updateLobbySettings({
                                  mutators: { ...activeMut, [m.key]: val },
                                })
                              }
                              label={m.label}
                            />
                            <div className="text-[10px] text-slate-400">{m.desc}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* PRAWA KOLUMNA: Uczestnicy, Własny Archetyp, Gotowy/Start */}
            <div className="lg:col-span-6 flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-300 uppercase text-[11px]">
                    {t('lobby.participants', {
                      count: lobbyState.players.length,
                      max: lobbyState.maxPlayers,
                    })}
                  </span>
                  {isHost && (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={isMissileWarfare || lobbyState.players.length >= lobbyState.maxPlayers}
                        onClick={() => multiplayerManager.toggleAISlot(true)}
                        title={isMissileWarfare ? t('lobby.missileNoAi') : undefined}
                        className="px-2 py-1 rounded bg-[#182235] border border-sky-500/40 text-sky-300 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {t('lobby.addAi')}
                      </button>
                      <button
                        type="button"
                        disabled={!lobbyState.players.some((p) => p.isAI)}
                        onClick={() => multiplayerManager.toggleAISlot(false)}
                        className="px-2 py-1 rounded bg-[#1c2434] text-rose-300 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {t('lobby.removeAi')}
                      </button>
                    </div>
                  )}
                </div>
                {isMissileWarfare && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-rose-950/55 border border-rose-500/45 text-[11px] text-rose-200">
                    🚀 {t('lobby.missileNoAi')}
                  </div>
                )}

                {!isMissileWarfare && !lobbyState.players.some((p) => p.isAI) && lobbyState.players.length <= 1 && (
                  <div className="text-[11px] text-slate-400 bg-[#0b0f17] border border-[#1e293b] rounded-lg px-2.5 py-1.5">
                    🤖 {t('lobby.soloBotsHint')}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                  {lobbyState.players.map((p) => {
                    const card = p.playerCard;
                    const frameClass =
                      (card && FRAME_BORDER_CLASSES[card.frameId]) || 'border-[#243044]';
                    const rawTitleObj = card
                      ? TITLES_CATALOG.find((tl) => tl.id === card.titleId)
                      : undefined;
                    const titleObj = rawTitleObj ? localizeTitle(rawTitleObj, lang) : undefined;
                    const pArch = localizeArchetype(getArchetypeDefinition(p.archetype), lang);
                    const badges = (card?.pinnedBadgeIds ?? [])
                      .map((bid) => ACHIEVEMENTS.find((a) => a.id === bid))
                      .filter(Boolean)
                      .map((b) => (b ? localizeAchievement(b, lang) : b));

                    return (
                      <div
                        key={p.id}
                        className={`p-2.5 rounded-xl bg-[#0b0f17] border-2 ${frameClass} flex items-center justify-between h-full gap-2`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {card ? (
                            <div
                              className="w-7 h-7 rounded-lg bg-[#151c28] border flex items-center justify-center text-sm shrink-0"
                              style={{ borderColor: p.color }}
                            >
                              {card.avatar}
                            </div>
                          ) : (
                            <span
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{ backgroundColor: p.color }}
                            />
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-100 truncate flex items-center gap-1 flex-wrap text-[11px]">
                              <span className="truncate">
                                {(card?.prestigeLevel ?? 0) > 0
                                  ? '★'.repeat(Math.min(3, card?.prestigeLevel ?? 0)) + ' '
                                  : ''}
                                {p.companyName} {p.id === localPlayerId && `(${t('common.you')})`}
                              </span>
                              {card && (
                                <span className="px-1 py-0.2 rounded bg-amber-500/15 text-amber-300 font-mono text-[9px]">
                                  L{card.level}
                                </span>
                              )}
                              {card?.pvpDivisionId && !p.isAI && (() => {
                                const div = getPvPDivisionById(card.pvpDivisionId);
                                return (
                                  <span
                                    className={`px-1 rounded border text-[9px] font-semibold ${div.badgeClass}`}
                                  >
                                    {div.icon}
                                  </span>
                                );
                              })()}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {p.name}
                              {titleObj ? ` · ${titleObj.label}` : ''} ·{' '}
                              {p.isHost
                                ? 'HOST'
                                : p.isAI
                                  ? localizeAiStrategy(
                                      p.aiStrategy ?? 'industrialist',
                                      AI_STRATEGY_LABELS[p.aiStrategy ?? 'industrialist'],
                                      lang
                                    )
                                  : 'Online'}
                            </div>
                            <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                              <span className="px-1.5 py-0.2 rounded bg-[#151c28] border border-[#243044] text-[9px] text-sky-300">
                                {pArch.icon} {pArch.shortName}
                              </span>
                              {badges.slice(0, 2).map(
                                (b) =>
                                  b && (
                                    <span key={b.id} title={b.name} className="text-[10px]">
                                      {b.badgeEmoji}
                                    </span>
                                  )
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[9px] shrink-0 ${
                              p.ready
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                            }`}
                          >
                            {p.ready ? t('lobby.ready') : t('lobby.waiting')}
                          </span>
                          {!p.isAI && p.id !== localPlayerId && (
                            <button
                              type="button"
                              title={t('report.playerBtn')}
                              onClick={() =>
                                setReportTarget({
                                  targetName: p.name,
                                  roomCode: lobbyState.roomCode,
                                })
                              }
                              className="px-1.5 py-0.5 rounded bg-[#151c28] hover:bg-rose-950/50 border border-[#243044] hover:border-rose-500/40 text-slate-400 hover:text-rose-300 text-[10px]"
                            >
                              🚩
                            </button>
                          )}
                          {isHost && !p.isHost && !p.isAI && (
                            <button
                              type="button"
                              title={t('lobby.kickPlayer')}
                              onClick={() => multiplayerManager.kickPlayer(p.id)}
                              className="px-1.5 py-0.5 rounded bg-rose-950/45 hover:bg-rose-600 border border-rose-500/40 text-rose-200 hover:text-white text-[10px] font-bold"
                            >
                              👢
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {!lobbyState.gameStarted && (() => {
                const myLobbyEntry = lobbyState.players.find((pl) => pl.id === localPlayerId);
                const activeArch = myLobbyEntry?.archetype ?? archetype;
                const archLocked = !isHost && guestReady;
                const archDef = localizeArchetype(getArchetypeDefinition(activeArch), lang);
                return (
                  <div className="p-2.5 rounded-xl bg-[#0b0f17] border border-amber-500/40 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-slate-200 font-semibold flex items-center gap-1.5">
                        <span>{t('lobby.yourArchetype')}</span>
                        <InfoTooltip {...getArchetypeTooltip(activeArch)} />
                      </label>
                      <select
                        disabled={archLocked}
                        value={activeArch}
                        onChange={(e) => {
                          const nextArch = e.target.value as ArchetypeId;
                          if (!isArchetypeUnlocked(activeProfile.unlockedCosmetics, nextArch)) {
                            return;
                          }
                          setArchetype(nextArch);
                          multiplayerManager.updateLocalLobbyProfile({
                            archetype: nextArch,
                            playerCard: localPlayerCard,
                          });
                        }}
                        className="bg-[#151c28] border border-amber-500/45 rounded px-2 py-1 text-amber-200 font-semibold disabled:opacity-55"
                      >
                        {ARCHETYPE_LIST.map((a) => {
                          const locA = localizeArchetype(a, lang);
                          const unlocked = isArchetypeUnlocked(
                            activeProfile.unlockedCosmetics,
                            a.id
                          );
                          const reqId = ARCHETYPE_SHOP_ITEM_ID[a.id];
                          const price = SHOP_ITEMS.find(
                            (it) => reqId && it.unlockIdsGranted.includes(reqId)
                          )?.priceMCoins;
                          return (
                            <option key={a.id} value={a.id} disabled={!unlocked}>
                              {locA.icon} {locA.name}
                              {!unlocked && price ? ` 🔒 (${price} M)` : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                      <span>{archDef.tagline}</span>
                      <div className="flex items-center gap-2">
                        {onOpenShop && (
                          <button
                            type="button"
                            onClick={onOpenShop}
                            className="text-amber-300 hover:text-amber-200 underline font-semibold"
                          >
                            {t('lobby.unlockInShop')}
                          </button>
                        )}
                        {archLocked && (
                          <span className="text-amber-300 font-medium">
                            {t('lobby.lockedAfterReady')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {!isHost ? (
                <div className="flex flex-col sm:flex-row gap-2.5 items-center justify-between pt-1">
                  <div className="text-[11px] text-slate-400">
                    {lobbyState.gameStarted
                      ? t('lobby.guestStarted')
                      : t('lobby.guestWaiting')}
                  </div>
                  {lobbyState.gameStarted ? (
                    <button
                      type="button"
                      onClick={() => multiplayerManager.requestFullSync()}
                      className="w-full sm:w-auto px-4 py-2 rounded-xl font-bold text-xs bg-sky-600 hover:bg-sky-500 text-white"
                    >
                      {t('lobby.fetchState')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !guestReady;
                        const myEntry = lobbyState.players.find((pl) => pl.id === localPlayerId);
                        const syncedArch = myEntry?.archetype ?? archetype;
                        setGuestReady(next);
                        multiplayerManager.sendGuestReady(next, playerName, companyName, color, {
                          archetype: syncedArch,
                          playerCard: localPlayerCard,
                        });
                      }}
                      className={`w-full sm:w-auto px-5 py-2.5 rounded-xl font-bold text-sm ${
                        guestReady
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      }`}
                    >
                      {guestReady ? t('lobby.readyUndoBtn') : t('lobby.readyBtn')}
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!allHumansReady || !hostScenarioOk || !minPlayersOk}
                  onClick={onStartMatch}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-sm shadow-lg cursor-pointer disabled:cursor-not-allowed"
                >
                  {!hostScenarioOk
                    ? t('lobby.scenarioNeedsShop')
                    : !minPlayersOk
                      ? isMissileWarfare
                        ? t('lobby.missileMinHumans')
                        : t('lobby.coldWarMinPlayers')
                      : allHumansReady
                        ? lobbyState.victoryMode === 'billionaire'
                          ? t('lobby.startMatchBillionaire', {
                              target: formatBillionaireTargetLabel(
                                lobbyState.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET,
                                lang
                              ),
                            })
                          : t('lobby.startMatch')
                        : t('lobby.waitReady')}
                </button>
              )}
            </div>
          </div>
          {diagnosticsFooterBar}
        </div>
        {reportTarget && (
          <ReportModal
            defaultCategory="player"
            defaultTargetName={reportTarget.targetName}
            defaultRoomCode={reportTarget.roomCode}
            onClose={() => setReportTarget(null)}
          />
        )}
      </div>
    );
  }

  // Widok przed pokojem (2 kolumny dopasowane do monitora i urządzeń mobilnych)
  return (
    <div className="min-h-dvh w-full bg-[#080c14] text-slate-100 flex flex-col justify-center p-2 sm:p-4 overflow-y-auto overflow-x-hidden">
      <div className="w-full sm:w-[95vw] max-w-[1220px] mx-auto my-auto lg:max-h-[94dvh] rounded-2xl bg-[#111827] border border-[#243044] shadow-2xl flex flex-col lg:overflow-hidden">
        <div className="px-4 sm:px-5 py-2.5 sm:py-3 border-b border-[#243044] bg-[#0b0f17] flex flex-wrap items-center justify-between gap-2 shrink-0 rounded-t-2xl">
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl 2xl:text-2xl font-extrabold text-white tracking-tight">
              {t('lobby.title')}
            </h2>
            <p className="text-[11px] sm:text-xs 2xl:text-sm text-slate-400">{t('lobby.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <AudioControl compact />
            <LanguageSwitcher compact />
            {onOpenTutorial && (
              <button
                type="button"
                onClick={onOpenTutorial}
                className="px-2.5 py-1.5 rounded-xl bg-[#182235] border border-amber-500/40 text-amber-200 text-xs sm:text-sm font-semibold cursor-pointer"
              >
                🎓
              </button>
            )}
            <button
              type="button"
              onClick={onLeave}
              className="px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl bg-[#1a2438] hover:bg-[#24314a] text-xs sm:text-sm text-slate-200 font-semibold cursor-pointer"
            >
              {t('common.back')}
            </button>
          </div>
        </div>

        <div className="flex-1 lg:overflow-y-auto p-3.5 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs md:text-sm">
          {/* LEWA KOLUMNA: Profil Prezesa do Pokoju */}
          <div className="lg:col-span-5 space-y-4">
            <div>
              <label className="block text-slate-300 font-semibold mb-1.5">{t('lobby.yourNick')}</label>
              <input
                type="text"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0b0f17] border border-[#243044] text-slate-100 text-sm md:text-base"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-semibold mb-1.5">{t('lobby.companyName')}</label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0b0f17] border border-[#243044] text-slate-100 text-sm md:text-base"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-semibold mb-2">{t('lobby.color')}</label>
              <div className="flex flex-wrap gap-2.5">
                {PLAYER_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={`w-8 h-8 rounded-xl border-2 cursor-pointer transition-transform ${
                      color === c ? 'border-white scale-110 shadow-lg' : 'border-transparent opacity-65 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            {/* Krótka, przyjazna informacja o wybranym trybie połączenia */}
            <div className="p-3.5 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-slate-200">
                  {isEmergencyConnection ? t('lobby.transportCloud') : t('lobby.transportP2P')}
                </div>
                <InfoTooltip
                  title={t('lobby.connectionHelpTitle')}
                  description={t('lobby.connectionHelpBody')}
                />
              </div>
              <p className="text-slate-400 leading-relaxed">
                {isEmergencyConnection ? t('lobby.transportCloudHint') : t('lobby.transportP2PHint')}
              </p>
            </div>
          </div>

          {/* PRAWA KOLUMNA: Zakładki Stwórz / Otwarte Sesje / Dołącz */}
          <div className="lg:col-span-7 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => selectModeTab('choose')}
                  className={`py-2.5 px-2 rounded-xl text-xs md:text-sm font-bold border transition-colors cursor-pointer ${
                    modeView === 'choose'
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                      : 'bg-[#0b0f17] border-[#243044] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('lobby.tabCreate')}
                </button>
                <button
                  type="button"
                  onClick={() => selectModeTab('browse')}
                  className={`py-2.5 px-2 rounded-xl text-xs md:text-sm font-bold border transition-colors cursor-pointer ${
                    modeView === 'browse'
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-[#0b0f17] border-[#243044] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('lobby.tabBrowse')}
                </button>
                <button
                  type="button"
                  onClick={() => selectModeTab('join')}
                  className={`py-2.5 px-2 rounded-xl text-xs md:text-sm font-bold border transition-colors cursor-pointer ${
                    modeView === 'join'
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-[#0b0f17] border-[#243044] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('lobby.tabJoin')}
                </button>
              </div>

              {modeView === 'choose' && (
                <div className="p-3.5 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-3">
                  <DarkToggle
                    checked={isPublicRoom}
                    onChange={setIsPublicRoom}
                    label={t('lobby.publicToggle')}
                  />
                  {isPublicRoom && (
                    <div>
                      <label className="block text-slate-400 mb-1">
                        {t('lobby.roomNameLabel')}
                      </label>
                      <input
                        type="text"
                        maxLength={42}
                        value={roomNameInput}
                        onChange={(e) => setRoomNameInput(e.target.value)}
                        placeholder="Liga Wall Street #1"
                        className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-[#243044] text-slate-100"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-slate-400 mb-1">
                      🔒 {t('lobby.roomPasswordOptional')}
                    </label>
                    <input
                      type="password"
                      maxLength={24}
                      value={roomPasswordInput}
                      onChange={(e) => setRoomPasswordInput(e.target.value)}
                      placeholder={t('lobby.roomPasswordPlaceholder')}
                      className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-[#243044] text-slate-100"
                    />
                  </div>
                </div>
              )}

              {modeView === 'browse' && (
                <div className="p-3 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-amber-200">
                      {t('lobby.openRoomsTitle', { n: publicLobbies.length })}
                    </div>
                    <button
                      type="button"
                      disabled={loadingLobbies}
                      onClick={() => void refreshPublicLobbies()}
                      className="px-2.5 py-1 rounded bg-[#182235] hover:bg-[#22304a] border border-[#2d3b52] text-slate-200 text-[11px]"
                    >
                      {loadingLobbies ? t('lobby.searching') : t('lobby.refresh')}
                    </button>
                  </div>

                  {publicLobbies.length === 0 ? (
                    <div className="py-6 text-center text-slate-400 text-[11px] space-y-1">
                      <div>{t('lobby.noOpenRooms')}</div>
                      <div className="text-slate-500">{t('lobby.noOpenRoomsHint')}</div>
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {publicLobbies.map((rm) => {
                        const div = getPvPDivisionById(rm.hostDivision);
                        const rawSc = SCENARIO_DEFINITIONS.find((s) => s.id === rm.scenarioId);
                        const sc = rawSc ? localizeScenario(rawSc, lang) : undefined;
                        const preset = localizeDifficultyPreset(
                          DIFFICULTY_PRESETS[rm.difficultyPreset] ?? DIFFICULTY_PRESETS.standard,
                          lang
                        );
                        return (
                          <div
                            key={rm.roomCode}
                            className="p-2.5 rounded-lg bg-[#111827] border border-[#243044] flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                                <span className="truncate">{rm.roomName}</span>
                                {rm.hasPassword && (
                                  <span
                                    className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[10px]"
                                    title={t('lobby.passwordProtected')}
                                  >
                                    🔒
                                  </span>
                                )}
                                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/40 font-mono text-[10px] text-sky-300">
                                  {rm.roomCode}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 font-mono text-[10px]">
                                  ×{rm.rewardMultiplier.toFixed(2)}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                                <span>
                                  Host:{' '}
                                  {rm.hostPrestige > 0
                                    ? '★'.repeat(Math.min(3, rm.hostPrestige)) + ' '
                                    : ''}
                                  {rm.hostName}
                                </span>
                                <span className={`px-1 rounded border ${div.badgeClass}`}>
                                  {div.icon} {localizePvPDivisionLabel(div.id, div.label, lang)}
                                </span>
                                <span>· {sc?.icon} {sc?.name ?? rm.scenarioId}</span>
                                <span>· {preset.badge} {preset.label}</span>
                                <span>· {rm.mapSize}×{rm.mapSize}</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className="px-2 py-0.5 rounded bg-[#0b0f17] border border-[#243044] font-mono text-[11px] text-emerald-300">
                                {rm.playerCount}/{rm.maxPlayers}
                              </span>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (rm.hasPassword && !joinPasswordInput.trim()) {
                                    setRoomCodeInput(rm.roomCode);
                                    selectModeTab('join');
                                    setError(
                                      lang === 'en'
                                        ? 'This room requires a Password / PIN. Enter it below and join.'
                                        : 'Ten pokój wymaga hasła / kodu PIN. Wpisz go poniżej i dołącz.'
                                    );
                                    return;
                                  }
                                  void handleJoinCode(rm.roomCode);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-[11px]"
                              >
                                {t('lobby.joinBtn')}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {directoryError && (
                    <div className="p-2.5 rounded-lg bg-rose-950/45 border border-rose-500/50 text-rose-200 text-[11px] font-mono break-words">
                      ⚠️ {directoryError}
                    </div>
                  )}

                  <div className="pt-1 text-[10px] text-slate-500 border-t border-[#1e293b]">
                    {directorySource === 'supabase' ? t('lobby.dirSupabase') : t('lobby.dirLocal')}
                  </div>
                </div>
              )}

              {modeView === 'join' && (
                <div className="p-3.5 rounded-xl bg-[#0b0f17] border border-[#243044] space-y-3">
                  <div>
                    <label className="block text-slate-400 mb-1.5">{t('lobby.roomCodeLabel')}</label>
                    <input
                      type="text"
                      value={roomCodeInput}
                      onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                      placeholder="np. MD-4821"
                      className="w-full px-3 py-2.5 rounded-lg bg-[#111827] border border-sky-500/40 font-mono text-base text-amber-300 tracking-wider uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">
                      🔒 {t('lobby.roomPasswordOptional')}
                    </label>
                    <input
                      type="password"
                      maxLength={24}
                      value={joinPasswordInput}
                      onChange={(e) => setJoinPasswordInput(e.target.value)}
                      placeholder={t('lobby.roomPasswordPlaceholder')}
                      className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-[#243044] text-slate-100"
                    />
                  </div>
                </div>
              )}

              {busy && stage !== 'idle' && (
                <div className="p-2.5 rounded-lg bg-sky-950/35 border border-sky-500/40 text-sky-200 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-400 animate-ping shrink-0" />
                  <span>{stageLabel}</span>
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 space-y-2">
                  <div>⚠️ {error}</div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={modeView === 'choose' ? handleCreate : handleJoin}
                    className="px-3 py-1 rounded bg-rose-600/35 hover:bg-rose-600/55 border border-rose-400/50 text-rose-100 font-semibold"
                  >
                    {t('lobby.retry')}
                  </button>
                </div>
              )}
            </div>

            {modeView === 'choose' ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleCreate}
                className="w-full py-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold text-sm md:text-base cursor-pointer"
              >
                {busy ? t('lobby.creating') : t('lobby.createBtn')}
              </button>
            ) : modeView === 'join' ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleJoin}
                className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-sm md:text-base cursor-pointer"
              >
                {busy ? t('lobby.joining') : t('lobby.joinRoomBtn')}
              </button>
            ) : null}
          </div>
        </div>
        {diagnosticsFooterBar}
      </div>
    </div>
  );
};
