import Peer from 'peerjs';
import type { DataConnection, PeerOptions } from 'peerjs';
import {
  AI_STRATEGY_LABELS,
  DEFAULT_BILLIONAIRE_TARGET,
  DEFAULT_MUTATORS,
  PLAYER_COLORS,
} from '../config/gameConfig';
import { computeRewardMultiplier } from '../data/shopCatalog';
import { stripTechTreeFromBuilding } from '../engine/buildingTechUtils';
import { getCurrentLanguage } from '../i18n';
import { getProfanityErrorMessage, validateCleanText } from '../utils/profanityFilter';
import type {
  AIStrategy,
  ArchetypeId,
  GameState,
  LobbyPlayer,
  LobbyState,
  PlayerAction,
  PlayerCardProfile,
  Plot,
  PvPDivisionId,
  ScenarioId,
  VictoryMode,
} from '../engine/types';
import {
  PUBLIC_LOBBY_HEARTBEAT_MS,
  getKnownLobbyTransport,
  isSupabaseDirectoryConfigured,
  publishOrHeartbeatPublicLobby,
  removePublicLobby,
} from './lobbyDirectory';
import {
  SupabaseRealtimeRoom,
  isSupabaseRealtimeConfigured,
  testSupabaseRealtimeReadiness,
  type SupabasePeerConnection,
} from './supabaseTransport';

export type SyncHealthStatus = 'stable' | 'slow_host';

export interface CompactBuildingMetricPatch {
  p: string; // plotId
  r: number; // revenue
  n: number; // netProfit
  c: number; // condition
  d: number; // damagePercent
  e: number; // efficiency
  fs?: number; // fuelStored
  fl?: number; // fuelLevel
  nf?: number; // status bitmask: 1=noFuel, 2=noPower, 4=noWater, 8=missingInputs, 16=storageFull, 32=noRoadLink
  ap?: number; // activeResearchProgress
}

export interface CompactResourcePriceUpdate {
  type: GameState['resourcePrices'][number]['type'];
  price: number;
  previousPrice: number;
  changePercent: number;
  supply: number;
  demand: number;
  /** Compact OHLC candle tuple [tick, open, high, low, close] (~24 B vs ~95 B JSON object) */
  c?: [number, number, number, number, number];
}

export interface CompactPlayerDelta {
  id: string;
  cash: number;
  netWorth: number;
  incomePerMin: number;
  expensesPerMin: number;
  cashFlowPerMin: number;
  electricityBalance: number;
  waterBalance: number;
  sewageBalance?: number;
  wasteBalance?: number;
  researchPoints: number;
  skillPoints: number;
  reputation: number;
  militaryPower: number;
  influence: GameState['players'][number]['influence'];
  corporationLevel: GameState['players'][number]['corporationLevel'];
  ownedPlotCount?: number;
  inspectionRisk: number;
  isEliminated: boolean;
  insolvencyGraceTicks?: number;
  activeTaxReliefTicks: number;
  totalRevenueEarned: number;
  coalitionId?: string | null;
  leftCoalitionCooldown?: number;
  strategicStrikesFired?: number;
  sanctionsTicksRemaining?: number;
  latestFinancialPoint?: GameState['players'][number]['financialHistory'][number];
  warehouseStockpile?: GameState['players'][number]['warehouseStockpile'];
  stockLocations?: GameState['players'][number]['stockLocations'];
  actionCooldowns?: GameState['players'][number]['actionCooldowns'];
  lastTickRevenueByCategory?: GameState['players'][number]['lastTickRevenueByCategory'];
  lastTickCostsByCategory?: GameState['players'][number]['lastTickCostsByCategory'];
  lastTickTaxes?: GameState['players'][number]['lastTickTaxes'];
  globalTech?: GameState['players'][number]['globalTech'];
  entrepreneurSkills?: GameState['players'][number]['entrepreneurSkills'];
  loans?: GameState['players'][number]['loans'];
  bonds?: GameState['players'][number]['bonds'];
  treasuryBonds?: GameState['players'][number]['treasuryBonds'];
  spiedPlayers?: GameState['players'][number]['spiedPlayers'];
  secretGoals?: GameState['players'][number]['secretGoals'];
  revealedFogPlots?: GameState['players'][number]['revealedFogPlots'];
  statsAccum?: GameState['players'][number]['statsAccum'];
  connectionStatus?: GameState['players'][number]['connectionStatus'];
}

export interface GameStateDelta {
  __delta: true;
  seq?: number;
  hostSyncHealth?: SyncHealthStatus;
  changedPlots: Plot[];
  buildingMetrics?: CompactBuildingMetricPatch[];
  resourcePriceUpdates?: CompactResourcePriceUpdate[];
  playerDeltas?: CompactPlayerDelta[];
  latestMatchStatSample?: NonNullable<GameState['matchStatsHistory']>[number];
  /** Nowo dodane artykuły (zawsze z początku kolejki slice(0, 16)), dokładane przyrostowo u klienta */
  newsAdded?: GameState['news'];
  snapshotMeta: Partial<
    Omit<GameState, 'plots' | 'globalTechDefs' | 'entrepreneurSkillDefs'>
  >;
}

export type ConnectionStage =
  | 'idle'
  | 'signaling'
  | 'connecting_peer'
  | 'waiting_host'
  | 'connected'
  | 'error';

export interface GameOverVictoryPayload {
  phase: GameState['phase'];
  speed: GameState['speed'];
  winnerId: string | null;
  winningCoalitionId: string | null;
  victoryReason: string | null;
  victoryMode?: VictoryMode;
  netWorthTarget?: number;
  challengeCompleted: boolean;
  challengeTimeRemaining: number;
  players: GameState['players'];
  coalitions: GameState['coalitions'];
  matchStatsHistory: GameState['matchStatsHistory'];
  time: GameState['time'];
}

export type NetworkMessage =
  | {
      kind: 'join_request';
      name: string;
      companyName: string;
      color: string;
      archetype?: ArchetypeId;
      playerCard?: PlayerCardProfile;
      /** SHA-256(roomCode + ':' + password) — nigdy jawne hasło! */
      passwordHash?: string;
      /** Tajny token sesji do bezpiecznego reconnectu po zerwaniu łącza */
      sessionToken?: string;
    }
  | { kind: 'join_accepted'; assignedPlayerId: string; sessionToken?: string; lobby: LobbyState }
  | { kind: 'join_rejected'; reason: string }
  | { kind: 'kicked'; reason: string }
  | { kind: 'lobby_update'; lobby: LobbyState }
  | {
      kind: 'player_ready';
      playerId: string;
      ready: boolean;
      name?: string;
      companyName?: string;
      color?: string;
      archetype?: ArchetypeId;
      playerCard?: PlayerCardProfile;
    }
  | {
      kind: 'GAME_START';
      lobby: LobbyState;
      mapSize: number;
      seedTick: number;
      assignedPlayerId: string;
      startedAt: number;
    }
  | { kind: 'GAME_OVER'; victoryState: GameOverVictoryPayload }
  | { kind: 'MP_CONTINUE_GAME'; continuedAt: number }
  | { kind: 'STATE_SYNC'; state: GameState }
  | { kind: 'STATE_DELTA'; delta: GameStateDelta }
  | {
      kind: 'STATE_SYNC_CHUNK';
      transferId: string;
      index: number;
      total: number;
      data: string;
    }
  | { kind: 'GAME_STARTED_ACK'; playerId: string }
  | { kind: 'REQUEST_FULL_SYNC'; playerId: string; sessionToken?: string }
  | { kind: 'player_action'; action: PlayerAction }
  | { kind: 'action_feedback'; targetPlayerId: string; ok: boolean; message: string }
  | { kind: 'ping'; ts: number };

const PEER_PREFIX = 'market-dominion-v1-';
const CONNECTION_TIMEOUT_MS = 10_000;
const AUTO_RELAY_FALLBACK_MS = 5_500;
const RELAY_CONNECTION_TIMEOUT_MS = 10_000;
const SUPABASE_JOIN_TIMEOUT_MS = 8_500;
const SUPABASE_HOST_PROBE_MS = 2_400;
const FORCE_TURN_RELAY_STORAGE_KEY = 'market_dominion_force_turn_relay';
const TRANSPORT_MODE_STORAGE_KEY = 'market_dominion_transport_mode_v2';

export type NetworkTransportMode = 'supabase' | 'peerjs';
// 1000 ms między tickami STATE_SYNC – nie zatykamy wolnych łączy TURN/komórkowych
const MIN_SYNC_INTERVAL_MS = 1_000;
const ADAPTIVE_SLOW_SYNC_INTERVAL_MS = 2_000;
const ADAPTIVE_CONGESTED_SYNC_INTERVAL_MS = 2_500;
const FULL_SYNC_EVERY_DELTAS = 45;
const FULL_SYNC_MAX_AGE_MS = 50_000;
const START_RETRY_INTERVAL_MS = 1_500;
const MAX_START_RETRIES = 5;
// 16 KB to bezpieczny próg SCTP WebRTC DataChannel (szczególnie przez TURN i relay)
export const MAX_WEBRTC_CHUNK_BYTES = 16 * 1024;
// 28 KB dla Supabase Realtime WS (bezpiecznie poniżej limitu 32 KB — minimalizuje liczbę wiadomości!)
export const MAX_SUPABASE_CHUNK_BYTES = 28_000;
const SESSION_TOKEN_STORAGE_PREFIX = 'market_dominion_mp_token_';

export async function hashRoomPasswordSha256(roomCode: string, password: string): Promise<string> {
  const cleanPass = password.trim();
  if (!cleanPass) return '';
  const salted = `md-room-v1:${roomCode.trim().toUpperCase()}:${cleanPass}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const bytes = new TextEncoder().encode(salted);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback dla środowisk bez WebCrypto subtle
  }
  // Deterministyczny fallback 64-bit FNV-1a (dwa ziarna) w środowiskach HTTP bez subtle
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < salted.length; i++) {
    const c = salted.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `fb_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function generateSessionToken(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().replace(/-/g, '');
    }
  } catch {
    // fallback
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 10)}`;
}

function saveRoomSessionToken(roomCode: string, token: string): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(`${SESSION_TOKEN_STORAGE_PREFIX}${roomCode}`, token);
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${SESSION_TOKEN_STORAGE_PREFIX}${roomCode}`, token);
    }
  } catch {
    // ignore storage errors
  }
}

function loadRoomSessionToken(roomCode: string): string | undefined {
  try {
    const s = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(`${SESSION_TOKEN_STORAGE_PREFIX}${roomCode}`) : null;
    if (s) return s;
    const l = typeof localStorage !== 'undefined' ? localStorage.getItem(`${SESSION_TOKEN_STORAGE_PREFIX}${roomCode}`) : null;
    return l || undefined;
  } catch {
    return undefined;
  }
}

function validateIncomingPlayerActionNumbers(action: PlayerAction): boolean {
  const checkFinite = (val: unknown, opts?: { positive?: boolean; nonNegative?: boolean }): boolean => {
    if (val === undefined) return true;
    if (typeof val !== 'number' || !Number.isFinite(val)) return false;
    if (opts?.positive && val <= 0) return false;
    if (opts?.nonNegative && val < 0) return false;
    return true;
  };
  const a = action as unknown as Record<string, unknown>;
  switch (action.type) {
    case 'sellWarehouseStock':
    case 'buyWarehouseStock':
    case 'takeLoan':
    case 'issueBond':
    case 'buyTreasuryBond':
    case 'transferCashB2B':
      return checkFinite(a.amount, { positive: true }) && checkFinite(a.months, { positive: true });
    case 'tradeStock':
      return checkFinite(a.shareDeltaPercent) && (a.shareDeltaPercent as number) !== 0;
    case 'hireWorkers':
    case 'fireWorkers':
      return checkFinite(a.count, { positive: true });
    case 'proposeContract':
      return (
        checkFinite(a.quantityPerTick, { positive: true }) &&
        checkFinite(a.pricePerUnit, { nonNegative: true }) &&
        checkFinite(a.durationTicks, { positive: true }) &&
        checkFinite(a.barterQtyPerTick, { positive: true })
      );
    case 'proposePlotOffer':
      return checkFinite(a.offeredPrice, { positive: true });
    case 'respondPlotOffer':
      return checkFinite(a.counterPrice, { positive: true });
    case 'placeAuctionBid':
      return checkFinite(a.bidAmount, { positive: true });
    case 'setSpeed':
    case 'requestSpeedChange':
    case 'startSpeedVote':
      return typeof a.speed === 'number' && [0, 1, 2, 4, 10].includes(a.speed);
    default:
      return true;
  }
}
// Jeśli bufor DataChannel przekracza 256 KB, wstrzymujemy zwykłe tick-synce
const MAX_BUFFERED_AMOUNT_BYTES = 256 * 1024;
// 6-sekundowa tolerancja przed uznaniem rozłączenia za trwałe
const DISCONNECT_GRACE_MS = 6_000;

const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.relay.metered.ca:80' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export interface TurnDiagnostics {
  configured: boolean;
  urls: string[];
  hasCredentials: boolean;
  hostsLabel: string;
}

export function getForceTurnRelay(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(FORCE_TURN_RELAY_STORAGE_KEY) === 'true'
    );
  } catch {
    return false;
  }
}

export function setForceTurnRelay(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(FORCE_TURN_RELAY_STORAGE_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // Ignoruj błąd zapisu w środowiskach bez localStorage
  }
}

export function getPreferredTransportMode(): NetworkTransportMode {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(TRANSPORT_MODE_STORAGE_KEY);
      if (saved === 'supabase' && isSupabaseRealtimeConfigured()) return 'supabase';
      if (saved === 'peerjs') return 'peerjs';
    }
  } catch {
    // Ignoruj błąd odczytu w środowiskach bez localStorage
  }
  return 'peerjs';
}

export function setPreferredTransportMode(mode: NetworkTransportMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TRANSPORT_MODE_STORAGE_KEY, mode);
    }
  } catch {
    // Ignoruj błąd zapisu w środowiskach bez localStorage
  }
}

function extractHostFromTurnToken(rawToken: string): string | null {
  const withoutScheme = rawToken.replace(/^(turns?:|stuns?:)/i, '').split('?')[0].trim();
  if (!withoutScheme) return null;
  if (withoutScheme.startsWith('[')) {
    const endBracket = withoutScheme.indexOf(']');
    return endBracket > 1 ? withoutScheme.slice(0, endBracket + 1) : null;
  }
  const colonIdx = withoutScheme.lastIndexOf(':');
  const host = colonIdx > 0 ? withoutScheme.slice(0, colonIdx) : withoutScheme;
  return /^[a-z0-9.-]+$/i.test(host) ? host : null;
}

function readTurnEnv(): { rawUrls: string; username: string; credential: string } {
  const hasImportMetaEnv = typeof import.meta !== 'undefined' && Boolean(import.meta.env);
  return {
    rawUrls: String(hasImportMetaEnv ? import.meta.env.VITE_TURN_URL ?? '' : '').trim(),
    username: String(hasImportMetaEnv ? import.meta.env.VITE_TURN_USERNAME ?? '' : '').trim(),
    credential: String(hasImportMetaEnv ? import.meta.env.VITE_TURN_CREDENTIAL ?? '' : '').trim(),
  };
}

export function buildTurnDiagnostics(
  rawUrls: string,
  username = '',
  credential = ''
): TurnDiagnostics {
  const tokens = rawUrls
    .split(/[,;\s]+/)
    .map((u) => u.trim())
    .filter(Boolean);

  const hosts: string[] = [];
  const hostSet = new Set<string>();
  const urlSet = new Set<string>();

  for (const token of tokens) {
    if (/^stuns?:/i.test(token)) continue;
    const isExplicitTurn = /^turns?:/i.test(token);
    const isBareHost = !token.includes('://') && /^[a-z0-9.-]+(:\d+)?$/i.test(token) && token.includes('.');
    if (!isExplicitTurn && !isBareHost) continue;

    const host = extractHostFromTurnToken(token);
    if (host && !hostSet.has(host)) {
      hostSet.add(host);
      hosts.push(host);
      urlSet.add(`turn:${host}:80`);
      urlSet.add(`turn:${host}:80?transport=tcp`);
      urlSet.add(`turn:${host}:443`);
      urlSet.add(`turns:${host}:443?transport=tcp`);
    }
    if (isExplicitTurn) {
      urlSet.add(token);
    }
  }

  return {
    configured: urlSet.size > 0,
    urls: Array.from(urlSet),
    hasCredentials: Boolean(username.trim() && credential.trim()),
    hostsLabel: hosts.join(', '),
  };
}

export function getTurnDiagnostics(): TurnDiagnostics {
  const { rawUrls, username, credential } = readTurnEnv();
  return buildTurnDiagnostics(rawUrls, username, credential);
}

export function buildIceServers(
  rawUrls: string,
  username = '',
  credential = ''
): RTCIceServer[] {
  const diag = buildTurnDiagnostics(rawUrls, username, credential);
  if (!diag.configured) {
    return [...STUN_SERVERS];
  }
  const cleanUser = username.trim();
  const cleanCred = credential.trim();
  const turnEntries: RTCIceServer[] = diag.urls.map((url) => ({
    urls: url,
    ...(cleanUser ? { username: cleanUser } : {}),
    ...(cleanCred ? { credential: cleanCred } : {}),
  }));
  return [...STUN_SERVERS, ...turnEntries];
}

export function getIceServers(): RTCIceServer[] {
  const { rawUrls, username, credential } = readTurnEnv();
  return buildIceServers(rawUrls, username, credential);
}

export const ICE_SERVERS: RTCIceServer[] = getIceServers();

export function getPeerOptions(opts?: { forceRelay?: boolean }): PeerOptions {
  const isHttps =
    typeof window !== 'undefined' ? window.location.protocol === 'https:' : true;
  const forceRelay = opts?.forceRelay ?? getForceTurnRelay();
  return {
    debug: 0,
    secure: isHttps,
    config: {
      iceServers: getIceServers(),
      ...(forceRelay ? { iceTransportPolicy: 'relay' as RTCIceTransportPolicy } : {}),
    },
  };
}

export function normalizeRoomCode(code: string): string {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!clean) return '';
  return clean.startsWith('MD-') ? clean : `MD-${clean}`;
}

export function generateRoomCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `MD-${num}`;
}

export function roomCodeToPeerId(code: string): string {
  const normalized = normalizeRoomCode(code) || 'MD-0000';
  return `${PEER_PREFIX}${normalized.toLowerCase()}`;
}

export function getRoomCodeFromUrl(): string | null {
  try {
    const searchParams = new URLSearchParams(window.location.search);
    const fromSearch = searchParams.get('room');
    if (fromSearch) {
      const normalized = normalizeRoomCode(fromSearch);
      if (normalized) return normalized;
    }
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx !== -1) {
      const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
      const fromHash = hashParams.get('room');
      const normalized = fromHash ? normalizeRoomCode(fromHash) : '';
      return normalized || null;
    }
    return null;
  } catch {
    return null;
  }
}

export function getRoomTransportFromUrl(): NetworkTransportMode | null {
  try {
    if (typeof window === 'undefined') return null;
    const fromSearch = new URLSearchParams(window.location.search).get('t');
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    const fromHash =
      qIdx !== -1 ? new URLSearchParams(hash.slice(qIdx + 1)).get('t') : null;
    const raw = (fromSearch ?? fromHash ?? '').trim().toLowerCase();
    if (raw === 'ws' || raw === 'supabase') return 'supabase';
    if (raw === 'p2p' || raw === 'peerjs') return 'peerjs';
    return null;
  } catch {
    return null;
  }
}

export function buildInviteLink(
  roomCode: string,
  transport?: NetworkTransportMode
): string {
  const normalized = normalizeRoomCode(roomCode);
  const tParam =
    transport === 'supabase' ? '&t=ws' : transport === 'peerjs' ? '&t=p2p' : '';
  if (typeof window === 'undefined') {
    return `#/multiplayer/join?room=${encodeURIComponent(normalized)}${tParam}`;
  }
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#/multiplayer/join?room=${encodeURIComponent(normalized)}${tParam}`;
}

const utf8Encoder = new TextEncoder();

export function getUtf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

/**
 * Konwertuje dowolną strukturę do bezpiecznej postaci JSON (usuwa funkcje, symbole,
 * wartości undefined i cykle; konwertuje Set -> Array oraz Map -> Object).
 */
export function toJsonSafe<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : 0) as T;
  }
  if (typeof value === 'bigint') {
    return Number(value) as T;
  }
  if (typeof value !== 'object') {
    return undefined as T;
  }

  const obj = value as object;
  if (seen.has(obj)) {
    return undefined as T;
  }
  seen.add(obj);

  try {
    if (obj instanceof Date) {
      return obj.toISOString() as T;
    }
    if (obj instanceof Set) {
      const arr: unknown[] = [];
      for (const item of obj.values()) {
        const clean = toJsonSafe(item, seen);
        if (clean !== undefined) arr.push(clean);
      }
      return arr as T;
    }
    if (obj instanceof Map) {
      const rec: Record<string, unknown> = {};
      for (const [k, v] of obj.entries()) {
        const clean = toJsonSafe(v, seen);
        if (clean !== undefined) rec[String(k)] = clean;
      }
      return rec as T;
    }
    if (Array.isArray(obj)) {
      return obj.map((item) => {
        const clean = toJsonSafe(item, seen);
        return clean === undefined ? null : clean;
      }) as T;
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') {
        continue;
      }
      const clean = toJsonSafe(v, seen);
      if (clean !== undefined) {
        out[k] = clean;
      }
    }
    return out as T;
  } finally {
    seen.delete(obj);
  }
}

/**
 * Dzieli zserializowany JSON na bezpieczne fragmenty o rozmiarze bajtowym <= maxBytes,
 * nie przecinając par surogatów UTF-16.
 */
export function splitJsonIntoByteChunks(
  json: string,
  maxBytes = MAX_WEBRTC_CHUNK_BYTES
): string[] {
  if (getUtf8ByteLength(json) <= maxBytes) {
    return [json];
  }

  const chunks: string[] = [];
  let offset = 0;
  // Bezpieczny krok początkowy zakładając max ~3 bajty/znak w polskim JSON
  const approxChars = Math.max(256, Math.floor(maxBytes / 3));

  while (offset < json.length) {
    let end = Math.min(json.length, offset + approxChars);

    // Rozszerzaj okno dopóki mieścimy się bezpiecznie w limicie bajtów
    while (end < json.length) {
      let nextEnd = Math.min(json.length, end + Math.max(128, Math.floor((end - offset) / 4)));
      if (nextEnd < json.length) {
        const code = json.charCodeAt(nextEnd - 1);
        if (code >= 0xd800 && code <= 0xdbff) nextEnd--;
      }
      if (nextEnd <= end) break;
      if (getUtf8ByteLength(json.slice(offset, nextEnd)) <= maxBytes) {
        end = nextEnd;
      } else {
        break;
      }
    }

    // Gdy nadal przekracza limit (np. wiele 4-bajtowych emoji), zawężaj do limitu
    while (end > offset + 1 && getUtf8ByteLength(json.slice(offset, end)) > maxBytes) {
      end = Math.max(offset + 1, end - Math.max(64, Math.floor((end - offset) / 6)));
    }

    // Nigdy nie przecinaj pary surogatów UTF-16 na końcu kawałka
    if (end < json.length && end > offset + 1) {
      const lastCode = json.charCodeAt(end - 1);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
        end--;
      }
    }

    chunks.push(json.slice(offset, end));
    offset = end;
  }

  return chunks;
}

/**
 * Składa pocięte fragmenty STATE_SYNC_CHUNK z powrotem w kompletny GameState.
 */
export class StateChunkAssembler {
  private pending = new Map<
    string,
    { total: number; parts: (string | undefined)[]; received: number; createdAt: number }
  >();

  pushChunk(
    transferId: string,
    index: number,
    total: number,
    data: string
  ): { complete: false } | { complete: true; state: GameState | GameStateDelta | null; error?: string } {
    this.pruneExpired();

    if (total <= 0 || index < 0 || index >= total) {
      return { complete: true, state: null, error: 'Nieprawidłowy indeks chunku.' };
    }

    let entry = this.pending.get(transferId);
    if (!entry || entry.total !== total) {
      entry = {
        total,
        parts: new Array<string | undefined>(total),
        received: 0,
        createdAt: Date.now(),
      };
      this.pending.set(transferId, entry);
    }

    if (entry.parts[index] === undefined) {
      entry.received++;
    }
    entry.parts[index] = data;

    if (entry.received < entry.total) {
      return { complete: false };
    }

    this.pending.delete(transferId);
    const fullJson = entry.parts.join('');
    try {
      const parsed = JSON.parse(fullJson) as GameState | GameStateDelta;
      return { complete: true, state: parsed };
    } catch (e) {
      return {
        complete: true,
        state: null,
        error: e instanceof Error ? e.message : 'Błąd parsowania JSON po złożeniu chunków.',
      };
    }
  }

  clear(): void {
    this.pending.clear();
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [id, item] of this.pending.entries()) {
      if (now - item.createdAt > 15_000) {
        this.pending.delete(id);
      }
    }
  }
}

function isPlotSurveyedForViewer(plot: Plot, viewerPlayerId: string, state?: GameState): boolean {
  if (plot.surveyedBy?.[viewerPlayerId]) return true;
  if (state?.coalitions && state.coalitions.length > 0) {
    const coal = state.coalitions.find((c) => c.shareGeology && c.memberIds.includes(viewerPlayerId));
    if (coal) {
      for (const mid of coal.memberIds) {
        if (plot.surveyedBy?.[mid]) return true;
      }
    }
  }
  return false;
}

function stripLegacySseFromPlot(pl: Plot, viewerPlayerId?: string, state?: GameState): Plot {
  const raw = pl as unknown as Record<string, unknown>;
  const hasLegacySynergy = pl.activeSynergies?.some((s) => (s.kind as string) === 'sse_zone');
  const shouldRedactDeposits =
    Boolean(viewerPlayerId) &&
    pl.deposits.length > 0 &&
    !isPlotSurveyedForViewer(pl, viewerPlayerId!, state);
  const needsBuildingStrip = Boolean(pl.building && Array.isArray(pl.building.techTree));

  if (
    !('isSseZone' in raw) &&
    !('sseExpiresTick' in raw) &&
    !hasLegacySynergy &&
    !shouldRedactDeposits &&
    !needsBuildingStrip
  ) {
    return pl;
  }

  const rest = { ...raw };
  delete rest.isSseZone;
  delete rest.sseExpiresTick;
  if (Array.isArray(rest.activeSynergies)) {
    rest.activeSynergies = (rest.activeSynergies as { kind?: string }[]).filter(
      (s) => s.kind !== 'sse_zone'
    );
  }
  if (shouldRedactDeposits) {
    rest.deposits = [];
  }
  if (pl.building) {
    const bCopy = { ...pl.building };
    stripTechTreeFromBuilding(bCopy);
    rest.building = bCopy;
  }
  return rest as unknown as Plot;
}

function redactPlayerForViewer(
  pl: GameState['players'][number],
  viewerPlayerId?: string
): GameState['players'][number] {
  const base = {
    ...pl,
    financialHistory: pl.financialHistory.slice(-24),
  };
  if (viewerPlayerId && pl.id !== viewerPlayerId && (base.secretGoals?.length ?? 0) > 0) {
    base.secretGoals = [];
  }
  return base;
}

function encodeBuildingStatusMask(b: NonNullable<Plot['building']>): number {
  let mask = 0;
  if (b.status.noFuel) mask |= 1;
  if (b.status.noPower) mask |= 2;
  if (b.status.noWater) mask |= 4;
  if (b.status.missingInputs) mask |= 8;
  if (b.status.storageFull) mask |= 16;
  if (b.status.noRoadLink) mask |= 32;
  return mask;
}

function jsonShallowDiff(a: unknown, b: unknown): boolean {
  if (a === b) return false;
  return JSON.stringify(a) !== JSON.stringify(b);
}

function buildCompactSnapshotMeta(state: GameState, includePlots: true, viewerPlayerId?: string): GameState;
function buildCompactSnapshotMeta(
  state: GameState,
  includePlots: false,
  viewerPlayerId?: string,
  prev?: GameState
): Partial<Omit<GameState, 'plots' | 'globalTechDefs' | 'entrepreneurSkillDefs'>>;
function buildCompactSnapshotMeta(
  state: GameState,
  includePlots: boolean,
  viewerPlayerId?: string,
  prev?: GameState
): GameState | Partial<Omit<GameState, 'plots' | 'globalTechDefs' | 'entrepreneurSkillDefs'>> {
  const domThresh = state.settings?.dominationThreshold ?? state.monopolyThreshold ?? 75;
  const netTarget = state.settings?.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET;

  const liveContracts = state.contracts.filter(
    (c) => c.status === 'active' || c.status === 'pending' || c.status === 'open_listing'
  );
  const archivedContracts = state.contracts
    .filter((c) => c.status !== 'active' && c.status !== 'pending' && c.status !== 'open_listing')
    .slice(-12);
  const compactContracts = [...liveContracts, ...archivedContracts];

  if (includePlots || !prev) {
    const compactResourcePrices = state.resourcePrices.map((rp) => ({
      ...rp,
      history: rp.history.slice(-24),
      candles: rp.candles.slice(-20),
    }));
    const compactPlayers = state.players.map((pl) => redactPlayerForViewer(pl, viewerPlayerId));
    const compactStocks = (state.stocks ?? []).map((s) => ({
      ...s,
      priceHistory: s.priceHistory.slice(-24),
    }));
    const fullMeta = {
      ...state,
      settings: {
        ...state.settings,
        dominationThreshold: domThresh,
        netWorthTarget: netTarget,
      },
      monopolyThreshold: domThresh,
      players: compactPlayers,
      resourcePrices: compactResourcePrices,
      // NAPRAWA: news są sortowane od NAJNOWSZYCH (unshift), więc bierzemy slice(0, 16), nie slice(-16)!
      news: state.news.slice(0, 16),
      contracts: compactContracts,
      notifications: state.notifications.slice(0, 10),
      activeEvents: state.activeEvents.slice(0, 6),
      pendingForecasts: state.pendingForecasts.slice(0, 4),
      dispatches: (state.dispatches ?? []).slice(-16),
      fuelDeliveries: (state.fuelDeliveries ?? []).slice(0, 15),
      b2bRoutes: (state.b2bRoutes ?? []).slice(0, 10),
      stocks: compactStocks,
      cashTransfers: (state.cashTransfers ?? []).slice(-30),
      plotOffers: state.plotOffers.slice(-24),
      matchStatsHistory: (state.matchStatsHistory ?? []).slice(-48),
      lastSyncTimestamp: Date.now(),
    };
    if (includePlots) {
      return toJsonSafe({
        ...fullMeta,
        plots: state.plots.map((pl) => stripLegacySseFromPlot(pl, viewerPlayerId, state)),
        vehicles: state.vehicles.slice(0, 24),
        transportLines: state.transportLines.slice(0, 32),
      } as GameState);
    }
    const {
      plots: _omitPlots,
      globalTechDefs: _omitTech,
      entrepreneurSkillDefs: _omitEnt,
      ...restFull
    } = fullMeta;
    return toJsonSafe(restFull);
  }

  // Prawdziwy lekki Delta Meta — wysyłamy TYLKO rdzeń ticka + sekcje, które faktycznie się zmieniły względem `prev`!
  const deltaMeta: Partial<Omit<GameState, 'plots' | 'globalTechDefs' | 'entrepreneurSkillDefs'>> = {
    phase: state.phase,
    speed: state.speed,
    time: state.time,
    elapsedSeconds: state.elapsedSeconds,
    lastSyncTimestamp: Date.now(),
    challengeTimeRemaining: state.challengeTimeRemaining,
    challengeCompleted: state.challengeCompleted,
    winnerId: state.winnerId,
    winningCoalitionId: state.winningCoalitionId,
    victoryReason: state.victoryReason,
    networkRevision: state.networkRevision,
    baseTaxRate: state.baseTaxRate,
    taxRate: state.taxRate,
    zusMultiplier: state.zusMultiplier,
    baseInterestRate: state.baseInterestRate,
    voterMood: state.voterMood,
    laborShortageIndex: state.laborShortageIndex,
    monopolyThreshold: domThresh,
    greenTransitionEntered: state.greenTransitionEntered,
    carbonTaxActive: state.carbonTaxActive,
    fuelDeliveries: (state.fuelDeliveries ?? []).slice(0, 15),
    b2bRoutes: (state.b2bRoutes ?? []).slice(0, 10),
  };

  if (jsonShallowDiff(prev.speedRequest, state.speedRequest)) deltaMeta.speedRequest = state.speedRequest;
  if (jsonShallowDiff(prev.speedVote, state.speedVote)) deltaMeta.speedVote = state.speedVote;
  if (jsonShallowDiff(prev.disconnectAlert, state.disconnectAlert)) deltaMeta.disconnectAlert = state.disconnectAlert;
  if (jsonShallowDiff(prev.liveAuction, state.liveAuction)) deltaMeta.liveAuction = state.liveAuction;
  if (jsonShallowDiff(prev.activeMissileAlert, state.activeMissileAlert)) deltaMeta.activeMissileAlert = state.activeMissileAlert;
  if (jsonShallowDiff(prev.missileFlights, state.missileFlights)) deltaMeta.missileFlights = state.missileFlights;
  if (jsonShallowDiff(prev.blastEffects, state.blastEffects)) deltaMeta.blastEffects = state.blastEffects;

  // News są przesyłane przyrostowo w delta.newsAdded (tylko nowe artykuły z slice(0, 16))
  if (state.news.length < prev.news.length) {
    deltaMeta.news = state.news.slice(0, 16);
  }
  if (prev.notifications[0]?.id !== state.notifications[0]?.id || prev.notifications.length !== state.notifications.length) {
    deltaMeta.notifications = state.notifications.slice(0, 10);
  }
  if (jsonShallowDiff(prev.contracts, state.contracts)) deltaMeta.contracts = compactContracts;
  if (jsonShallowDiff(prev.stocks, state.stocks)) {
    deltaMeta.stocks = (state.stocks ?? []).map((s) => ({ ...s, priceHistory: s.priceHistory.slice(-24) }));
  }
  if (jsonShallowDiff(prev.activeEvents, state.activeEvents)) deltaMeta.activeEvents = state.activeEvents.slice(0, 6);
  if (jsonShallowDiff(prev.pendingForecasts, state.pendingForecasts)) deltaMeta.pendingForecasts = state.pendingForecasts.slice(0, 4);
  if (jsonShallowDiff(prev.coalitions, state.coalitions)) deltaMeta.coalitions = state.coalitions;
  if (jsonShallowDiff(prev.naps, state.naps)) deltaMeta.naps = state.naps;
  if (jsonShallowDiff(prev.embargoes, state.embargoes)) deltaMeta.embargoes = state.embargoes;
  if (jsonShallowDiff(prev.patents, state.patents)) deltaMeta.patents = state.patents;
  if (jsonShallowDiff(prev.tenders, state.tenders)) deltaMeta.tenders = state.tenders;
  if (jsonShallowDiff(prev.marketCycles, state.marketCycles)) deltaMeta.marketCycles = state.marketCycles;
  if (jsonShallowDiff(prev.plotOffers, state.plotOffers)) deltaMeta.plotOffers = state.plotOffers.slice(-24);
  if (jsonShallowDiff(prev.cashTransfers, state.cashTransfers)) deltaMeta.cashTransfers = (state.cashTransfers ?? []).slice(-30);
  if (jsonShallowDiff(prev.chatMessages, state.chatMessages)) deltaMeta.chatMessages = state.chatMessages;
  if (jsonShallowDiff(prev.government, state.government)) deltaMeta.government = state.government;
  if (jsonShallowDiff(prev.activeLaws, state.activeLaws)) deltaMeta.activeLaws = state.activeLaws;
  if (jsonShallowDiff(prev.activeBreakthrough, state.activeBreakthrough)) deltaMeta.activeBreakthrough = state.activeBreakthrough;
  if (jsonShallowDiff(prev.dispatches, state.dispatches)) deltaMeta.dispatches = (state.dispatches ?? []).slice(-16);

  if (
    (prev.networkRevision ?? 0) !== (state.networkRevision ?? 0) ||
    prev.vehicles.length !== state.vehicles.length
  ) {
    deltaMeta.vehicles = state.vehicles.slice(0, 24);
  }
  if (
    (prev.networkRevision ?? 0) !== (state.networkRevision ?? 0) ||
    prev.transportLines.length !== state.transportLines.length
  ) {
    deltaMeta.transportLines = state.transportLines.slice(0, 32);
  }

  return toJsonSafe(deltaMeta);
}

function classifyPlotDelta(
  pp: Plot | undefined,
  np: Plot
): 'unchanged' | 'metrics_only' | 'full_plot' {
  if (!pp) return 'full_plot';
  if (pp === np) return 'unchanged';
  if (pp.id !== np.id) return 'full_plot';

  if (
    pp.ownerId !== np.ownerId ||
    pp.price !== np.price ||
    pp.hasRoad !== np.hasRoad ||
    pp.roadType !== np.roadType ||
    pp.tollRate !== np.tollRate ||
    pp.roadBlocked !== np.roadBlocked ||
    pp.attractiveness !== np.attractiveness ||
    pp.crimeScore !== np.crimeScore ||
    pp.responseEta !== np.responseEta ||
    pp.hasElectricity !== np.hasElectricity ||
    pp.hasWater !== np.hasWater ||
    (pp.irradiatedTicks ?? 0) !== (np.irradiatedTicks ?? 0) ||
    (pp.disasterDamagedTicks ?? 0) !== (np.disasterDamagedTicks ?? 0) ||
    (pp.synergyPercent ?? 0) !== (np.synergyPercent ?? 0) ||
    (pp.passengerDemandPercent ?? 100) !== (np.passengerDemandPercent ?? 100) ||
    Object.keys(pp.surveyedBy ?? {}).length !== Object.keys(np.surveyedBy ?? {}).length ||
    (pp.blockedPlayers?.length ?? 0) !== (np.blockedPlayers?.length ?? 0)
  ) {
    return 'full_plot';
  }

  if (pp.building === null && np.building === null) {
    return 'unchanged';
  }
  if (!pp.building || !np.building) {
    return 'full_plot';
  }
  if (pp.building === np.building) {
    return 'unchanged';
  }

  const pb = pp.building;
  const nb = np.building;
  // Sprawdź zmiany strukturalne budynku — jeśli się zmieniły, wyślij pełny kafelek (bez techTree!)
  if (
    pb.id !== nb.id ||
    pb.type !== nb.type ||
    pb.ownerId !== nb.ownerId ||
    pb.level !== nb.level ||
    pb.visualTier !== nb.visualTier ||
    Boolean(pb.destroyedRuins) !== Boolean(nb.destroyedRuins) ||
    pb.ruinsCause !== nb.ruinsCause ||
    pb.isActive !== nb.isActive ||
    pb.workers !== nb.workers ||
    pb.maxWorkers !== nb.maxWorkers ||
    pb.workerSkill !== nb.workerSkill ||
    pb.stockpileOutput !== nb.stockpileOutput ||
    pb.activeResearchId !== nb.activeResearchId ||
    (pb.unlockedTechIds?.length ?? 0) !== (nb.unlockedTechIds?.length ?? 0) ||
    Boolean(pb.insured) !== Boolean(nb.insured) ||
    pb.autoRepairEnabled !== nb.autoRepairEnabled ||
    pb.autoRepairThreshold !== nb.autoRepairThreshold ||
    pb.hasRoadConnection !== nb.hasRoadConnection ||
    pb.logisticsMode !== nb.logisticsMode ||
    pb.fleetSize !== nb.fleetSize ||
    pb.fuelSourceMode !== nb.fuelSourceMode ||
    pb.emergencyMarketImport !== nb.emergencyMarketImport ||
    pb.sabotagedTicks !== nb.sabotagedTicks ||
    pb.boycottedTicks !== nb.boycottedTicks ||
    (pb.blackoutTicks ?? 0) !== (nb.blackoutTicks ?? 0) ||
    (pb.strikeTicks ?? 0) !== (nb.strikeTicks ?? 0) ||
    Boolean(pb.activeHazard) !== Boolean(nb.activeHazard) ||
    (pb.activeHazard && nb.activeHazard && jsonShallowDiff(pb.activeHazard, nb.activeHazard)) ||
    jsonShallowDiff(pb.storage, nb.storage)
  ) {
    return 'full_plot';
  }

  // Jeśli zmieniły się wyłącznie bieżące metryki ticka, wyślij mikro-patch (~55 B zamiast ~1,4 KB!)
  if (
    pb.revenue !== nb.revenue ||
    pb.netProfit !== nb.netProfit ||
    pb.condition !== nb.condition ||
    pb.damagePercent !== nb.damagePercent ||
    pb.efficiency !== nb.efficiency ||
    pb.fuelStored !== nb.fuelStored ||
    pb.fuelLevel !== nb.fuelLevel ||
    pb.activeResearchProgress !== nb.activeResearchProgress ||
    encodeBuildingStatusMask(pb) !== encodeBuildingStatusMask(nb)
  ) {
    return 'metrics_only';
  }

  return 'unchanged';
}

function buildCompactPlayerDelta(
  prevPlayer: GameState['players'][number] | undefined,
  nextPlayer: GameState['players'][number],
  viewerPlayerId?: string,
  includeStatsAccum = true
): CompactPlayerDelta {
  const delta: CompactPlayerDelta = {
    id: nextPlayer.id,
    cash: nextPlayer.cash,
    netWorth: nextPlayer.netWorth,
    incomePerMin: nextPlayer.incomePerMin,
    expensesPerMin: nextPlayer.expensesPerMin,
    cashFlowPerMin: nextPlayer.cashFlowPerMin,
    electricityBalance: nextPlayer.electricityBalance,
    waterBalance: nextPlayer.waterBalance,
    sewageBalance: nextPlayer.sewageBalance,
    wasteBalance: nextPlayer.wasteBalance,
    researchPoints: Number(nextPlayer.researchPoints.toFixed(2)),
    skillPoints: nextPlayer.skillPoints,
    reputation: Number(nextPlayer.reputation.toFixed(1)),
    militaryPower: Number(nextPlayer.militaryPower.toFixed(1)),
    influence: nextPlayer.influence,
    corporationLevel: nextPlayer.corporationLevel,
    ownedPlotCount: nextPlayer.ownedPlotCount,
    inspectionRisk: nextPlayer.inspectionRisk,
    isEliminated: nextPlayer.isEliminated,
    insolvencyGraceTicks: nextPlayer.insolvencyGraceTicks,
    activeTaxReliefTicks: nextPlayer.activeTaxReliefTicks,
    totalRevenueEarned: Math.round(nextPlayer.totalRevenueEarned),
    coalitionId: nextPlayer.coalitionId,
    leftCoalitionCooldown: nextPlayer.leftCoalitionCooldown,
    strategicStrikesFired: nextPlayer.strategicStrikesFired,
    sanctionsTicksRemaining: nextPlayer.sanctionsTicksRemaining,
    connectionStatus: nextPlayer.connectionStatus,
  };

  const nextLastFin = nextPlayer.financialHistory[nextPlayer.financialHistory.length - 1];
  const prevLastFin = prevPlayer?.financialHistory[prevPlayer.financialHistory.length - 1];
  if (nextLastFin && (!prevLastFin || prevLastFin.tick !== nextLastFin.tick)) {
    delta.latestFinancialPoint = nextLastFin;
  }

  if (!prevPlayer || jsonShallowDiff(prevPlayer.warehouseStockpile, nextPlayer.warehouseStockpile)) {
    delta.warehouseStockpile = nextPlayer.warehouseStockpile;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.stockLocations, nextPlayer.stockLocations)) {
    delta.stockLocations = nextPlayer.stockLocations;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.actionCooldowns, nextPlayer.actionCooldowns)) {
    delta.actionCooldowns = nextPlayer.actionCooldowns;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.lastTickRevenueByCategory, nextPlayer.lastTickRevenueByCategory)) {
    delta.lastTickRevenueByCategory = nextPlayer.lastTickRevenueByCategory;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.lastTickCostsByCategory, nextPlayer.lastTickCostsByCategory)) {
    delta.lastTickCostsByCategory = nextPlayer.lastTickCostsByCategory;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.lastTickTaxes, nextPlayer.lastTickTaxes)) {
    delta.lastTickTaxes = nextPlayer.lastTickTaxes;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.globalTech, nextPlayer.globalTech)) {
    delta.globalTech = nextPlayer.globalTech;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.entrepreneurSkills, nextPlayer.entrepreneurSkills)) {
    delta.entrepreneurSkills = nextPlayer.entrepreneurSkills;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.loans, nextPlayer.loans)) {
    delta.loans = nextPlayer.loans;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.bonds, nextPlayer.bonds)) {
    delta.bonds = nextPlayer.bonds;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.treasuryBonds, nextPlayer.treasuryBonds)) {
    delta.treasuryBonds = nextPlayer.treasuryBonds;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.spiedPlayers, nextPlayer.spiedPlayers)) {
    delta.spiedPlayers = nextPlayer.spiedPlayers;
  }
  const canSeeGoals = !viewerPlayerId || nextPlayer.id === viewerPlayerId;
  if (canSeeGoals && (!prevPlayer || jsonShallowDiff(prevPlayer.secretGoals, nextPlayer.secretGoals))) {
    delta.secretGoals = nextPlayer.secretGoals;
  }
  if (!prevPlayer || jsonShallowDiff(prevPlayer.revealedFogPlots, nextPlayer.revealedFogPlots)) {
    delta.revealedFogPlots = nextPlayer.revealedFogPlots;
  }
  if (includeStatsAccum && (!prevPlayer || jsonShallowDiff(prevPlayer.statsAccum, nextPlayer.statsAccum))) {
    delta.statsAccum = nextPlayer.statsAccum;
  }

  return delta;
}

/**
 * Tworzy lekki, w pełni serializowalny JSON snapshot stanu gry bez zbędnej historii wykresów
 * ani struktur nienatywnych dla WebRTC DataConnection (Set/Map/funkcje/cykle).
 */
export function sanitizeStateForNetwork(state: GameState, viewerPlayerId?: string): GameState {
  return buildCompactSnapshotMeta(state, true, viewerPlayerId);
}

export function buildStateDelta(
  prev: GameState,
  next: GameState,
  seq?: number,
  hostSyncHealth?: SyncHealthStatus,
  viewerPlayerId?: string
): GameStateDelta {
  const prevPlots = prev.plots;
  const nextPlots = next.plots;
  const changedPlots: Plot[] = [];
  const buildingMetrics: CompactBuildingMetricPatch[] = [];

  for (let i = 0; i < nextPlots.length; i++) {
    const np = nextPlots[i];
    const pp = prevPlots[i];
    const kind = classifyPlotDelta(pp, np);
    if (kind === 'unchanged') continue;
    if (kind === 'metrics_only' && np.building) {
      const nb = np.building;
      const patch: CompactBuildingMetricPatch = {
        p: np.id,
        r: nb.revenue,
        n: nb.netProfit,
        c: nb.condition,
        d: nb.damagePercent,
        e: nb.efficiency,
        nf: encodeBuildingStatusMask(nb),
      };
      if (nb.fuelStored !== undefined) patch.fs = nb.fuelStored;
      if (nb.fuelLevel !== undefined) patch.fl = nb.fuelLevel;
      if (nb.activeResearchProgress !== undefined && nb.activeResearchId) {
        patch.ap = nb.activeResearchProgress;
      }
      buildingMetrics.push(patch);
    } else {
      changedPlots.push(toJsonSafe(stripLegacySseFromPlot(np, viewerPlayerId, next)));
    }
  }

  // Tylko bieżące zmiany cen surowców (zamiast 24x historii i 20x świec co tick!)
  const resourcePriceUpdates: CompactResourcePriceUpdate[] = [];
  for (let i = 0; i < next.resourcePrices.length; i++) {
    const nrp = next.resourcePrices[i];
    const prp = prev.resourcePrices[i];
    const lastCandle = nrp.candles[nrp.candles.length - 1];
    const prevLastCandle = prp?.candles[prp.candles.length - 1];
    if (
      !prp ||
      prp.price !== nrp.price ||
      prp.supply !== nrp.supply ||
      prp.demand !== nrp.demand ||
      (lastCandle && lastCandle.tick !== prevLastCandle?.tick)
    ) {
      const candleTuple: [number, number, number, number, number] | undefined =
        lastCandle && lastCandle.tick !== prevLastCandle?.tick
          ? [
              lastCandle.tick,
              lastCandle.open,
              lastCandle.high,
              lastCandle.low,
              lastCandle.close,
            ]
          : undefined;
      resourcePriceUpdates.push({
        type: nrp.type,
        price: nrp.price,
        previousPrice: nrp.previousPrice,
        changePercent: nrp.changePercent,
        supply: Number(nrp.supply.toFixed(1)),
        demand: Number(nrp.demand.toFixed(1)),
        ...(candleTuple ? { c: candleTuple } : {}),
      });
    }
  }

  // Lekkie różnice graczy (statsAccum synchronizowane co 10 ticków lub po zakończeniu meczu)
  const includeStatsAccum = next.time.tick % 10 === 0 || Boolean(next.winnerId);
  const prevById = new Map(prev.players.map((p) => [p.id, p]));
  const playerDeltas = next.players.map((np) =>
    buildCompactPlayerDelta(prevById.get(np.id), np, viewerPlayerId, includeStatsAccum)
  );

  // Przyrostowe artykuły prasowe: zawsze najnowsze 16 (slice(0, 16)), wysyłane tylko nowo dodane (~0.3 KB zamiast ~6.5 KB!)
  let newsAdded: GameState['news'] | undefined;
  if (next.news.length >= prev.news.length && (prev.news[0]?.id !== next.news[0]?.id || prev.news.length !== next.news.length)) {
    const prevNewsIds = new Set(prev.news.slice(0, 24).map((n) => n.id));
    const fresh = next.news.slice(0, 16).filter((n) => !prevNewsIds.has(n.id));
    if (fresh.length > 0) {
      newsAdded = fresh;
    }
  }

  // Najnowsza próbka statystyk meczu (zamiast 48 próbek co tick!)
  const nextStats = next.matchStatsHistory ?? [];
  const prevStats = prev.matchStatsHistory ?? [];
  const latestMatchStatSample =
    nextStats.length > 0 &&
    (nextStats.length !== prevStats.length ||
      nextStats[nextStats.length - 1]?.tick !== prevStats[prevStats.length - 1]?.tick)
      ? nextStats[nextStats.length - 1]
      : undefined;

  const snapshotMeta = buildCompactSnapshotMeta(next, false as const, viewerPlayerId, prev);

  return toJsonSafe({
    __delta: true as const,
    ...(seq !== undefined ? { seq } : {}),
    ...(hostSyncHealth !== undefined ? { hostSyncHealth } : {}),
    changedPlots,
    ...(buildingMetrics.length > 0 ? { buildingMetrics } : {}),
    ...(resourcePriceUpdates.length > 0 ? { resourcePriceUpdates } : {}),
    playerDeltas,
    ...(latestMatchStatSample ? { latestMatchStatSample } : {}),
    ...(newsAdded ? { newsAdded } : {}),
    snapshotMeta,
  });
}

export function applyStateDelta(current: GameState, delta: GameStateDelta): GameState {
  let updatedPlots = current.plots;
  const hasPlotPatches =
    delta.changedPlots.length > 0 || (delta.buildingMetrics?.length ?? 0) > 0;
  if (hasPlotPatches) {
    updatedPlots = [...current.plots];
    const idxById = new Map<string, number>();
    for (let i = 0; i < updatedPlots.length; i++) {
      idxById.set(updatedPlots[i].id, i);
    }
    for (const cp of delta.changedPlots) {
      const idx = idxById.get(cp.id);
      if (idx !== undefined) {
        updatedPlots[idx] = stripLegacySseFromPlot(cp);
      }
    }
    if (delta.buildingMetrics && delta.buildingMetrics.length > 0) {
      for (const m of delta.buildingMetrics) {
        const idx = idxById.get(m.p);
        if (idx === undefined) continue;
        const origPlot = updatedPlots[idx];
        if (!origPlot.building) continue;
        const mask = m.nf ?? 0;
        const nextBldg = {
          ...origPlot.building,
          revenue: m.r,
          netProfit: m.n,
          condition: m.c,
          damagePercent: m.d,
          efficiency: m.e,
          ...(m.fs !== undefined ? { fuelStored: m.fs } : {}),
          ...(m.fl !== undefined ? { fuelLevel: m.fl } : {}),
          ...(m.ap !== undefined ? { activeResearchProgress: m.ap } : {}),
          status: {
            ...origPlot.building.status,
            noFuel: Boolean(mask & 1),
            noPower: Boolean(mask & 2),
            noWater: Boolean(mask & 4),
            missingInputs: Boolean(mask & 8),
            storageFull: Boolean(mask & 16),
            noRoadLink: Boolean(mask & 32),
          },
        };
        updatedPlots[idx] = { ...origPlot, building: nextBldg };
      }
    }
  }

  let updatedResourcePrices = delta.snapshotMeta.resourcePrices ?? current.resourcePrices;
  if (delta.resourcePriceUpdates && delta.resourcePriceUpdates.length > 0) {
    const updMap = new Map(delta.resourcePriceUpdates.map((u) => [u.type, u]));
    updatedResourcePrices = updatedResourcePrices.map((rp) => {
      const u = updMap.get(rp.type);
      if (!u) return rp;
      const decodedCandle = u.c
        ? {
            tick: u.c[0],
            open: u.c[1],
            high: u.c[2],
            low: u.c[3],
            close: u.c[4],
          }
        : undefined;
      const isNewCandle =
        Boolean(decodedCandle) && rp.candles[rp.candles.length - 1]?.tick !== decodedCandle!.tick;
      const nextHistory = isNewCandle ? [...rp.history.slice(-23), u.price] : rp.history;
      const nextCandles = isNewCandle ? [...rp.candles.slice(-19), decodedCandle!] : rp.candles;
      return {
        ...rp,
        price: u.price,
        previousPrice: u.previousPrice,
        changePercent: u.changePercent,
        supply: u.supply,
        demand: u.demand,
        history: nextHistory,
        candles: nextCandles,
      };
    });
  }

  let updatedPlayers = delta.snapshotMeta.players ?? current.players;
  if (delta.playerDeltas && delta.playerDeltas.length > 0) {
    const pdMap = new Map(delta.playerDeltas.map((pd) => [pd.id, pd]));
    updatedPlayers = updatedPlayers.map((pl) => {
      const pd = pdMap.get(pl.id);
      if (!pd) return pl;
      const nextFinHistory =
        pd.latestFinancialPoint &&
        pl.financialHistory[pl.financialHistory.length - 1]?.tick !== pd.latestFinancialPoint.tick
          ? [...pl.financialHistory.slice(-23), pd.latestFinancialPoint]
          : pl.financialHistory;
      return {
        ...pl,
        cash: pd.cash,
        netWorth: pd.netWorth,
        incomePerMin: pd.incomePerMin,
        expensesPerMin: pd.expensesPerMin,
        cashFlowPerMin: pd.cashFlowPerMin,
        electricityBalance: pd.electricityBalance,
        waterBalance: pd.waterBalance,
        sewageBalance: pd.sewageBalance ?? pl.sewageBalance,
        wasteBalance: pd.wasteBalance ?? pl.wasteBalance,
        researchPoints: pd.researchPoints,
        skillPoints: pd.skillPoints,
        reputation: pd.reputation,
        militaryPower: pd.militaryPower,
        influence: pd.influence,
        corporationLevel: pd.corporationLevel,
        ownedPlotCount: pd.ownedPlotCount ?? pl.ownedPlotCount,
        inspectionRisk: pd.inspectionRisk,
        isEliminated: pd.isEliminated,
        insolvencyGraceTicks: pd.insolvencyGraceTicks ?? pl.insolvencyGraceTicks,
        activeTaxReliefTicks: pd.activeTaxReliefTicks,
        totalRevenueEarned: pd.totalRevenueEarned,
        coalitionId: pd.coalitionId !== undefined ? pd.coalitionId : pl.coalitionId,
        leftCoalitionCooldown: pd.leftCoalitionCooldown ?? pl.leftCoalitionCooldown,
        strategicStrikesFired: pd.strategicStrikesFired ?? pl.strategicStrikesFired,
        sanctionsTicksRemaining: pd.sanctionsTicksRemaining ?? pl.sanctionsTicksRemaining,
        connectionStatus: pd.connectionStatus ?? pl.connectionStatus,
        financialHistory: nextFinHistory,
        warehouseStockpile: pd.warehouseStockpile ?? pl.warehouseStockpile,
        stockLocations: pd.stockLocations ?? pl.stockLocations,
        actionCooldowns: pd.actionCooldowns ?? pl.actionCooldowns,
        lastTickRevenueByCategory: pd.lastTickRevenueByCategory ?? pl.lastTickRevenueByCategory,
        lastTickCostsByCategory: pd.lastTickCostsByCategory ?? pl.lastTickCostsByCategory,
        lastTickTaxes: pd.lastTickTaxes ?? pl.lastTickTaxes,
        globalTech: pd.globalTech ?? pl.globalTech,
        entrepreneurSkills: pd.entrepreneurSkills ?? pl.entrepreneurSkills,
        loans: pd.loans ?? pl.loans,
        bonds: pd.bonds ?? pl.bonds,
        treasuryBonds: pd.treasuryBonds ?? pl.treasuryBonds,
        spiedPlayers: pd.spiedPlayers ?? pl.spiedPlayers,
        secretGoals: pd.secretGoals ?? pl.secretGoals,
        revealedFogPlots: pd.revealedFogPlots ?? pl.revealedFogPlots,
        statsAccum: pd.statsAccum ?? pl.statsAccum,
      };
    });
  }

  let updatedMatchStats = delta.snapshotMeta.matchStatsHistory ?? current.matchStatsHistory ?? [];
  if (
    delta.latestMatchStatSample &&
    updatedMatchStats[updatedMatchStats.length - 1]?.tick !== delta.latestMatchStatSample.tick
  ) {
    updatedMatchStats = [...updatedMatchStats.slice(-47), delta.latestMatchStatSample];
  }

  let updatedNews = delta.snapshotMeta.news ?? current.news;
  if (delta.newsAdded && delta.newsAdded.length > 0) {
    const addedIds = new Set(delta.newsAdded.map((n) => n.id));
    updatedNews = [...delta.newsAdded, ...updatedNews.filter((n) => !addedIds.has(n.id))].slice(0, 16);
  }

  return {
    ...current,
    ...delta.snapshotMeta,
    news: updatedNews,
    players: updatedPlayers,
    resourcePrices: updatedResourcePrices,
    matchStatsHistory: updatedMatchStats,
    vehicles: delta.snapshotMeta.vehicles ?? current.vehicles,
    transportLines: delta.snapshotMeta.transportLines ?? current.transportLines,
    plots: updatedPlots,
    globalTechDefs: current.globalTechDefs,
    entrepreneurSkillDefs: current.entrepreneurSkillDefs,
  };
}

function chunkSerializedPayload(
  payloadJson: string,
  transferIdPrefix: string,
  maxChunkBytes = MAX_WEBRTC_CHUNK_BYTES
): NetworkMessage[] {
  const transferId = `${transferIdPrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const payloadEnvelopeBytes = 256;
  const rawChunks = splitJsonIntoByteChunks(
    payloadJson,
    Math.floor((maxChunkBytes - payloadEnvelopeBytes) * 0.78)
  );

  const finalChunks: string[] = [];
  for (const part of rawChunks) {
    const wrappedLen = getUtf8ByteLength(
      JSON.stringify({
        kind: 'STATE_SYNC_CHUNK',
        transferId,
        index: 0,
        total: 999,
        data: part,
      })
    );
    if (wrappedLen <= maxChunkBytes) {
      finalChunks.push(part);
    } else {
      finalChunks.push(
        ...splitJsonIntoByteChunks(
          part,
          Math.floor((maxChunkBytes - payloadEnvelopeBytes) * 0.55)
        )
      );
    }
  }

  return finalChunks.map((data, index) => ({
    kind: 'STATE_SYNC_CHUNK',
    transferId,
    index,
    total: finalChunks.length,
    data,
  }));
}

export function buildStateDeltaMessages(
  prev: GameState,
  next: GameState,
  transferIdPrefix = 'delta',
  seq?: number,
  hostSyncHealth?: SyncHealthStatus,
  opts?: { maxChunkBytes?: number; viewerPlayerId?: string }
): NetworkMessage[] {
  const maxChunkBytes = opts?.maxChunkBytes ?? MAX_WEBRTC_CHUNK_BYTES;
  const delta = buildStateDelta(prev, next, seq, hostSyncHealth, opts?.viewerPlayerId);
  const directMsg: NetworkMessage = { kind: 'STATE_DELTA', delta };
  const directJson = JSON.stringify(directMsg);
  if (getUtf8ByteLength(directJson) <= maxChunkBytes) {
    return [directMsg];
  }
  return chunkSerializedPayload(JSON.stringify(delta), transferIdPrefix, maxChunkBytes);
}

/**
 * Buduje listę komunikatów (pojedynczy STATE_SYNC albo chunki <= maxChunkBytes) do wysłania przez DataChannel / WS.
 */
export function buildStateSyncMessages(
  state: GameState,
  transferIdPrefix = 'sync',
  opts?: { maxChunkBytes?: number; viewerPlayerId?: string }
): NetworkMessage[] {
  const maxChunkBytes = opts?.maxChunkBytes ?? MAX_WEBRTC_CHUNK_BYTES;
  const safe = sanitizeStateForNetwork(state, opts?.viewerPlayerId);
  const directMsg: NetworkMessage = { kind: 'STATE_SYNC', state: safe };
  const directJson = JSON.stringify(directMsg);
  if (getUtf8ByteLength(directJson) <= maxChunkBytes) {
    return [directMsg];
  }
  return chunkSerializedPayload(JSON.stringify(safe), transferIdPrefix, maxChunkBytes);
}

export function translatePeerError(err: unknown): string {
  const rawType =
    typeof err === 'object' && err !== null && 'type' in err
      ? String((err as { type?: unknown }).type)
      : '';
  const en = getCurrentLanguage() === 'en';
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : en
          ? 'Unknown network error'
          : 'Nieznany błąd sieci';

  switch (rawType) {
    case 'peer-unavailable':
      return en
        ? 'No room found with that code. Check the code or confirm the Host still has the match open.'
        : 'Nie znaleziono pokoju o podanym kodzie. Sprawdź kod lub upewnij się, że Host nadal ma otwartą grę.';
    case 'unavailable-id':
      return en
        ? 'Generated room code is already taken. Try creating the room again.'
        : 'Wygenerowany kod pokoju jest już zajęty. Spróbuj ponownie utworzyć pokój.';
    case 'network':
      return en
        ? 'Lost connection to the WebRTC signaling server. Check your internet and retry.'
        : 'Utracono połączenie z serwerem sygnalizacyjnym WebRTC. Sprawdź internet lub spróbuj ponownie.';
    case 'browser-incompatible':
      return en
        ? 'Your browser does not support WebRTC DataChannel required for online multiplayer.'
        : 'Twoja przeglądarka nie obsługuje WebRTC DataChannel wymaganego do trybu sieciowego.';
    case 'ssl-unavailable':
      return en
        ? 'The signaling server requires a secure HTTPS/WSS connection.'
        : 'Serwer sygnalizacyjny wymaga bezpiecznego połączenia HTTPS/WSS.';
    case 'webrtc':
      return en
        ? 'P2P connection error (NAT/Firewall blocked direct WebRTC DataChannel).'
        : 'Błąd połączenia P2P (NAT/Firewall zablokował bezpośredni kanał WebRTC).';
    default:
      return en ? `WebRTC network error: ${rawMsg}` : `Błąd sieci WebRTC: ${rawMsg}`;
  }
}

export interface P2PReadinessReport {
  ok: boolean;
  transport: NetworkTransportMode;
  protocol: string;
  stunConfigured: boolean;
  turnConfigured: boolean;
  turnUrls: string[];
  supabaseConfigured: boolean;
  latencyMs: number;
  message: string;
}

export async function testP2PReadiness(): Promise<P2PReadinessReport> {
  const started = performance.now();
  const en = getCurrentLanguage() === 'en';
  const protocol =
    typeof window !== 'undefined' ? window.location.protocol : 'https:';
  const turnDiag = getTurnDiagnostics();
  const supabaseConfigured = isSupabaseDirectoryConfigured();
  const preferredMode = getPreferredTransportMode();

  if (preferredMode === 'supabase' && supabaseConfigured) {
    const wsRes = await testSupabaseRealtimeReadiness();
    return {
      ok: wsRes.ok,
      transport: 'supabase',
      protocol,
      stunConfigured: typeof RTCPeerConnection !== 'undefined',
      turnConfigured: turnDiag.configured,
      turnUrls: turnDiag.urls,
      supabaseConfigured: true,
      latencyMs: wsRes.latencyMs,
      message: wsRes.ok
        ? en
          ? 'Supabase Cloud WebSocket (Hotspot-ready HTTPS:443) ready.'
          : 'Serwer chmurowy Supabase WS (gotowy na Hotspot HTTPS:443) potwierdzony.'
        : en
          ? `Supabase WS connection check failed: ${wsRes.message}`
          : `Test połączenia Supabase WS nieudany: ${wsRes.message}`,
    };
  }

  if (typeof RTCPeerConnection === 'undefined') {
    return {
      ok: false,
      transport: 'peerjs',
      protocol,
      stunConfigured: false,
      turnConfigured: turnDiag.configured,
      turnUrls: turnDiag.urls,
      supabaseConfigured,
      latencyMs: 0,
      message: en
        ? 'Your browser does not support RTCPeerConnection.'
        : 'Przeglądarka nie obsługuje interfejsu RTCPeerConnection.',
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    let tempPeer: Peer | null = null;

    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        tempPeer?.destroy();
      } catch {
        // Ignoruj błąd czyszczenia tymczasowego peer
      }
      resolve({
        ok,
        transport: 'peerjs',
        protocol,
        stunConfigured: true,
        turnConfigured: turnDiag.configured,
        turnUrls: turnDiag.urls,
        supabaseConfigured,
        latencyMs: Math.round(performance.now() - started),
        message,
      });
    };

    const timer = window.setTimeout(() => {
      finish(
        false,
        en
          ? 'Timed out after 8s testing PeerJS signaling server (WSS/STUN).'
          : 'Przekroczono limit 8 s podczas testu serwera sygnalizacyjnego PeerJS (WSS/STUN).'
      );
    }, 8_000);

    try {
      tempPeer = new Peer(getPeerOptions());
      tempPeer.on('open', (id) => {
        const relayForced = getForceTurnRelay();
        const relaySuffix = relayForced ? ' [FORCE RELAY]' : '';
        const transportSummary =
          protocol === 'https:'
            ? turnDiag.configured
              ? `WSS/HTTPS + STUN + TURN/TURNS:443${relaySuffix}`
              : `WSS/HTTPS + STUN${relaySuffix}`
            : turnDiag.configured
              ? `WS + STUN + TURN/TURNS:443${relaySuffix}`
              : `WS + STUN${relaySuffix}`;
        finish(
          true,
          en
            ? `P2P ready (${transportSummary}, probe ID: ${id.slice(0, 8)}…).`
            : `Gotowość P2P potwierdzona (${transportSummary}, ID testowe: ${id.slice(0, 8)}…).`
        );
      });
      tempPeer.on('error', (err) => {
        finish(false, translatePeerError(err));
      });
    } catch (e) {
      finish(false, translatePeerError(e));
    }
  });
}

export interface MultiplayerCallbacks {
  onLobbyChange: (lobby: LobbyState) => void;
  onGameStartSignal: (lobby: LobbyState, localPlayerId: string) => void;
  onGameOver?: (victoryFullState: GameState, localPlayerId: string) => void;
  onContinueGame?: () => void;
  onStateSync: (state: GameState, localPlayerId: string) => void;
  onClientAction: (action: PlayerAction) => void;
  onRequestFullSync: () => GameState | null;
  onClientReconnected: (playerId: string) => void;
  onActionFeedback: (ok: boolean, message: string) => void;
  onPeerDisconnected: (playerId: string) => void;
  onHostDisconnected: () => void;
  onKicked?: (reason: string) => void;
  onConnectionStage: (stage: ConnectionStage, label: string) => void;
  onSyncHealthChange?: (health: SyncHealthStatus) => void;
  onError: (msg: string) => void;
}

export interface PeerLinkLike {
  peer: string;
  open: boolean;
  dataChannel?: { bufferedAmount?: number };
  send: (data: unknown) => void;
  close: () => void;
  on: (event: string, cb: (arg?: unknown) => void) => void;
}

function parseIncomingNetworkMessage(raw: unknown): NetworkMessage | null {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as NetworkMessage) : null;
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== 'object') return null;
  return raw as NetworkMessage;
}

export class MultiplayerManager {
  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private clientConns: Map<string, DataConnection> = new Map();
  private peerToPlayerId: Map<string, string> = new Map();
  private callbacks: Partial<MultiplayerCallbacks> = {};
  private lobby: LobbyState | null = null;
  private isHostFlag = false;
  private localPlayerId = 'player_1';
  private heartbeatTimer: number | null = null;
  private startRetryTimer: number | null = null;
  private startRetryAttempts = 0;
  private ackedPlayerIds: Set<string> = new Set();
  private lastBroadcastedState: GameState | null = null;
  private lastDeltaBaseline: GameState | null = null;
  private deltasSinceFull = 0;
  private lastClientState: GameState | null = null;
  private lastStartTimestamp = 0;
  private ackedStartTimestamp = 0;
  private hasReceivedInitialSync = false;
  private chunkAssembler = new StateChunkAssembler();
  private lastSyncSentAt = 0;
  private lastFullSyncAt = 0;
  private outboundDeltaSeq = 0;
  private lastClientDeltaSeq = 0;
  private lastGapSyncRequestAt = 0;
  private lastTickDurationMs = 0;
  private adaptiveSyncIntervalMs = MIN_SYNC_INTERVAL_MS;
  private syncHealthState: SyncHealthStatus = 'stable';
  // Mapa timerów opóźnionego rozłączenia (grace period 6s) – klucz: peerId klienta lub 'host'
  private disconnectGraceTimers: Map<string, number> = new Map();
  // Znacznik czasu ostatniej aktywności (heartbeat/data) per peerId
  private lastActivityAt: Map<string, number> = new Map();
  private publicLobbyTimer: number | null = null;
  private publishedRoomCode: string | null = null;
  private joinAttemptSeq = 0;
  private activeTransport: NetworkTransportMode = getPreferredTransportMode();
  private supabaseRoom: SupabaseRealtimeRoom | null = null;
  private hostRoomPassword = '';
  private hostRoomPasswordHash = '';
  private playerSessionTokens: Map<string, string> = new Map();
  private localSessionToken: string | null = null;
  private bannedPeerIds: Set<string> = new Set();
  private bannedIdentityKeys: Set<string> = new Set();
  private lastRoomCreatedAt = 0;

  setCallbacks(cb: Partial<MultiplayerCallbacks>): void {
    this.callbacks = { ...this.callbacks, ...cb };
  }

  private setStage(stage: ConnectionStage, label: string): void {
    this.callbacks.onConnectionStage?.(stage, label);
  }

  get isHost(): boolean {
    return this.isHostFlag;
  }

  get currentTransport(): NetworkTransportMode {
    return this.activeTransport;
  }

  get currentLobby(): LobbyState | null {
    return this.lobby;
  }

  get myPlayerId(): string {
    return this.localPlayerId;
  }

  /**
   * Umożliwia wstrzyknięcie wirtualnego stanu Hosta i połączeń w testach integracyjnych.
   */
  attachHostTestSession(lobby: LobbyState, conns: Map<string, PeerLinkLike>, peerMap: Map<string, string>): void {
    this.disconnect();
    this.isHostFlag = true;
    this.localPlayerId = 'player_1';
    this.lobby = lobby;
    this.clientConns = conns as unknown as Map<string, DataConnection>;
    this.peerToPlayerId = new Map(peerMap);
    for (const [pid, conn] of conns.entries()) {
      conn.on('data', (raw) => {
        const msg = parseIncomingNetworkMessage(raw);
        if (msg) this.handleHostIncoming(conn as unknown as DataConnection, msg);
      });
      if (!this.peerToPlayerId.has(pid)) {
        this.peerToPlayerId.set(pid, pid);
      }
    }
  }

  attachClientTestConnection(conn: PeerLinkLike, assignedPlayerId: string): void {
    this.disconnect();
    this.isHostFlag = false;
    this.localPlayerId = assignedPlayerId;
    this.hostConn = conn as unknown as DataConnection;
    conn.on('data', (raw) => {
      const msg = parseIncomingNetworkMessage(raw);
      if (msg) this.handleClientIncoming(msg);
    });
  }

  async createRoom(
    hostName: string,
    companyName: string,
    color: string,
    opts?: {
      archetype?: ArchetypeId;
      playerCard?: PlayerCardProfile;
      isPublic?: boolean;
      roomName?: string;
      roomPassword?: string;
      hostDivision?: PvPDivisionId;
      hostPrestige?: number;
      hostUnlockedScenarios?: ScenarioId[];
      transport?: NetworkTransportMode;
    }
  ): Promise<LobbyState> {
    const lang = getCurrentLanguage();
    const en = lang === 'en';
    const now = Date.now();
    if (now - this.lastRoomCreatedAt < 4_500) {
      const waitSec = Math.ceil((4_500 - (now - this.lastRoomCreatedAt)) / 1000);
      throw new Error(
        en
          ? `Please wait ${waitSec}s before creating another room.`
          : `Odczekaj ${waitSec} s przed utworzeniem kolejnego pokoju.`
      );
    }

    const nickCheck = validateCleanText(hostName || 'Host', { minLen: 2, maxLen: 24 });
    if (!nickCheck.ok) {
      throw new Error(getProfanityErrorMessage(nickCheck, lang, en ? 'Nickname' : 'Nick'));
    }
    const compCheck = validateCleanText(companyName || 'Dominion Capital S.A.', { minLen: 2, maxLen: 36 });
    if (!compCheck.ok) {
      throw new Error(getProfanityErrorMessage(compCheck, lang, en ? 'Company name' : 'Nazwa firmy'));
    }
    if (opts?.roomName && opts.roomName.trim()) {
      const roomCheck = validateCleanText(opts.roomName, { minLen: 2, maxLen: 42, checkReserved: false });
      if (!roomCheck.ok) {
        throw new Error(getProfanityErrorMessage(roomCheck, lang, en ? 'Room name' : 'Nazwa pokoju'));
      }
    }

    this.lastRoomCreatedAt = now;
    this.disconnect();
    this.hostRoomPassword = (opts?.roomPassword ?? '').trim().slice(0, 24);
    const roomCode = generateRoomCode();
    this.hostRoomPasswordHash = this.hostRoomPassword
      ? await hashRoomPasswordSha256(roomCode, this.hostRoomPassword)
      : '';
    const peerId = roomCodeToPeerId(roomCode);
    this.isHostFlag = true;
    this.localPlayerId = 'player_1';
    const requestedTransport = opts?.transport ?? getPreferredTransportMode();
    const transport: NetworkTransportMode =
      requestedTransport === 'supabase' && isSupabaseRealtimeConfigured()
        ? 'supabase'
        : 'peerjs';
    this.activeTransport = transport;
    this.setStage(
      'signaling',
      transport === 'supabase'
        ? en
          ? 'Connecting to Supabase Cloud WebSocket...'
          : 'Łączenie z serwerem chmurowym Supabase (WebSocket)...'
        : en
          ? 'Connecting to WebRTC signaling server...'
          : 'Łączenie z serwerem sygnalizacyjnym WebRTC...'
    );

    const initialLobby: LobbyState = {
      roomCode,
      mode: 'mp_fast',
      mapSize: 24,
      aiDifficulty: 2,
      maxPlayers: 8,
      disastersEnabled: false,
      victoryMode: 'solo',
      dominationThreshold: 75,
      netWorthTarget: DEFAULT_BILLIONAIRE_TARGET,
      difficultyPreset: 'standard',
      scenarioId: 'sandbox',
      mutators: { ...DEFAULT_MUTATORS },
      isPublic: opts?.isPublic ?? true,
      hasPassword: Boolean(this.hostRoomPassword),
      roomName:
        opts?.roomName?.trim() ||
        (en ? `${nickCheck.sanitized}'s Session (${roomCode})` : `Sesja ${nickCheck.sanitized} (${roomCode})`),
      hostDivision: opts?.hostDivision ?? opts?.playerCard?.pvpDivisionId ?? 'startup',
      hostPrestige: opts?.hostPrestige ?? opts?.playerCard?.prestigeLevel ?? 0,
      hostUnlockedScenarios: opts?.hostUnlockedScenarios ?? ['sandbox', 'gold_rush', 'missile_warfare'],
      gameStarted: false,
      players: [
        {
          id: 'player_1',
          peerId,
          name: nickCheck.sanitized,
          companyName: compCheck.sanitized,
          color: color || PLAYER_COLORS[0],
          isHost: true,
          isAI: false,
          ready: true,
          connected: true,
          archetype: opts?.archetype ?? 'standard',
          playerCard: opts?.playerCard,
        },
      ],
    };
    this.lobby = initialLobby;

    if (transport === 'supabase') {
      const sbRoom = new SupabaseRealtimeRoom({
        roomCode,
        localPeerId: peerId,
        hostPeerId: peerId,
        role: 'host',
      });
      this.supabaseRoom = sbRoom;
      sbRoom.onClientConnection = (conn) => {
        this.setupHostClientConnection(conn as unknown as DataConnection);
      };
      try {
        await sbRoom.connect(CONNECTION_TIMEOUT_MS);
        this.startHeartbeat();
        this.startPublicDirectoryHeartbeat();
        this.setStage(
          'connected',
          getCurrentLanguage() === 'en'
            ? `Room ${roomCode} live on Supabase WS — waiting for players.`
            : `Pokój ${roomCode} aktywny w chmurze Supabase (WS) — oczekiwanie na graczy.`
        );
        this.callbacks.onLobbyChange?.(initialLobby);
        return initialLobby;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : getCurrentLanguage() === 'en'
              ? 'Failed to open Supabase WS room.'
              : 'Nie udało się uruchomić pokoju na serwerze Supabase WS.';
        this.setStage('error', msg);
        this.callbacks.onError?.(msg);
        this.disconnect();
        throw new Error(msg);
      }
    }

    return new Promise((resolve, reject) => {
      const peer = new Peer(peerId, getPeerOptions());
      this.peer = peer;
      let settled = false;

      const timeout = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        const msg =
          getCurrentLanguage() === 'en'
            ? 'Timed out after 10s connecting to the WebRTC signaling server.'
            : 'Przekroczono limit 10 s połączenia z serwerem sygnalizacyjnym WebRTC.';
        this.setStage('error', msg);
        this.disconnect();
        reject(new Error(msg));
      }, CONNECTION_TIMEOUT_MS);

      peer.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.startHeartbeat();
        this.startPublicDirectoryHeartbeat();
        this.setStage(
          'connected',
          getCurrentLanguage() === 'en'
            ? `Room ${roomCode} active — waiting for players.`
            : `Pokój ${roomCode} aktywny — oczekiwanie na graczy.`
        );
        this.callbacks.onLobbyChange?.(initialLobby);
        resolve(initialLobby);
      });

      peer.on('connection', (conn) => {
        this.setupHostClientConnection(conn);
      });

      peer.on('error', (err) => {
        const msg = translatePeerError(err);
        this.setStage('error', msg);
        this.callbacks.onError?.(msg);
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          this.disconnect();
          reject(new Error(msg));
        }
      });
    });
  }

  private setupHostClientConnection(conn: DataConnection): void {
    if (conn.open) {
      this.clientConns.set(conn.peer, conn);
      this.lastActivityAt.set(conn.peer, Date.now());
    }
    conn.on('open', () => {
      this.clientConns.set(conn.peer, conn);
      this.lastActivityAt.set(conn.peer, Date.now());
      // Anuluj ewentualny timer grace-period gdy klient wrócił do sieci
      this.cancelGraceTimer(conn.peer);
    });

    conn.on('data', (raw) => {
      // Zarejestruj aktywność → anuluj timer rozłączenia grace-period
      this.lastActivityAt.set(conn.peer, Date.now());
      this.cancelGraceTimer(conn.peer);
      const msg = parseIncomingNetworkMessage(raw);
      if (!msg) return;
      this.handleHostIncoming(conn, msg);
    });

    conn.on('close', () => {
      const pid = this.peerToPlayerId.get(conn.peer);
      if (!pid || !this.lobby) {
        this.clientConns.delete(conn.peer);
        this.peerToPlayerId.delete(conn.peer);
        return;
      }
      // Lobby jeszcze nie ruszyło → natychmiastowe usunięcie z listy graczy
      if (!this.lobby.gameStarted) {
        this.clientConns.delete(conn.peer);
        this.peerToPlayerId.delete(conn.peer);
        const lp = this.lobby.players.find((p) => p.id === pid);
        if (lp) lp.connected = false;
        this.lobby.players = this.lobby.players.filter((p) => p.id !== pid);
        this.broadcastLobby();
        return;
      }
      // Gra trwa → 6-sekundowy grace period: czekamy czy połączenie wróci
      if (this.disconnectGraceTimers.has(conn.peer)) return; // już czekamy
      const peerIdSnapshot = conn.peer;
      const pidSnapshot = pid;
      const lobbyRef = this.lobby;
      const lp = lobbyRef.players.find((p) => p.id === pidSnapshot);
      if (lp) lp.connected = false;
      const timerId = globalThis.setTimeout(() => {
        this.disconnectGraceTimers.delete(peerIdSnapshot);
        // Sprawdź czy klient nie wrócił w międzyczasie
        const reconnected = this.clientConns.get(peerIdSnapshot)?.open;
        if (reconnected) return;
        this.clientConns.delete(peerIdSnapshot);
        this.peerToPlayerId.delete(peerIdSnapshot);
        this.callbacks.onPeerDisconnected?.(pidSnapshot);
      }, DISCONNECT_GRACE_MS) as unknown as number;
      this.disconnectGraceTimers.set(conn.peer, timerId);
    });

    conn.on('error', () => {
      // Błąd nie jest powodem do natychmiastowego ogłoszenia rozłączenia –
      // zdarzenie 'close' też nastąpi jeśli połączenie faktycznie padło.
    });
  }

  /** Anuluje timer grace-period dla danego peerId (gdy klient wrócił). */
  private cancelGraceTimer(peerId: string): void {
    const existing = this.disconnectGraceTimers.get(peerId);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.disconnectGraceTimers.delete(peerId);
    }
  }

  /** Anuluje wszystkie aktywne timery grace-period. */
  private clearAllGraceTimers(): void {
    for (const timerId of this.disconnectGraceTimers.values()) {
      clearTimeout(timerId);
    }
    this.disconnectGraceTimers.clear();
  }

  private handleHostIncoming(conn: DataConnection, msg: NetworkMessage): void {
    if (!this.lobby) return;
    this.clientConns.set(conn.peer, conn);
    // Każdy odebrany pakiet od klienta anuluje jego grace timer rozłączenia
    this.lastActivityAt.set(conn.peer, Date.now());
    this.cancelGraceTimer(conn.peer);

    if (msg.kind === 'join_request') {
      const lang = getCurrentLanguage();
      const en = lang === 'en';
      const idKey = `${msg.name.trim().toLowerCase()}|${msg.companyName.trim().toLowerCase()}`;
      if (this.bannedPeerIds.has(conn.peer) || this.bannedIdentityKeys.has(idKey)) {
        conn.send({
          kind: 'join_rejected',
          reason: en
            ? 'You were removed from this lobby session by the Host.'
            : 'Zostałeś usunięty z tej sesji lobby przez Hosta.',
        } satisfies NetworkMessage);
        return;
      }

      if (this.hostRoomPasswordHash && (msg.passwordHash ?? '') !== this.hostRoomPasswordHash) {
        conn.send({
          kind: 'join_rejected',
          reason: en
            ? 'Incorrect room password / PIN.'
            : 'Nieprawidłowe hasło / kod PIN do pokoju.',
        } satisfies NetworkMessage);
        return;
      }

      const nickCheck = validateCleanText(msg.name || '', { minLen: 2, maxLen: 24 });
      const compCheck = validateCleanText(msg.companyName || '', { minLen: 2, maxLen: 36 });
      if (!nickCheck.ok || !compCheck.ok) {
        conn.send({
          kind: 'join_rejected',
          reason: !nickCheck.ok
            ? getProfanityErrorMessage(nickCheck, lang, en ? 'Nickname' : 'Nick')
            : getProfanityErrorMessage(compCheck, lang, en ? 'Company name' : 'Nazwa firmy'),
        } satisfies NetworkMessage);
        return;
      }

      if (this.lobby.gameStarted) {
        // Bezpieczny reconnect po zerwaniu łącza — WYMAGA dopasowanego tajnego sessionToken (blokuje przejęcie slotu po samym nicku!)
        const providedToken = (msg.sessionToken ?? '').trim();
        const reconnecting = providedToken
          ? this.lobby.players.find(
              (p) =>
                !p.isAI &&
                !p.isHost &&
                this.playerSessionTokens.get(p.id) === providedToken
            )
          : undefined;
        if (reconnecting) {
          reconnecting.peerId = conn.peer;
          reconnecting.connected = true;
          this.peerToPlayerId.set(conn.peer, reconnecting.id);
          this.ackedPlayerIds.delete(reconnecting.id);
          conn.send({
            kind: 'join_accepted',
            assignedPlayerId: reconnecting.id,
            sessionToken: providedToken,
            lobby: this.lobby,
          } satisfies NetworkMessage);
          this.callbacks.onClientReconnected?.(reconnecting.id);
          const currentState = this.callbacks.onRequestFullSync?.() ?? this.lastBroadcastedState;
          if (currentState) {
            this.sendStartAndSyncToConn(conn, reconnecting.id, currentState);
          }
          return;
        }
        conn.send({
          kind: 'join_rejected',
          reason: en
            ? 'This match has already started (valid session token required to reconnect).'
            : 'Rozgrywka w tym pokoju już się rozpoczęła (powrót wymaga ważnego tokenu sesji).',
        } satisfies NetworkMessage);
        return;
      }

      const existingPeerPid = this.peerToPlayerId.get(conn.peer);
      const existingPlayer = existingPeerPid
        ? this.lobby.players.find((p) => p.id === existingPeerPid)
        : undefined;
      if (existingPlayer) {
        existingPlayer.connected = true;
        conn.send({
          kind: 'join_accepted',
          assignedPlayerId: existingPlayer.id,
          sessionToken: this.playerSessionTokens.get(existingPlayer.id),
          lobby: this.lobby,
        } satisfies NetworkMessage);
        return;
      }

      const humanCount = this.lobby.players.filter((p) => !p.isAI).length;
      if (humanCount >= this.lobby.maxPlayers) {
        conn.send({
          kind: 'join_rejected',
          reason:
            getCurrentLanguage() === 'en'
              ? `Room is already full (max ${this.lobby.maxPlayers} players).`
              : `Pokój jest już pełny (maks. ${this.lobby.maxPlayers} graczy).`,
        } satisfies NetworkMessage);
        return;
      }

      if (this.lobby.players.length >= this.lobby.maxPlayers) {
        const botIdx = this.lobby.players.findIndex((p) => p.isAI);
        if (botIdx !== -1) this.lobby.players.splice(botIdx, 1);
      }

      const nextIdx = this.lobby.players.length + 1;
      const newPlayerId = `player_${Date.now().toString(36).slice(-4)}_${nextIdx}`;
      const sessionToken = generateSessionToken();
      this.playerSessionTokens.set(newPlayerId, sessionToken);
      const usedColors = new Set(this.lobby.players.map((p) => p.color));
      const pickedColor =
        !usedColors.has(msg.color) && msg.color
          ? msg.color
          : PLAYER_COLORS.find((c) => !usedColors.has(c)) ??
            PLAYER_COLORS[nextIdx % PLAYER_COLORS.length];

      const lp: LobbyPlayer = {
        id: newPlayerId,
        peerId: conn.peer,
        name: nickCheck.sanitized || `Gracz ${nextIdx}`,
        companyName: compCheck.sanitized || `Korporacja ${nextIdx}`,
        color: pickedColor,
        isHost: false,
        isAI: false,
        ready: false,
        connected: true,
        archetype: msg.archetype ?? 'standard',
        playerCard: msg.playerCard,
      };

      this.lobby.players.push(lp);
      this.peerToPlayerId.set(conn.peer, newPlayerId);
      this.clientConns.set(conn.peer, conn);

      conn.send({
        kind: 'join_accepted',
        assignedPlayerId: newPlayerId,
        sessionToken,
        lobby: this.lobby,
      } satisfies NetworkMessage);

      this.broadcastLobby();
    } else if (msg.kind === 'player_ready') {
      // Bezwzględna weryfikacja nadawcy: klient może zmieniać gotowość wyłącznie dla własnego ID!
      const boundPid = this.peerToPlayerId.get(conn.peer);
      if (!boundPid || boundPid !== msg.playerId) {
        return;
      }
      const lp = this.lobby.players.find((p) => p.id === boundPid);
      if (lp) {
        lp.ready = Boolean(msg.ready);
        if (msg.name) {
          const nc = validateCleanText(msg.name, { minLen: 2, maxLen: 24 });
          if (nc.ok) lp.name = nc.sanitized;
        }
        if (msg.companyName) {
          const cc = validateCleanText(msg.companyName, { minLen: 2, maxLen: 36 });
          if (cc.ok) lp.companyName = cc.sanitized;
        }
        if (msg.color) lp.color = msg.color;
        if (msg.archetype) lp.archetype = msg.archetype;
        if (msg.playerCard) lp.playerCard = msg.playerCard;
        this.broadcastLobby();
      }
    } else if (msg.kind === 'player_action') {
      const boundPid = this.peerToPlayerId.get(conn.peer);
      const act = msg.action;
      // P0-SEC-01: Bezwzględna autoryzacja nadawcy — odrzuć każdą próbę podszycia się pod Hosta lub innego gracza!
      if (!boundPid || !act || act.playerId !== boundPid) {
        console.warn('[MP Security] Rejected spoofed player_action from peer', conn.peer, {
          boundPid,
          claimedPlayerId: act?.playerId,
          type: act?.type,
        });
        return;
      }
      // Walidacja wszystkich parametrów liczbowych (blokuje NaN / Infinity / ujemne kwoty)
      if (!validateIncomingPlayerActionNumbers(act)) {
        console.warn('[MP Security] Rejected invalid numeric player_action from', boundPid, act.type);
        return;
      }
      // Zablokuj bezpośrednią zmianę prędkości przez klienta (klient wysyła requestSpeedChange / startSpeedVote)
      if (act.type === 'setSpeed') {
        const en = getCurrentLanguage() === 'en';
        this.sendActionFeedbackToClient(
          boundPid,
          false,
          en
            ? 'Only the Host can change game speed directly.'
            : 'Tylko Host może bezpośrednio zmieniać prędkość gry.'
        );
        return;
      }

      const scenarioId = this.lastBroadcastedState?.settings?.scenarioId ?? this.lobby?.scenarioId;
      const isMissileOnlyAction =
        act.type === 'launchSiloMissile' ||
        (act.type === 'buildOnPlot' &&
          (act.buildingType === 'missileSilo' || act.buildingType === 'antiMissileShield'));
      if (isMissileOnlyAction && scenarioId !== 'missile_warfare') {
        const en = getCurrentLanguage() === 'en';
        this.sendActionFeedbackToClient(
          boundPid,
          false,
          en
            ? 'Missile Silos and Anti-Missile Shields are restricted to Missile Warfare.'
            : 'Silosy Rakietowe i Tarcze Antyrakietowe są dostępne wyłącznie w Wojnie Rakietowej.'
        );
        return;
      }
      this.callbacks.onClientAction?.({ ...act, playerId: boundPid });
    } else if (msg.kind === 'GAME_STARTED_ACK') {
      const boundPid = this.peerToPlayerId.get(conn.peer);
      if (boundPid) {
        this.ackedPlayerIds.add(boundPid);
        if (this.areAllClientsAcked()) {
          this.stopStartRetry();
        }
      }
    } else if (msg.kind === 'REQUEST_FULL_SYNC') {
      let authorizedPid = this.peerToPlayerId.get(conn.peer);
      if (!authorizedPid && msg.playerId && msg.sessionToken) {
        if (this.playerSessionTokens.get(msg.playerId) === msg.sessionToken) {
          authorizedPid = msg.playerId;
          this.peerToPlayerId.set(conn.peer, authorizedPid);
        }
      }
      if (!authorizedPid) {
        return;
      }
      const currentState = this.callbacks.onRequestFullSync?.() ?? this.lastBroadcastedState;
      if (currentState) {
        this.sendStartAndSyncToConn(conn, authorizedPid, currentState);
      }
    }
  }

  private cleanupPendingJoinConnections(): void {
    const conn = this.hostConn;
    this.hostConn = null;
    try {
      conn?.close();
    } catch {
      // Ignoruj błąd zamykania niedokończonego kanału
    }
    const sbRoom = this.supabaseRoom;
    this.supabaseRoom = null;
    if (sbRoom) {
      void sbRoom.close();
    }
    const peer = this.peer;
    this.peer = null;
    try {
      peer?.destroy();
    } catch {
      // Ignoruj błąd niszczenia tymczasowego peera
    }
  }

  private bindClientJoinHandshakeHandlers(params: {
    conn: DataConnection | SupabasePeerConnection;
    normalizedCode: string;
    attemptToken: number;
    isSettled: () => boolean;
    onAccepted: (lobby: LobbyState, assignedPlayerId: string) => void;
    onRejected: (reason: string) => void;
    onClosedEarly: () => void;
  }): void {
    const {
      conn,
      normalizedCode,
      attemptToken,
      isSettled,
      onAccepted,
      onRejected,
      onClosedEarly,
    } = params;
    let accepted = false;

    conn.on('data', (raw: unknown) => {
      if (this.hostConn !== (conn as unknown as DataConnection)) return;
      const msg = parseIncomingNetworkMessage(raw);
      if (!msg) return;

      if (msg.kind === 'join_accepted') {
        if (this.joinAttemptSeq !== attemptToken) return;
        accepted = true;
        this.localPlayerId = msg.assignedPlayerId;
        if (msg.sessionToken) {
          this.localSessionToken = msg.sessionToken;
          saveRoomSessionToken(normalizedCode, msg.sessionToken);
        }
        const normalizedLobby: LobbyState = {
          ...msg.lobby,
          disastersEnabled: msg.lobby.disastersEnabled ?? false,
          dominationThreshold: msg.lobby.dominationThreshold ?? 75,
          netWorthTarget: msg.lobby.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET,
        };
        this.lobby = normalizedLobby;
        this.startHeartbeat();
        this.setStage(
          'connected',
          getCurrentLanguage() === 'en'
            ? `Connected to room ${normalizedCode}.`
            : `Połączono z pokojem ${normalizedCode}.`
        );
        this.callbacks.onLobbyChange?.(normalizedLobby);
        onAccepted(normalizedLobby, msg.assignedPlayerId);
        if (normalizedLobby.gameStarted) {
          this.callbacks.onGameStartSignal?.(normalizedLobby, this.localPlayerId);
          this.requestFullSync();
        }
      } else if (msg.kind === 'join_rejected') {
        onRejected(msg.reason);
      } else {
        this.cancelGraceTimer('host');
        this.handleClientIncoming(msg);
      }
    });

    conn.on('close', () => {
      if (!accepted) {
        if (!isSettled() && this.joinAttemptSeq === attemptToken) {
          onClosedEarly();
        }
        return;
      }
      if (this.hostConn !== (conn as unknown as DataConnection)) return;
      if (this.disconnectGraceTimers.has('host')) return;
      const timerId = globalThis.setTimeout(() => {
        this.disconnectGraceTimers.delete('host');
        if (this.hostConn?.open) return;
        this.callbacks.onHostDisconnected?.();
      }, DISCONNECT_GRACE_MS) as unknown as number;
      this.disconnectGraceTimers.set('host', timerId);
    });
  }

  private async runSupabaseJoinAttempt(params: {
    normalizedCode: string;
    hostPeerId: string;
    playerName: string;
    companyName: string;
    color: string;
    archetype: ArchetypeId;
    playerCard?: PlayerCardProfile;
    timeoutMs: number;
    probeTimeoutMs: number;
    attemptToken: number;
    password?: string;
    isFallbackFromP2P?: boolean;
  }): Promise<
    | { ok: true; lobby: LobbyState; playerId: string }
    | { ok: false; outcome: 'no_host' | 'retryable' | 'fatal' | 'aborted'; errorMsg: string }
  > {
    const {
      normalizedCode,
      hostPeerId,
      playerName,
      companyName,
      color,
      archetype,
      playerCard,
      timeoutMs,
      probeTimeoutMs,
      attemptToken,
      password,
      isFallbackFromP2P,
    } = params;
    const en = getCurrentLanguage() === 'en';
    this.activeTransport = 'supabase';
    this.setStage(
      'signaling',
      isFallbackFromP2P
        ? en
          ? 'Checking room on Supabase Cloud WebSocket...'
          : 'Łączenie przez serwer chmurowy Supabase (WebSocket)...'
        : en
          ? 'Connecting to room via Supabase WebSocket...'
          : `Łączenie z pokojem ${normalizedCode} przez Supabase WebSocket...`
    );

    const clientPeerId = `ws_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36).slice(-4)}`;
    let sbRoom: SupabaseRealtimeRoom;
    try {
      sbRoom = new SupabaseRealtimeRoom({
        roomCode: normalizedCode,
        localPeerId: clientPeerId,
        hostPeerId,
        role: 'client',
      });
    } catch (err) {
      return {
        ok: false,
        outcome: 'retryable',
        errorMsg: err instanceof Error ? err.message : String(err),
      };
    }

    this.supabaseRoom = sbRoom;
    let link: SupabasePeerConnection | null = null;
    try {
      link = await sbRoom.connect(Math.min(6_000, timeoutMs));
    } catch (err) {
      this.cleanupPendingJoinConnections();
      return {
        ok: false,
        outcome: 'retryable',
        errorMsg:
          err instanceof Error
            ? err.message
            : en
              ? 'Failed to connect to Supabase Realtime WebSocket.'
              : 'Nie udało się połączyć z serwerem Supabase WebSocket.',
      };
    }

    if (this.joinAttemptSeq !== attemptToken || !link) {
      this.cleanupPendingJoinConnections();
      return { ok: false, outcome: 'aborted', errorMsg: 'Connection attempt cancelled.' };
    }

    this.hostConn = link as unknown as DataConnection;
    const passwordHash = password ? await hashRoomPasswordSha256(normalizedCode, password) : undefined;
    const existingToken = loadRoomSessionToken(normalizedCode);
    const joinPayload: NetworkMessage = {
      kind: 'join_request',
      name: playerName,
      companyName,
      color,
      archetype,
      playerCard,
      passwordHash,
      sessionToken: existingToken,
    };

    return new Promise((resolve) => {
      let settled = false;
      let retryReqTimer: number | null = null;
      let probeTimer: number | null = null;

      const clearTimers = () => {
        clearTimeout(hardTimer);
        if (retryReqTimer !== null) {
          clearTimeout(retryReqTimer);
          retryReqTimer = null;
        }
        if (probeTimer !== null) {
          clearTimeout(probeTimer);
          probeTimer = null;
        }
      };

      const finishFail = (
        outcome: 'no_host' | 'retryable' | 'fatal' | 'aborted',
        errorMsg: string
      ) => {
        if (settled) return;
        settled = true;
        clearTimers();
        if (outcome !== 'aborted') {
          this.cleanupPendingJoinConnections();
        }
        resolve({ ok: false, outcome, errorMsg });
      };

      const hardTimer = window.setTimeout(() => {
        if (this.joinAttemptSeq !== attemptToken) {
          finishFail('aborted', 'Connection attempt cancelled.');
          return;
        }
        const hostOnline = sbRoom.hasActiveHostPresence();
        finishFail(
          hostOnline ? 'retryable' : 'no_host',
          getCurrentLanguage() === 'en'
            ? hostOnline
              ? `Host did not confirm join request for room ${normalizedCode} in time.`
              : `No room found with code ${normalizedCode}. Check the code or confirm the Host is online.`
            : hostOnline
              ? `Host pokoju ${normalizedCode} nie odpowiedział w wymaganym czasie.`
              : `Nie znaleziono aktywnego pokoju ${normalizedCode}. Sprawdź kod lub upewnij się, że Host ma otwarte lobby.`
        );
      }, timeoutMs);

      probeTimer = window.setTimeout(() => {
        if (settled || this.joinAttemptSeq !== attemptToken) return;
        if (!sbRoom.hasActiveHostPresence()) {
          finishFail(
            'no_host',
            getCurrentLanguage() === 'en'
              ? `Room ${normalizedCode} was not found on Supabase Cloud WebSocket.`
              : `Nie wykryto Hosta pokoju ${normalizedCode} na kanale Supabase WS.`
          );
        }
      }, probeTimeoutMs);

      this.bindClientJoinHandshakeHandlers({
        conn: link,
        normalizedCode,
        attemptToken,
        isSettled: () => settled,
        onAccepted: (lobby, assignedPlayerId) => {
          if (!settled) {
            settled = true;
            clearTimers();
          }
          resolve({ ok: true, lobby, playerId: assignedPlayerId });
        },
        onRejected: (reason) => finishFail('fatal', reason),
        onClosedEarly: () =>
          finishFail(
            'retryable',
            getCurrentLanguage() === 'en'
              ? 'Supabase WebSocket channel closed before joining completed.'
              : 'Kanał Supabase WebSocket został zamknięty przed dołączeniem do pokoju.'
          ),
      });

      this.setStage(
        'waiting_host',
        getCurrentLanguage() === 'en'
          ? `Connected to Supabase WS (${normalizedCode}) — waiting for Host...`
          : `Połączono z kanałem Supabase WS (${normalizedCode}) — oczekiwanie na Hosta...`
      );
      link.send(joinPayload);

      retryReqTimer = window.setTimeout(() => {
        if (!settled && this.joinAttemptSeq === attemptToken && link?.open) {
          link.send(joinPayload);
        }
      }, 900);
    });
  }

  private runJoinAttempt(params: {
    normalizedCode: string;
    hostPeerId: string;
    playerName: string;
    companyName: string;
    color: string;
    archetype: ArchetypeId;
    playerCard?: PlayerCardProfile;
    forceRelay: boolean;
    isFallbackRetry: boolean;
    timeoutMs: number;
    attemptToken: number;
    password?: string;
  }): Promise<
    | { ok: true; lobby: LobbyState; playerId: string }
    | { ok: false; outcome: 'no_host' | 'retryable' | 'fatal' | 'aborted'; errorMsg: string }
  > {
    const {
      normalizedCode,
      hostPeerId,
      playerName,
      companyName,
      color,
      archetype,
      playerCard,
      forceRelay,
      isFallbackRetry,
      timeoutMs,
      attemptToken,
      password,
    } = params;
    this.activeTransport = 'peerjs';
    const en = getCurrentLanguage() === 'en';
    const fallbackLabel = en
      ? 'Switching to Hotspot mode (TURN Relay)...'
      : 'Przełączanie na tryb Hotspot (TURN Relay)...';

    if (isFallbackRetry) {
      this.setStage('connecting_peer', fallbackLabel);
    } else if (forceRelay) {
      this.setStage(
        'signaling',
        en
          ? 'Connecting via TURN Relay (Hotspot Mode)...'
          : 'Łączenie przez serwer TURN Relay (Tryb Hotspot)...'
      );
    } else {
      this.setStage(
        'signaling',
        en ? 'Connecting to WebRTC signaling server...' : 'Łączenie z serwerem sygnalizacyjnym WebRTC...'
      );
    }

    return new Promise((resolve) => {
      const peer = new Peer(getPeerOptions({ forceRelay }));
      this.peer = peer;
      let settled = false;

      const finishFailure = (
        outcome: 'no_host' | 'retryable' | 'fatal' | 'aborted',
        errorMsg: string
      ) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (outcome !== 'aborted') {
          this.cleanupPendingJoinConnections();
        }
        resolve({ ok: false, outcome, errorMsg });
      };

      const timeout = window.setTimeout(() => {
        if (settled) return;
        if (this.joinAttemptSeq !== attemptToken) {
          finishFailure('aborted', 'Connection attempt cancelled.');
          return;
        }
        const secs = Math.round(timeoutMs / 1000);
        const msg =
          getCurrentLanguage() === 'en'
            ? `Failed to connect to room within ${secs}s. Verify the code, ensure the Host keeps their tab active, and retry.`
            : `Nie udało się połączyć z pokojem w ciągu ${secs} s. Sprawdź kod, czy Host ma aktywną kartę i ponów próbę.`;
        finishFailure('retryable', msg);
      }, timeoutMs);

      peer.on('open', () => {
        if (settled || this.joinAttemptSeq !== attemptToken) {
          if (!settled) finishFailure('aborted', 'Connection attempt cancelled.');
          return;
        }
        const curEn = getCurrentLanguage() === 'en';
        this.setStage(
          'connecting_peer',
          isFallbackRetry
            ? curEn
              ? 'Switching to Hotspot mode (TURN Relay)...'
              : 'Przełączanie na tryb Hotspot (TURN Relay)...'
            : forceRelay
              ? curEn
                ? `Establishing TURN Relay channel with room ${normalizedCode}...`
                : `Nawiązywanie kanału TURN Relay z pokojem ${normalizedCode}...`
              : curEn
                ? `Establishing direct P2P channel with room ${normalizedCode}...`
                : `Nawiązywanie bezpośredniego kanału P2P z pokojem ${normalizedCode}...`
        );
        const conn = peer.connect(hostPeerId, {
          reliable: true,
          serialization: 'json',
        });
        this.hostConn = conn;

        conn.on('open', () => {
          if (settled || this.joinAttemptSeq !== attemptToken || this.hostConn !== conn) return;
          this.setStage(
            'waiting_host',
            getCurrentLanguage() === 'en'
              ? 'Connected to Host — awaiting approval...'
              : 'Połączono z Hostem — oczekiwanie na dołączenie...'
          );
          void (async () => {
            const passwordHash = password
              ? await hashRoomPasswordSha256(normalizedCode, password)
              : undefined;
            const existingToken = loadRoomSessionToken(normalizedCode);
            if (settled || this.joinAttemptSeq !== attemptToken || this.hostConn !== conn) return;
            conn.send({
              kind: 'join_request',
              name: playerName,
              companyName,
              color,
              archetype,
              playerCard,
              passwordHash,
              sessionToken: existingToken,
            } satisfies NetworkMessage);
          })();
        });

        this.bindClientJoinHandshakeHandlers({
          conn,
          normalizedCode,
          attemptToken,
          isSettled: () => settled,
          onAccepted: (lobby, assignedPlayerId) => {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
            }
            resolve({ ok: true, lobby, playerId: assignedPlayerId });
          },
          onRejected: (reason) => finishFailure('fatal', reason),
          onClosedEarly: () =>
            finishFailure(
              'retryable',
              getCurrentLanguage() === 'en'
                ? 'Direct P2P connection closed before handshake completed.'
                : 'Bezpośrednie połączenie P2P zostało zamknięte przed zakończeniem nawiązywania sesji.'
            ),
        });

        conn.on('error', (err) => {
          if (!settled) {
            const rawType =
              typeof err === 'object' && err !== null && 'type' in err
                ? String((err as { type?: unknown }).type)
                : '';
            const outcome = rawType === 'peer-unavailable' ? 'no_host' : 'retryable';
            finishFailure(outcome, translatePeerError(err));
          }
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          const rawType =
            typeof err === 'object' && err !== null && 'type' in err
              ? String((err as { type?: unknown }).type)
              : '';
          if (rawType === 'peer-unavailable') {
            finishFailure('no_host', translatePeerError(err));
            return;
          }
          const fatalTypes = new Set([
            'browser-incompatible',
            'ssl-unavailable',
            'unavailable-id',
          ]);
          finishFailure(
            fatalTypes.has(rawType) ? 'fatal' : 'retryable',
            translatePeerError(err)
          );
        }
      });
    });
  }

  private async runPeerJsJoinWithRelayFallback(params: {
    normalizedCode: string;
    hostPeerId: string;
    playerName: string;
    companyName: string;
    color: string;
    archetype: ArchetypeId;
    playerCard?: PlayerCardProfile;
    manualForceRelay: boolean;
    attemptToken: number;
    password?: string;
  }): Promise<
    | { ok: true; lobby: LobbyState; playerId: string }
    | { ok: false; outcome: 'no_host' | 'retryable' | 'fatal' | 'aborted'; errorMsg: string }
  > {
    const {
      normalizedCode,
      hostPeerId,
      playerName,
      companyName,
      color,
      archetype,
      playerCard,
      manualForceRelay,
      attemptToken,
      password,
    } = params;
    const turnAvailable = getTurnDiagnostics().configured;
    const firstTimeoutMs =
      !manualForceRelay && turnAvailable ? AUTO_RELAY_FALLBACK_MS : CONNECTION_TIMEOUT_MS;

    const firstAttempt = await this.runJoinAttempt({
      normalizedCode,
      hostPeerId,
      playerName,
      companyName,
      color,
      archetype,
      playerCard,
      forceRelay: manualForceRelay,
      isFallbackRetry: false,
      timeoutMs: firstTimeoutMs,
      attemptToken,
      password,
    });

    if (
      firstAttempt.ok ||
      firstAttempt.outcome === 'aborted' ||
      firstAttempt.outcome === 'fatal' ||
      firstAttempt.outcome === 'no_host' ||
      this.joinAttemptSeq !== attemptToken
    ) {
      return firstAttempt;
    }

    if (firstAttempt.outcome === 'retryable' && !manualForceRelay && turnAvailable) {
      this.setStage(
        'connecting_peer',
        getCurrentLanguage() === 'en'
          ? 'Switching to Hotspot mode (TURN Relay)...'
          : 'Przełączanie na tryb Hotspot (TURN Relay)...'
      );
      await new Promise((res) => window.setTimeout(res, 120));
      if (this.joinAttemptSeq !== attemptToken) {
        return { ok: false, outcome: 'aborted', errorMsg: firstAttempt.errorMsg };
      }

      return this.runJoinAttempt({
        normalizedCode,
        hostPeerId,
        playerName,
        companyName,
        color,
        archetype,
        playerCard,
        forceRelay: true,
        isFallbackRetry: true,
        timeoutMs: RELAY_CONNECTION_TIMEOUT_MS,
        attemptToken,
        password,
      });
    }

    return firstAttempt;
  }

  async joinRoom(
    roomCode: string,
    playerName: string,
    companyName: string,
    color: string,
    opts?: {
      archetype?: ArchetypeId;
      playerCard?: PlayerCardProfile;
      forceRelay?: boolean;
      transport?: NetworkTransportMode;
      password?: string;
    }
  ): Promise<{ lobby: LobbyState; playerId: string }> {
    const lang = getCurrentLanguage();
    const en = lang === 'en';
    const normalizedCode = normalizeRoomCode(roomCode);
    if (!normalizedCode || normalizedCode.length < 5) {
      const msg = en
        ? 'Enter a valid room code (e.g. MD-4821).'
        : 'Podaj poprawny kod pokoju (np. MD-4821).';
      this.setStage('error', msg);
      throw new Error(msg);
    }

    const nickCheck = validateCleanText(playerName || '', { minLen: 2, maxLen: 24 });
    if (!nickCheck.ok) {
      const msg = getProfanityErrorMessage(nickCheck, lang, en ? 'Nickname' : 'Nick');
      this.setStage('error', msg);
      throw new Error(msg);
    }
    const compCheck = validateCleanText(companyName || '', { minLen: 2, maxLen: 36 });
    if (!compCheck.ok) {
      const msg = getProfanityErrorMessage(compCheck, lang, en ? 'Company name' : 'Nazwa firmy');
      this.setStage('error', msg);
      throw new Error(msg);
    }

    const cleanName = nickCheck.sanitized;
    const cleanCompany = compCheck.sanitized;
    const roomPass = opts?.password?.trim();

    this.disconnect();
    this.isHostFlag = false;
    const attemptToken = ++this.joinAttemptSeq;
    const hostPeerId = roomCodeToPeerId(normalizedCode);
    const manualForceRelay = opts?.forceRelay ?? getForceTurnRelay();
    const archetype = opts?.archetype ?? 'standard';
    const supabaseReady = isSupabaseRealtimeConfigured();

    const urlHint = getRoomTransportFromUrl();
    const dirHint = getKnownLobbyTransport(normalizedCode);
    const preferred =
      opts?.transport ?? urlHint ?? dirHint ?? getPreferredTransportMode();
    const primaryTransport: NetworkTransportMode =
      preferred === 'supabase' && supabaseReady ? 'supabase' : 'peerjs';

    if (primaryTransport === 'supabase') {
      const wsRes = await this.runSupabaseJoinAttempt({
        normalizedCode,
        hostPeerId,
        playerName: cleanName,
        companyName: cleanCompany,
        color,
        archetype,
        playerCard: opts?.playerCard,
        timeoutMs: SUPABASE_JOIN_TIMEOUT_MS,
        probeTimeoutMs: SUPABASE_HOST_PROBE_MS,
        attemptToken,
        password: roomPass,
      });

      if (wsRes.ok) {
        return { lobby: wsRes.lobby, playerId: wsRes.playerId };
      }
      if (wsRes.outcome === 'aborted' || this.joinAttemptSeq !== attemptToken) {
        throw new Error(wsRes.errorMsg);
      }
      if (wsRes.outcome === 'fatal') {
        this.setStage('error', wsRes.errorMsg);
        this.disconnect();
        throw new Error(wsRes.errorMsg);
      }

      if (wsRes.outcome === 'no_host' && urlHint !== 'supabase') {
        const peerFallback = await this.runPeerJsJoinWithRelayFallback({
          normalizedCode,
          hostPeerId,
          playerName: cleanName,
          companyName: cleanCompany,
          color,
          archetype,
          playerCard: opts?.playerCard,
          manualForceRelay,
          attemptToken,
          password: roomPass,
        });
        if (peerFallback.ok) {
          return { lobby: peerFallback.lobby, playerId: peerFallback.playerId };
        }
        if (peerFallback.outcome === 'aborted' || this.joinAttemptSeq !== attemptToken) {
          throw new Error(peerFallback.errorMsg);
        }
        this.setStage('error', peerFallback.errorMsg);
        this.disconnect();
        throw new Error(peerFallback.errorMsg);
      }

      this.setStage('error', wsRes.errorMsg);
      this.disconnect();
      throw new Error(wsRes.errorMsg);
    }

    const peerRes = await this.runPeerJsJoinWithRelayFallback({
      normalizedCode,
      hostPeerId,
      playerName: cleanName,
      companyName: cleanCompany,
      color,
      archetype,
      playerCard: opts?.playerCard,
      manualForceRelay,
      attemptToken,
      password: roomPass,
    });

    if (peerRes.ok) {
      return { lobby: peerRes.lobby, playerId: peerRes.playerId };
    }
    if (peerRes.outcome === 'aborted' || this.joinAttemptSeq !== attemptToken) {
      throw new Error(peerRes.errorMsg);
    }

    if (
      (peerRes.outcome === 'no_host' || peerRes.outcome === 'retryable') &&
      supabaseReady &&
      urlHint !== 'peerjs'
    ) {
      const wsFallback = await this.runSupabaseJoinAttempt({
        normalizedCode,
        hostPeerId,
        playerName: cleanName,
        companyName: cleanCompany,
        color,
        archetype,
        playerCard: opts?.playerCard,
        timeoutMs: 6_000,
        probeTimeoutMs: 2_500,
        attemptToken,
        password: roomPass,
        isFallbackFromP2P: true,
      });
      if (wsFallback.ok) {
        return { lobby: wsFallback.lobby, playerId: wsFallback.playerId };
      }
      if (wsFallback.outcome === 'aborted' || this.joinAttemptSeq !== attemptToken) {
        throw new Error(wsFallback.errorMsg);
      }
      const errToShow =
        wsFallback.outcome === 'fatal' ? wsFallback.errorMsg : peerRes.errorMsg;
      this.setStage('error', errToShow);
      this.disconnect();
      throw new Error(errToShow);
    }

    this.setStage('error', peerRes.errorMsg);
    this.disconnect();
    throw new Error(peerRes.errorMsg);
  }

  private handleClientIncoming(msg: NetworkMessage): void {
    if (msg.kind === 'lobby_update') {
      const normalizedLobby: LobbyState = {
        ...msg.lobby,
        disastersEnabled: msg.lobby.disastersEnabled ?? false,
        dominationThreshold: msg.lobby.dominationThreshold ?? 75,
        netWorthTarget: msg.lobby.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET,
      };
      this.lobby = normalizedLobby;
      this.callbacks.onLobbyChange?.(normalizedLobby);
      if (normalizedLobby.gameStarted && !this.hasReceivedInitialSync) {
        this.callbacks.onGameStartSignal?.(normalizedLobby, this.localPlayerId);
        this.requestFullSync();
      }
    } else if (msg.kind === 'GAME_START') {
      if (msg.assignedPlayerId) {
        this.localPlayerId = msg.assignedPlayerId;
      }
      this.lastStartTimestamp = msg.startedAt;
      this.lobby = {
        ...msg.lobby,
        disastersEnabled: msg.lobby.disastersEnabled ?? false,
        dominationThreshold: msg.lobby.dominationThreshold ?? 75,
        netWorthTarget: msg.lobby.netWorthTarget ?? DEFAULT_BILLIONAIRE_TARGET,
        gameStarted: true,
      };
      this.callbacks.onLobbyChange?.(this.lobby);
      this.callbacks.onGameStartSignal?.(this.lobby, this.localPlayerId);
      if (this.hasReceivedInitialSync && this.ackedStartTimestamp !== msg.startedAt) {
        this.sendGameStartedAck(msg.startedAt);
      }
    } else if (msg.kind === 'GAME_OVER') {
      const base = this.lastClientState;
      if (base) {
        const mergedVictoryState: GameState = {
          ...base,
          settings: {
            ...base.settings,
            victoryMode: msg.victoryState.victoryMode ?? base.settings.victoryMode,
            netWorthTarget: msg.victoryState.netWorthTarget ?? base.settings.netWorthTarget,
          },
          phase: msg.victoryState.phase,
          speed: 0,
          winnerId: msg.victoryState.winnerId,
          winningCoalitionId: msg.victoryState.winningCoalitionId,
          victoryReason: msg.victoryState.victoryReason,
          challengeCompleted: msg.victoryState.challengeCompleted,
          challengeTimeRemaining: msg.victoryState.challengeTimeRemaining,
          players: msg.victoryState.players,
          coalitions: msg.victoryState.coalitions,
          matchStatsHistory: msg.victoryState.matchStatsHistory,
          time: msg.victoryState.time,
        };
        this.lastClientState = mergedVictoryState;
        if (this.callbacks.onGameOver) {
          this.callbacks.onGameOver(mergedVictoryState, this.localPlayerId);
        } else {
          this.callbacks.onStateSync?.(mergedVictoryState, this.localPlayerId);
        }
      } else {
        this.requestFullSync();
      }
    } else if (msg.kind === 'MP_CONTINUE_GAME') {
      if (this.lastClientState) {
        this.lastClientState = {
          ...this.lastClientState,
          phase: 'Playing',
          speed: 1,
          settings: {
            ...this.lastClientState.settings,
            mode:
              this.lastClientState.settings.mode === 'mp_fast'
                ? 'mp_long'
                : this.lastClientState.settings.mode,
          },
          challengeCompleted: true,
          challengeTimeRemaining: 0,
          winnerId: null,
          winningCoalitionId: null,
          victoryReason: null,
        };
      }
      this.callbacks.onContinueGame?.();
    } else if (msg.kind === 'STATE_SYNC') {
      this.handleClientStateReceived(msg.state, true);
    } else if (msg.kind === 'STATE_DELTA') {
      this.handleClientDeltaReceived(msg.delta);
    } else if (msg.kind === 'STATE_SYNC_CHUNK') {
      const assembled = this.chunkAssembler.pushChunk(
        msg.transferId,
        msg.index,
        msg.total,
        msg.data
      );
      if (assembled.complete) {
        if (assembled.state) {
          if ('__delta' in assembled.state && assembled.state.__delta) {
            this.handleClientDeltaReceived(assembled.state as GameStateDelta);
          } else {
            this.handleClientStateReceived(assembled.state as GameState, true);
          }
        } else {
          this.requestFullSync();
        }
      }
    } else if (msg.kind === 'action_feedback') {
      if (msg.targetPlayerId === this.localPlayerId) {
        this.callbacks.onActionFeedback?.(msg.ok, msg.message);
      }
    } else if (msg.kind === 'kicked') {
      const reason = msg.reason;
      this.callbacks.onKicked?.(reason);
      this.disconnect();
    }
  }

  private handleClientDeltaReceived(delta: GameStateDelta): void {
    if (!this.lastClientState) {
      this.requestFullSync();
      return;
    }
    if (typeof delta.seq === 'number') {
      if (this.lastClientDeltaSeq > 0 && delta.seq > this.lastClientDeltaSeq + 1) {
        const now = Date.now();
        if (now - this.lastGapSyncRequestAt > 2_000) {
          this.lastGapSyncRequestAt = now;
          this.setSyncHealth('slow_host');
          this.requestFullSync();
        }
        return;
      }
      if (delta.seq <= this.lastClientDeltaSeq && this.lastClientDeltaSeq > 0) {
        return;
      }
      this.lastClientDeltaSeq = delta.seq;
    }
    if (delta.hostSyncHealth) {
      this.setSyncHealth(delta.hostSyncHealth);
    }
    const merged = applyStateDelta(this.lastClientState, delta);
    this.handleClientStateReceived(merged);
  }

  private handleClientStateReceived(state: GameState, isFullSnapshot = false): void {
    if (isFullSnapshot) {
      this.lastClientDeltaSeq = 0;
      this.setSyncHealth('stable');
    }
    this.lastClientState = state;
    this.hasReceivedInitialSync = true;
    this.callbacks.onStateSync?.(state, this.localPlayerId);
    const ackTargetTs = this.lastStartTimestamp || Date.now();
    if (this.ackedStartTimestamp !== ackTargetTs) {
      this.sendGameStartedAck(ackTargetTs);
    }
  }

  private sendGameStartedAck(startTimestamp: number): void {
    if (this.isHostFlag || !this.hostConn?.open) return;
    this.ackedStartTimestamp = startTimestamp;
    this.hostConn.send({
      kind: 'GAME_STARTED_ACK',
      playerId: this.localPlayerId,
    } satisfies NetworkMessage);
  }

  requestFullSync(): void {
    if (this.isHostFlag || !this.hostConn?.open) return;
    this.hostConn.send({
      kind: 'REQUEST_FULL_SYNC',
      playerId: this.localPlayerId,
      sessionToken: this.localSessionToken ?? undefined,
    } satisfies NetworkMessage);
  }

  updateLobbySettings(
    partial: Partial<
      Pick<
        LobbyState,
        | 'mode'
        | 'mapSize'
        | 'aiDifficulty'
        | 'disastersEnabled'
        | 'victoryMode'
        | 'dominationThreshold'
        | 'netWorthTarget'
        | 'difficultyPreset'
        | 'scenarioId'
        | 'mutators'
        | 'isPublic'
        | 'roomName'
      >
    >
  ): void {
    if (!this.isHostFlag || !this.lobby) return;
    if (partial.roomName !== undefined && partial.roomName.trim()) {
      const check = validateCleanText(partial.roomName, {
        minLen: 2,
        maxLen: 42,
        checkReserved: false,
      });
      if (!check.ok) {
        const lang = getCurrentLanguage();
        this.callbacks.onError?.(
          getProfanityErrorMessage(check, lang, lang === 'en' ? 'Room name' : 'Nazwa pokoju')
        );
        return;
      }
    }
    const nextLobby: LobbyState = { ...this.lobby, ...partial };
    // Scenariusz Wojna Rakietowa jest wyłącznie Online PvP — automatycznie usuń boty AI
    if (nextLobby.scenarioId === 'missile_warfare') {
      nextLobby.players = nextLobby.players.filter((p) => !p.isAI);
    }
    this.lobby = nextLobby;
    this.broadcastLobby();
  }

  kickPlayer(playerId: string): void {
    if (!this.isHostFlag || !this.lobby) return;
    const target = this.lobby.players.find((p) => p.id === playerId && !p.isHost);
    if (!target) return;

    if (target.isAI) {
      this.lobby.players = this.lobby.players.filter((p) => p.id !== playerId);
      this.broadcastLobby();
      return;
    }

    const lang = getCurrentLanguage();
    const reason =
      lang === 'en'
        ? 'You have been removed from the room by the Host.'
        : 'Zostałeś usunięty z pokoju przez Hosta.';

    if (target.peerId) {
      this.bannedPeerIds.add(target.peerId);
    }
    const idKey = `${target.name.trim().toLowerCase()}|${target.companyName.trim().toLowerCase()}`;
    this.bannedIdentityKeys.add(idKey);

    const conn = target.peerId ? this.clientConns.get(target.peerId) : undefined;
    if (conn) {
      try {
        if (conn.open) {
          conn.send({ kind: 'kicked', reason } satisfies NetworkMessage);
        }
        window.setTimeout(() => {
          try {
            conn.close();
          } catch {
            // ignore
          }
        }, 120);
      } catch {
        // ignore send errors
      }
      this.clientConns.delete(target.peerId);
      this.peerToPlayerId.delete(target.peerId);
    }

    this.lobby.players = this.lobby.players.filter((p) => p.id !== playerId);
    this.broadcastLobby();
  }

  updateLocalLobbyProfile(opts: { archetype?: ArchetypeId; playerCard?: PlayerCardProfile }): void {
    if (!this.lobby) return;
    if (this.isHostFlag) {
      const me = this.lobby.players.find((p) => p.id === this.localPlayerId);
      if (me) {
        if (opts.archetype) me.archetype = opts.archetype;
        if (opts.playerCard) me.playerCard = opts.playerCard;
        this.broadcastLobby();
      }
    } else if (this.hostConn?.open) {
      const me = this.lobby.players.find((p) => p.id === this.localPlayerId);
      if (me) {
        if (opts.archetype) me.archetype = opts.archetype;
        if (opts.playerCard) me.playerCard = opts.playerCard;
        this.callbacks.onLobbyChange?.({ ...this.lobby, players: [...this.lobby.players] });
      }
      this.hostConn.send({
        kind: 'player_ready',
        playerId: this.localPlayerId,
        ready: Boolean(me?.ready),
        archetype: opts.archetype,
        playerCard: opts.playerCard,
      } satisfies NetworkMessage);
    }
  }

  toggleAISlot(addBot: boolean): void {
    if (!this.isHostFlag || !this.lobby) return;
    if (addBot && this.lobby.scenarioId === 'missile_warfare') {
      return;
    }
    if (addBot) {
      if (this.lobby.players.length >= this.lobby.maxPlayers) return;
      const strategies: AIStrategy[] = [
        'industrialist',
        'energyMagnate',
        'realEstate',
        'shadowBroker',
        'military',
        'supplyChain',
      ];
      const usedColors = new Set(this.lobby.players.map((p) => p.color));
      const idx = this.lobby.players.length;
      const strat = strategies[idx % strategies.length];
      const aiArchs: ArchetypeId[] = ['industrialist' === strat ? 'industrial_giant' : strat === 'energyMagnate' ? 'tech_incubator' : strat === 'realEstate' ? 'investment_fund' : strat === 'supplyChain' ? 'logistics_cartel' : 'eco_innovator'];
      this.lobby.players.push({
        id: `ai_${Date.now().toString(36).slice(-4)}_${idx}`,
        peerId: '',
        name: `Bot AI (${AI_STRATEGY_LABELS[strat].split(' ')[0]})`,
        companyName: `AI ${AI_STRATEGY_LABELS[strat].split(' ')[0]} Corp`,
        color:
          PLAYER_COLORS.find((c) => !usedColors.has(c)) ??
          PLAYER_COLORS[idx % PLAYER_COLORS.length],
        isHost: false,
        isAI: true,
        aiStrategy: strat,
        archetype: aiArchs[0],
        ready: true,
        connected: true,
      });
    } else {
      const botIdx = this.lobby.players.map((p) => p.isAI).lastIndexOf(true);
      if (botIdx !== -1) this.lobby.players.splice(botIdx, 1);
    }
    this.broadcastLobby();
  }

  sendGuestReady(
    ready: boolean,
    name?: string,
    companyName?: string,
    color?: string,
    opts?: { archetype?: ArchetypeId; playerCard?: PlayerCardProfile }
  ): void {
    if (this.isHostFlag || !this.hostConn?.open) return;
    this.hostConn.send({
      kind: 'player_ready',
      playerId: this.localPlayerId,
      ready,
      name,
      companyName,
      color,
      archetype: opts?.archetype,
      playerCard: opts?.playerCard,
    } satisfies NetworkMessage);
  }

  broadcastLobby(): void {
    if (!this.lobby) return;
    this.callbacks.onLobbyChange?.({ ...this.lobby });
    if (this.isHostFlag) {
      this.syncPublicDirectoryNow();
    }
    const packet: NetworkMessage = {
      kind: 'lobby_update',
      lobby: this.lobby,
    };
    if (this.activeTransport === 'supabase' && this.supabaseRoom) {
      this.supabaseRoom.broadcastToAll(packet);
      return;
    }
    for (const conn of this.clientConns.values()) {
      if (conn.open) {
        conn.send(packet);
      }
    }
  }

  private getActiveChunkLimit(): number {
    return this.activeTransport === 'supabase'
      ? MAX_SUPABASE_CHUNK_BYTES
      : MAX_WEBRTC_CHUNK_BYTES;
  }

  private sendStartAndSyncToConn(
    conn: DataConnection,
    assignedPlayerId: string,
    state: GameState,
    precomputedMessages?: NetworkMessage[]
  ): void {
    if (!conn.open || !this.lobby) return;
    const startedAt = this.lastStartTimestamp || Date.now();
    conn.send({
      kind: 'GAME_START',
      lobby: this.lobby,
      mapSize: state.settings.mapSize,
      seedTick: state.time.tick,
      assignedPlayerId,
      startedAt,
    } satisfies NetworkMessage);

    const msgs =
      precomputedMessages ??
      buildStateSyncMessages(state, 'full', {
        maxChunkBytes: this.getActiveChunkLimit(),
        viewerPlayerId: assignedPlayerId || undefined,
      });
    this.sendMessagesToConn(conn, msgs);
  }

  private sendMessagesToConn(conn: DataConnection, messages: NetworkMessage[]): void {
    if (!conn.open || messages.length === 0) return;

    // Sprawdź bufor przed wysłaniem. Jeśli przepełniony, poczekaj async.
    const getBuffered = (): number =>
      (conn as unknown as { dataChannel?: { bufferedAmount?: number } }).dataChannel
        ?.bufferedAmount ?? 0;

    const sendNext = (idx: number): void => {
      if (idx >= messages.length || !conn.open) return;
      if (getBuffered() > MAX_BUFFERED_AMOUNT_BYTES) {
        // Bufor przeciążony – odczekaj 100 ms i spróbuj ponownie
        globalThis.setTimeout(() => sendNext(idx), 100);
        return;
      }
      conn.send(messages[idx]);
      // Drobna przerwa (4 ms) między kolejnymi chunkami żeby SCTP zdążył buforować
      globalThis.setTimeout(() => sendNext(idx + 1), 4);
    };

    sendNext(0);
  }

  private areAllClientsAcked(): boolean {
    for (const [peerId, conn] of this.clientConns.entries()) {
      if (!conn.open) continue;
      const pid = this.peerToPlayerId.get(peerId) ?? peerId;
      if (pid && !this.ackedPlayerIds.has(pid)) {
        return false;
      }
    }
    return true;
  }

  broadcastGameStart(state: GameState): void {
    if (!this.isHostFlag || !this.lobby) return;
    this.lobby.gameStarted = true;
    this.stopPublicDirectoryHeartbeat();
    this.lastBroadcastedState = state;
    this.lastDeltaBaseline = state;
    this.deltasSinceFull = 0;
    this.ackedPlayerIds.clear();
    this.startRetryAttempts = 0;
    this.lastStartTimestamp = Date.now();
    this.lastSyncSentAt = Date.now();

    const chunkLimit = this.getActiveChunkLimit();
    const startedAt = this.lastStartTimestamp;
    for (const [peerId, conn] of this.clientConns.entries()) {
      if (!conn.open) continue;
      const pid = this.peerToPlayerId.get(peerId) ?? '';
      const perClientMsgs = buildStateSyncMessages(state, 'start', {
        maxChunkBytes: chunkLimit,
        viewerPlayerId: pid || undefined,
      });
      this.sendStartAndSyncToConn(conn, pid, state, perClientMsgs);
    }

    this.stopStartRetry();
    if (this.clientConns.size > 0) {
      this.startRetryTimer = globalThis.setInterval(() => {
        this.startRetryAttempts += 1;
        if (this.startRetryAttempts > MAX_START_RETRIES || this.areAllClientsAcked()) {
          this.stopStartRetry();
          return;
        }
        const latestState = this.callbacks.onRequestFullSync?.() ?? this.lastBroadcastedState ?? state;
        const limit = this.getActiveChunkLimit();
        for (const [peerId, conn] of this.clientConns.entries()) {
          if (!conn.open) continue;
          const pid = this.peerToPlayerId.get(peerId) ?? '';
          if (pid && this.ackedPlayerIds.has(pid)) continue;
          const retryMsgs = buildStateSyncMessages(latestState, `retry${this.startRetryAttempts}`, {
            maxChunkBytes: limit,
            viewerPlayerId: pid || undefined,
          });
          this.sendStartAndSyncToConn(conn, pid, latestState, retryMsgs);
        }
      }, START_RETRY_INTERVAL_MS) as unknown as number;
    }
    void startedAt;
  }

  broadcastGameOver(state: GameState): void {
    if (!this.isHostFlag) return;
    const victoryState: GameOverVictoryPayload = toJsonSafe({
      phase: state.phase,
      speed: 0,
      winnerId: state.winnerId,
      winningCoalitionId: state.winningCoalitionId ?? null,
      victoryReason: state.victoryReason,
      victoryMode: state.settings.victoryMode,
      netWorthTarget: state.settings.netWorthTarget,
      challengeCompleted: state.challengeCompleted,
      challengeTimeRemaining: state.challengeTimeRemaining,
      players: state.players.map((pl) => ({
        ...pl,
        financialHistory: pl.financialHistory.slice(-24),
      })),
      coalitions: state.coalitions ?? [],
      matchStatsHistory: (state.matchStatsHistory ?? []).slice(-48),
      time: state.time,
    });
    const packet: NetworkMessage = { kind: 'GAME_OVER', victoryState };

    if (this.activeTransport === 'supabase' && this.supabaseRoom) {
      this.supabaseRoom.broadcastToAll(packet);
      return;
    }

    const packetBytes = getUtf8ByteLength(JSON.stringify(packet));

    if (packetBytes <= MAX_WEBRTC_CHUNK_BYTES) {
      for (const conn of this.clientConns.values()) {
        if (conn.open) {
          conn.send(packet);
        }
      }
    } else {
      const fullMessages = buildStateSyncMessages(state, 'gameover');
      for (const conn of this.clientConns.values()) {
        if (conn.open) {
          this.sendMessagesToConn(conn, fullMessages);
        }
      }
    }
  }

  broadcastContinueGame(): void {
    if (!this.isHostFlag) return;
    const packet: NetworkMessage = {
      kind: 'MP_CONTINUE_GAME',
      continuedAt: Date.now(),
    };
    if (this.activeTransport === 'supabase' && this.supabaseRoom) {
      this.supabaseRoom.broadcastToAll(packet);
      return;
    }
    for (const conn of this.clientConns.values()) {
      if (conn.open) {
        conn.send(packet);
      }
    }
  }

  private setSyncHealth(health: SyncHealthStatus): void {
    if (this.syncHealthState === health) return;
    this.syncHealthState = health;
    this.callbacks.onSyncHealthChange?.(health);
  }

  getSyncHealth(): SyncHealthStatus {
    return this.syncHealthState;
  }

  reportHostTickDuration(durationMs: number): void {
    this.lastTickDurationMs = durationMs;
    if (durationMs > 85) {
      this.adaptiveSyncIntervalMs = ADAPTIVE_CONGESTED_SYNC_INTERVAL_MS;
      this.setSyncHealth('slow_host');
    } else if (durationMs > 60) {
      this.adaptiveSyncIntervalMs = ADAPTIVE_SLOW_SYNC_INTERVAL_MS;
      this.setSyncHealth('slow_host');
    } else if (this.syncHealthState === 'slow_host' && durationMs < 38) {
      this.adaptiveSyncIntervalMs = MIN_SYNC_INTERVAL_MS;
      this.setSyncHealth('stable');
    } else if (this.syncHealthState === 'stable') {
      this.adaptiveSyncIntervalMs = MIN_SYNC_INTERVAL_MS;
    }
  }

  broadcastStateSync(state: GameState, force = false): void {
    if (!this.isHostFlag) return;
    this.lastBroadcastedState = state;
    const now = Date.now();

    if (this.activeTransport === 'supabase' && this.supabaseRoom) {
      if (!force && this.supabaseRoom.pendingOutboundCount > 12) {
        this.adaptiveSyncIntervalMs = ADAPTIVE_CONGESTED_SYNC_INTERVAL_MS;
        this.setSyncHealth('slow_host');
        return;
      }
    } else {
      let openCount = 0;
      let congestedCount = 0;
      for (const conn of this.clientConns.values()) {
        if (!conn.open) continue;
        openCount++;
        const buffered = (conn as unknown as { dataChannel?: { bufferedAmount?: number } }).dataChannel
          ?.bufferedAmount ?? 0;
        if (buffered > MAX_BUFFERED_AMOUNT_BYTES) {
          congestedCount++;
        }
      }
      if (!force && openCount > 0 && congestedCount === openCount) {
        this.adaptiveSyncIntervalMs = ADAPTIVE_CONGESTED_SYNC_INTERVAL_MS;
        this.setSyncHealth('slow_host');
        return;
      }
      if (congestedCount === 0 && this.lastTickDurationMs <= 55) {
        this.adaptiveSyncIntervalMs = MIN_SYNC_INTERVAL_MS;
        this.setSyncHealth('stable');
      }
    }

    if (!force && now - this.lastSyncSentAt < this.adaptiveSyncIntervalMs) {
      return;
    }
    this.lastSyncSentAt = now;

    const sendFull =
      !this.lastDeltaBaseline ||
      this.deltasSinceFull >= FULL_SYNC_EVERY_DELTAS ||
      now - this.lastFullSyncAt >= FULL_SYNC_MAX_AGE_MS;

    const nextSeq = sendFull ? this.outboundDeltaSeq : ++this.outboundDeltaSeq;
    const prevBaseline = this.lastDeltaBaseline;
    const chunkLimit = this.getActiveChunkLimit();

    this.lastDeltaBaseline = state;
    if (sendFull) {
      this.deltasSinceFull = 0;
      this.lastFullSyncAt = now;
    } else {
      this.deltasSinceFull += 1;
    }

    // Per-client redaction (anty-maphack: ukrywa niezeskanowane złoża i tajne cele rywali przed F12!)
    for (const [peerId, conn] of this.clientConns.entries()) {
      if (!conn.open) continue;
      if (this.activeTransport !== 'supabase') {
        const buffered = (conn as unknown as { dataChannel?: { bufferedAmount?: number } }).dataChannel
          ?.bufferedAmount ?? 0;
        if (!force && buffered > MAX_BUFFERED_AMOUNT_BYTES) {
          continue;
        }
      }
      const viewerId = this.peerToPlayerId.get(peerId) || undefined;
      const syncMessages = sendFull
        ? buildStateSyncMessages(state, 'tick', {
            maxChunkBytes: chunkLimit,
            viewerPlayerId: viewerId,
          })
        : buildStateDeltaMessages(prevBaseline!, state, 'delta', nextSeq, this.syncHealthState, {
            maxChunkBytes: chunkLimit,
            viewerPlayerId: viewerId,
          });
      this.sendMessagesToConn(conn, syncMessages);
    }
  }

  sendActionToHost(action: PlayerAction): void {
    if (this.hostConn?.open) {
      this.hostConn.send({ kind: 'player_action', action } satisfies NetworkMessage);
    }
  }

  sendActionFeedbackToClient(
    playerId: string,
    ok: boolean,
    message: string
  ): void {
    for (const [peerId, pid] of this.peerToPlayerId.entries()) {
      if (pid === playerId) {
        const conn = this.clientConns.get(peerId);
        if (conn?.open) {
          conn.send({
            kind: 'action_feedback',
            targetPlayerId: playerId,
            ok,
            message,
          } satisfies NetworkMessage);
        }
      }
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = globalThis.setInterval(() => {
      if (this.isHostFlag) {
        if (this.activeTransport === 'supabase' && this.supabaseRoom) {
          if (this.clientConns.size > 0) {
            this.supabaseRoom.broadcastToAll({ kind: 'ping', ts: Date.now() } satisfies NetworkMessage);
          }
          return;
        }
        for (const conn of this.clientConns.values()) {
          if (conn.open) {
            conn.send({ kind: 'ping', ts: Date.now() } satisfies NetworkMessage);
            // Każdy wysłany ping to dowód że połączenie żyje → anuluj grace timer
            this.cancelGraceTimer(conn.peer);
          }
        }
      } else if (this.hostConn?.open) {
        this.hostConn.send({ kind: 'ping', ts: Date.now() } satisfies NetworkMessage);
        // Ping wysłany pomyślnie → anuluj grace timer Hosta
        this.cancelGraceTimer('host');
      }
    }, 4000) as unknown as number;
  }

  private syncPublicDirectoryNow(): void {
    if (!this.isHostFlag || !this.lobby) return;
    if (!this.lobby.isPublic || this.lobby.gameStarted) {
      if (this.publishedRoomCode) {
        void removePublicLobby(this.publishedRoomCode);
        this.publishedRoomCode = null;
      }
      return;
    }
    const host = this.lobby.players.find((p) => p.isHost) ?? this.lobby.players[0];
    const mult = computeRewardMultiplier({
      difficultyPreset: this.lobby.difficultyPreset,
      aiDifficulty: this.lobby.aiDifficulty,
      aiCount: this.lobby.players.filter((p) => p.isAI).length,
      mutators: this.lobby.mutators,
      victoryMode: this.lobby.victoryMode,
      dominationThreshold: this.lobby.dominationThreshold,
      netWorthTarget: this.lobby.netWorthTarget,
    });
    this.publishedRoomCode = this.lobby.roomCode;
    void publishOrHeartbeatPublicLobby({
      roomCode: this.lobby.roomCode,
      roomName:
        this.lobby.roomName ||
        (getCurrentLanguage() === 'en'
          ? `Room ${this.lobby.roomCode}`
          : `Pokój ${this.lobby.roomCode}`),
      hostName: host?.name ?? 'Host',
      hostDivision: this.lobby.hostDivision ?? host?.playerCard?.pvpDivisionId ?? 'startup',
      hostPrestige: this.lobby.hostPrestige ?? host?.playerCard?.prestigeLevel ?? 0,
      scenarioId: this.lobby.scenarioId ?? 'sandbox',
      difficultyPreset: this.lobby.difficultyPreset ?? 'standard',
      mapSize: this.lobby.mapSize,
      playerCount: this.lobby.players.length,
      maxPlayers: this.lobby.maxPlayers,
      rewardMultiplier: mult.totalMultiplier,
      hasPassword: Boolean(this.hostRoomPassword),
      updatedAt: Date.now(),
      gameStarted: false,
      transport: this.activeTransport,
    });
  }

  private startPublicDirectoryHeartbeat(): void {
    this.stopPublicDirectoryHeartbeat(false);
    this.syncPublicDirectoryNow();
    this.publicLobbyTimer = globalThis.setInterval(() => {
      this.syncPublicDirectoryNow();
    }, PUBLIC_LOBBY_HEARTBEAT_MS) as unknown as number;
  }

  private stopPublicDirectoryHeartbeat(removeRemote = true): void {
    if (this.publicLobbyTimer !== null) {
      clearInterval(this.publicLobbyTimer);
      this.publicLobbyTimer = null;
    }
    if (removeRemote && this.publishedRoomCode) {
      const code = this.publishedRoomCode;
      this.publishedRoomCode = null;
      void removePublicLobby(code);
    }
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private stopStartRetry(): void {
    if (this.startRetryTimer !== null) {
      clearInterval(this.startRetryTimer);
      this.startRetryTimer = null;
    }
  }

  disconnect(): void {
    this.joinAttemptSeq++;
    this.stopHeartbeat();
    this.stopPublicDirectoryHeartbeat();
    this.stopStartRetry();
    this.clearAllGraceTimers();
    this.lastActivityAt.clear();
    this.hostConn?.close();
    this.hostConn = null;
    for (const c of this.clientConns.values()) c.close();
    this.clientConns.clear();
    this.peerToPlayerId.clear();
    this.ackedPlayerIds.clear();
    this.lastBroadcastedState = null;
    this.lastDeltaBaseline = null;
    this.deltasSinceFull = 0;
    this.lastFullSyncAt = 0;
    this.outboundDeltaSeq = 0;
    this.lastClientDeltaSeq = 0;
    this.lastGapSyncRequestAt = 0;
    this.lastTickDurationMs = 0;
    this.adaptiveSyncIntervalMs = MIN_SYNC_INTERVAL_MS;
    this.setSyncHealth('stable');
    this.lastClientState = null;
    this.lastStartTimestamp = 0;
    this.ackedStartTimestamp = 0;
    this.hasReceivedInitialSync = false;
    this.chunkAssembler.clear();
    const sbRoom = this.supabaseRoom;
    this.supabaseRoom = null;
    if (sbRoom) {
      void sbRoom.close();
    }
    this.peer?.destroy();
    this.peer = null;
    this.lobby = null;
    this.isHostFlag = false;
    this.hostRoomPassword = '';
    this.hostRoomPasswordHash = '';
    this.playerSessionTokens.clear();
    this.localSessionToken = null;
    this.bannedPeerIds.clear();
    this.bannedIdentityKeys.clear();
    this.setStage('idle', '');
  }
}

export const multiplayerManager = new MultiplayerManager();
