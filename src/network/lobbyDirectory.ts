import type { DifficultyPreset, PvPDivisionId, ScenarioId } from '../engine/types';
import { getCurrentLanguage } from '../i18n';
import { getSupabaseRealtimeClient } from './supabaseTransport';

export interface PublicLobbyListing {
  roomCode: string;
  roomName: string;
  hostName: string;
  hostDivision: PvPDivisionId;
  hostPrestige: number;
  scenarioId: ScenarioId;
  difficultyPreset: DifficultyPreset;
  mapSize: number;
  playerCount: number;
  maxPlayers: number;
  rewardMultiplier: number;
  updatedAt: number;
  hasPassword?: boolean;
  gameStarted?: boolean;
  transport?: 'supabase' | 'peerjs';
}

const LOCAL_LOBBIES_KEY = 'market_dominion_public_lobbies_v1';
const BROADCAST_CHANNEL_NAME = 'market-dominion-public-lobbies-v1';
// Automatic stale ghost-room expiration after 2 minutes (120,000 ms)
export const PUBLIC_LOBBY_EXPIRY_MS = 120_000;
export const PUBLIC_LOBBY_HEARTBEAT_MS = 20_000;
const MIN_PUBLISH_INTERVAL_MS = 3_500;
const MIN_BROWSE_INTERVAL_MS = 1_500;

let lastPublishAt = 0;
let lastBrowseAt = 0;
let lastBrowseCache: {
  lobbies: PublicLobbyListing[];
  source: 'supabase' | 'local';
  error: string | null;
} | null = null;
let lastDirectoryError: string | null = null;
const dirErrorListeners = new Set<(err: string | null) => void>();

function setDirectoryError(err: string | null): void {
  lastDirectoryError = err;
  for (const listener of dirErrorListeners) {
    listener(err);
  }
}

export function getLastSupabaseLobbyError(): string | null {
  return lastDirectoryError;
}

export function subscribeSupabaseDirectoryError(
  listener: (err: string | null) => void
): () => void {
  dirErrorListeners.add(listener);
  return () => {
    dirErrorListeners.delete(listener);
  };
}

function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const hasEnv = typeof import.meta !== 'undefined' && Boolean(import.meta.env);
  const url = (hasEnv ? import.meta.env.VITE_SUPABASE_URL : undefined) as string | undefined;
  const anonKey = (hasEnv ? import.meta.env.VITE_SUPABASE_ANON_KEY : undefined) as string | undefined;
  if (!url || !anonKey || !url.startsWith('http')) {
    return null;
  }
  return { url: url.trim().replace(/\/$/, ''), anonKey: anonKey.trim() };
}

export interface SupabasePublicLobbyRow {
  room_code: string;
  room_name: string;
  host_name: string;
  host_division: string;
  host_prestige: number;
  scenario_id: string;
  difficulty_preset: string;
  map_size: number;
  player_count: number;
  max_players: number;
  reward_multiplier: number;
  has_password: boolean;
  game_started: boolean;
  transport: 'supabase' | 'peerjs';
  updated_at: number;
}

const hostRoomSecrets = new Map<string, string>();

function getOrCreateHostSecretHash(roomCode: string): string {
  const key = roomCode.trim().toUpperCase();
  let existing = hostRoomSecrets.get(key);
  if (!existing) {
    const raw =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 16)}`;
    existing = `hs_${raw}`;
    hostRoomSecrets.set(key, existing);
  }
  return existing;
}

export function buildPublicLobbyUpsertPayload(
  listing: PublicLobbyListing
): SupabasePublicLobbyRow {
  return {
    room_code: String(listing.roomCode).trim(),
    room_name: String(listing.roomName || listing.roomCode).trim(),
    host_name: String(listing.hostName || 'Host').trim(),
    host_division: String(listing.hostDivision || 'startup'),
    host_prestige: Math.max(0, Math.round(Number(listing.hostPrestige ?? 0))),
    scenario_id: String(listing.scenarioId || 'sandbox'),
    difficulty_preset: String(listing.difficultyPreset || 'standard'),
    map_size: Math.max(12, Math.round(Number(listing.mapSize ?? 24))),
    player_count: Math.max(1, Math.round(Number(listing.playerCount ?? 1))),
    max_players: Math.max(2, Math.round(Number(listing.maxPlayers ?? 8))),
    reward_multiplier: Number(Number(listing.rewardMultiplier ?? 1).toFixed(2)),
    has_password: Boolean(listing.hasPassword),
    game_started: Boolean(listing.gameStarted),
    transport: listing.transport === 'supabase' ? 'supabase' : 'peerjs',
    updated_at: Math.trunc(Number(listing.updatedAt || Date.now())),
  };
}

export function getSupabaseRestHeaders(
  anonKey: string,
  prefer?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
  };
  if (prefer) {
    headers.Prefer = prefer;
  }
  return headers;
}

export function isSupabaseDirectoryConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

function getStorageSafe(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function loadLocalLobbiesRaw(): PublicLobbyListing[] {
  const storage = getStorageSafe();
  if (!storage) return [];
  try {
    const raw = storage.getItem(LOCAL_LOBBIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PublicLobbyListing[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (l) =>
        l &&
        typeof l.roomCode === 'string' &&
        !l.gameStarted &&
        now - (l.updatedAt ?? 0) <= PUBLIC_LOBBY_EXPIRY_MS
    );
  } catch {
    return [];
  }
}

function saveLocalLobbiesRaw(items: PublicLobbyListing[]): void {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    storage.setItem(LOCAL_LOBBIES_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

function broadcastLocalSignal(
  payload: { kind: 'upsert'; listing: PublicLobbyListing } | { kind: 'remove'; roomCode: string }
): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    bc.postMessage(payload);
    bc.close();
  } catch {
    // ignore if unsupported
  }
}

export function applyLocalDirectoryEvent(
  payload: { kind: 'upsert'; listing: PublicLobbyListing } | { kind: 'remove'; roomCode: string }
): void {
  const existing = loadLocalLobbiesRaw();
  if (payload.kind === 'remove') {
    saveLocalLobbiesRaw(existing.filter((x) => x.roomCode !== payload.roomCode));
  } else {
    const filtered = existing.filter((x) => x.roomCode !== payload.listing.roomCode);
    saveLocalLobbiesRaw([payload.listing, ...filtered].slice(0, 30));
  }
}

export async function publishOrHeartbeatPublicLobby(
  listing: PublicLobbyListing,
  opts?: { force?: boolean }
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const now = Date.now();
  const stamped: PublicLobbyListing = { ...listing, updatedAt: now };
  applyLocalDirectoryEvent({ kind: 'upsert', listing: stamped });
  broadcastLocalSignal({ kind: 'upsert', listing: stamped });

  if (!opts?.force && now - lastPublishAt < MIN_PUBLISH_INTERVAL_MS) {
    return { ok: true };
  }
  lastPublishAt = now;

  const sb = getSupabaseConfig();
  if (!sb) return { ok: true };

  try {
    const client = getSupabaseRealtimeClient();
    const payload = buildPublicLobbyUpsertPayload(stamped);
    const secretHash = getOrCreateHostSecretHash(payload.room_code);
    if (client) {
      const { error } = await client.rpc('upsert_public_lobby', {
        p_room_code: payload.room_code,
        p_host_secret_hash: secretHash,
        p_room_name: payload.room_name,
        p_host_name: payload.host_name,
        p_host_division: payload.host_division,
        p_host_prestige: payload.host_prestige,
        p_scenario_id: payload.scenario_id,
        p_difficulty_preset: payload.difficulty_preset,
        p_map_size: payload.map_size,
        p_player_count: payload.player_count,
        p_max_players: payload.max_players,
        p_reward_multiplier: payload.reward_multiplier,
        p_has_password: payload.has_password,
        p_game_started: payload.game_started,
        p_transport: payload.transport,
      });
      if (error) {
        const msg = `Supabase RPC upsert_public_lobby: ${error.message.slice(0, 140)}`;
        setDirectoryError(msg);
        return { ok: false, error: msg };
      }
      setDirectoryError(null);
      return { ok: true, status: 200 };
    }
    return { ok: true };
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err);
    const msg = `Supabase RPC network error: ${errText}`;
    setDirectoryError(msg);
    return { ok: false, error: msg };
  }
}

export async function removePublicLobby(roomCode: string): Promise<void> {
  if (!roomCode) return;
  applyLocalDirectoryEvent({ kind: 'remove', roomCode });
  broadcastLocalSignal({ kind: 'remove', roomCode });

  const client = getSupabaseRealtimeClient();
  if (!client) return;
  const secretHash = hostRoomSecrets.get(roomCode.trim().toUpperCase());
  if (!secretHash) return;

  try {
    await client.rpc('delete_public_lobby', {
      p_room_code: roomCode.trim().toUpperCase(),
      p_host_secret_hash: secretHash,
    });
    hostRoomSecrets.delete(roomCode.trim().toUpperCase());
  } catch {
    // Best-effort cleanup
  }
}

export async function fetchActivePublicLobbies(opts?: {
  force?: boolean;
}): Promise<{
  lobbies: PublicLobbyListing[];
  source: 'supabase' | 'local';
  error: string | null;
}> {
  const now = Date.now();
  if (!opts?.force && lastBrowseCache && now - lastBrowseAt < MIN_BROWSE_INTERVAL_MS) {
    return lastBrowseCache;
  }
  lastBrowseAt = now;

  const localRooms = loadLocalLobbiesRaw();
  const sb = getSupabaseConfig();
  if (!sb) {
    const result = {
      lobbies: localRooms.sort((a, b) => b.updatedAt - a.updatedAt),
      source: 'local' as const,
      error: null,
    };
    lastBrowseCache = result;
    return result;
  }

  try {
    // Polityka SELECT RLS filtruje już aktywne pokoje (< 2 min), a sprzątanie wykonuje serwer przy upsert_public_lobby
    const cutoff = now - PUBLIC_LOBBY_EXPIRY_MS;
    const res = await fetch(
      `${sb.url}/rest/v1/public_lobbies?select=*&game_started=eq.false&updated_at=gt.${cutoff}&order=updated_at.desc&limit=40`,
      {
        headers: {
          apikey: sb.anonKey,
          Authorization: `Bearer ${sb.anonKey}`,
        },
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const msg = `Supabase GET HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`;
      setDirectoryError(msg);
      const fallback = {
        lobbies: localRooms.sort((a, b) => b.updatedAt - a.updatedAt),
        source: 'local' as const,
        error: msg,
      };
      lastBrowseCache = fallback;
      return fallback;
    }
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    const remote: PublicLobbyListing[] = rows.map((r) => ({
      roomCode: String(r.room_code ?? ''),
      roomName: String(
        r.room_name ?? (getCurrentLanguage() === 'en' ? 'Public Room' : 'Pokój Publiczny')
      ),
      hostName: String(r.host_name ?? 'Host'),
      hostDivision: String(r.host_division ?? 'startup') as PvPDivisionId,
      hostPrestige: Number(r.host_prestige ?? 0),
      scenarioId: String(r.scenario_id ?? 'sandbox') as ScenarioId,
      difficultyPreset: String(r.difficulty_preset ?? 'standard') as DifficultyPreset,
      mapSize: Number(r.map_size ?? 24),
      playerCount: Number(r.player_count ?? 1),
      maxPlayers: Number(r.max_players ?? 8),
      rewardMultiplier: Number(r.reward_multiplier ?? 1.0),
      updatedAt: Number(r.updated_at ?? Date.now()),
      hasPassword: Boolean(r.has_password),
      gameStarted: Boolean(r.game_started),
      transport:
        r.transport === 'supabase' || r.transport === 'peerjs'
          ? r.transport
          : undefined,
    }));
    const merged = [...remote];
    for (const loc of localRooms) {
      const existing = merged.find((r) => r.roomCode === loc.roomCode);
      if (!existing) {
        merged.push(loc);
      } else if (!existing.transport && loc.transport) {
        existing.transport = loc.transport;
      }
    }
    setDirectoryError(null);
    const result = {
      lobbies: merged.sort((a, b) => b.updatedAt - a.updatedAt),
      source: 'supabase' as const,
      error: null,
    };
    lastBrowseCache = result;
    return result;
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err);
    const msg = `Supabase GET network error: ${errText}`;
    setDirectoryError(msg);
    const fallback = {
      lobbies: localRooms.sort((a, b) => b.updatedAt - a.updatedAt),
      source: 'local' as const,
      error: msg,
    };
    lastBrowseCache = fallback;
    return fallback;
  }
}

export function getKnownLobbyTransport(roomCode: string): 'supabase' | 'peerjs' | null {
  const clean = roomCode.trim().toUpperCase();
  if (!clean) return null;
  const match = loadLocalLobbiesRaw().find((r) => r.roomCode.toUpperCase() === clean);
  return match?.transport ?? null;
}

export function subscribePublicLobbySignals(onUpdate: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === LOCAL_LOBBIES_KEY) onUpdate();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }
  let bc: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      bc.onmessage = (ev) => {
        if (ev.data && (ev.data.kind === 'upsert' || ev.data.kind === 'remove')) {
          applyLocalDirectoryEvent(ev.data);
          onUpdate();
        }
      };
    } catch {
      bc = null;
    }
  }
  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
    bc?.close();
  };
}
