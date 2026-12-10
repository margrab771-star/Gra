import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_CHUNK_LIMIT_BYTES = 32 * 1024;
const SUPABASE_CHUNK_PACING_MS = 14;
const CHUNK_TRANSFER_TTL_MS = 45_000;
const MAX_PENDING_CHUNK_TRANSFERS = 120;

const utf8Encoder = new TextEncoder();

export function getSupabaseRealtimeEnv(): { url: string; anonKey: string } | null {
  const hasEnv = typeof import.meta !== 'undefined' && Boolean(import.meta.env);
  const url = (hasEnv ? import.meta.env.VITE_SUPABASE_URL : undefined) as string | undefined;
  const anonKey = (hasEnv ? import.meta.env.VITE_SUPABASE_ANON_KEY : undefined) as
    | string
    | undefined;
  if (!url || !anonKey || !url.trim().startsWith('http') || !anonKey.trim()) {
    return null;
  }
  return { url: url.trim().replace(/\/$/, ''), anonKey: anonKey.trim() };
}

export function isSupabaseRealtimeConfigured(): boolean {
  return getSupabaseRealtimeEnv() !== null;
}

let cachedSupabaseClient: SupabaseClient | null = null;
let cachedSupabaseKey = '';

export function getSupabaseRealtimeClient(): SupabaseClient | null {
  const env = getSupabaseRealtimeEnv();
  if (!env) return null;
  const cacheKey = `${env.url}|${env.anonKey}`;
  if (cachedSupabaseClient && cachedSupabaseKey === cacheKey) {
    return cachedSupabaseClient;
  }
  cachedSupabaseClient = createClient(env.url, env.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'market_dominion_supabase_auth_v1',
    },
    realtime: {
      params: {
        eventsPerSecond: 40,
      },
    },
  });
  cachedSupabaseKey = cacheKey;
  return cachedSupabaseClient;
}

export function splitStringIntoUtf8Chunks(
  text: string,
  maxBytes = SUPABASE_CHUNK_LIMIT_BYTES
): string[] {
  if (!text) return [''];
  if (utf8Encoder.encode(text).length <= maxBytes) {
    return [text];
  }

  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + Math.max(1024, Math.floor(maxBytes / 3)));
    while (end < text.length) {
      let probe = Math.min(text.length, end + 1024);
      if (probe < text.length) {
        const code = text.charCodeAt(probe - 1);
        if (code >= 0xd800 && code <= 0xdbff) {
          probe = Math.max(start + 1, probe - 1);
        }
      }
      if (utf8Encoder.encode(text.slice(start, probe)).length <= maxBytes) {
        end = probe;
      } else {
        break;
      }
    }

    while (
      end < text.length &&
      utf8Encoder.encode(text.slice(start, end + 1)).length <= maxBytes
    ) {
      const ch = text.charCodeAt(end);
      if (ch >= 0xd800 && ch <= 0xdbff && end + 1 < text.length) {
        if (utf8Encoder.encode(text.slice(start, end + 2)).length <= maxBytes) {
          end += 2;
        } else {
          break;
        }
      } else {
        end += 1;
      }
    }

    if (end <= start) {
      end = Math.min(text.length, start + 1);
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

interface PendingChunkEntry {
  chunks: string[];
  received: number;
  total: number;
  updatedAt: number;
}

export class SupabaseChunkReceiver {
  private transfers = new Map<string, PendingChunkEntry>();

  pushChunk(
    fromPeerId: string,
    msgId: string,
    chunkIndex: number,
    totalChunks: number,
    data: string
  ): unknown | null {
    if (!msgId || totalChunks <= 0 || chunkIndex < 0 || chunkIndex >= totalChunks) {
      return null;
    }

    const now = Date.now();
    this.pruneExpired(now);

    const key = `${fromPeerId}:${msgId}`;
    let entry = this.transfers.get(key);
    if (!entry || entry.total !== totalChunks) {
      entry = {
        chunks: new Array<string>(totalChunks).fill(''),
        received: 0,
        total: totalChunks,
        updatedAt: now,
      };
      this.transfers.set(key, entry);
    }

    if (entry.chunks[chunkIndex] === '') {
      entry.received += 1;
    }
    entry.chunks[chunkIndex] = data;
    entry.updatedAt = now;

    if (entry.received < entry.total) {
      return null;
    }

    this.transfers.delete(key);
    try {
      return JSON.parse(entry.chunks.join('')) as unknown;
    } catch {
      return null;
    }
  }

  private pruneExpired(now: number): void {
    for (const [k, entry] of this.transfers.entries()) {
      if (now - entry.updatedAt > CHUNK_TRANSFER_TTL_MS) {
        this.transfers.delete(k);
      }
    }
    while (this.transfers.size > MAX_PENDING_CHUNK_TRANSFERS) {
      const oldestKey = this.transfers.keys().next().value;
      if (oldestKey) {
        this.transfers.delete(oldestKey);
      } else {
        break;
      }
    }
  }

  clear(): void {
    this.transfers.clear();
  }
}

interface SupabaseMsgEnvelope {
  fromPeerId: string;
  toPeerId?: string;
  hostNonce?: string;
  payload: unknown;
}

interface SupabaseChunkEnvelope {
  fromPeerId: string;
  toPeerId?: string;
  hostNonce?: string;
  msgId: string;
  chunkIndex: number;
  totalChunks: number;
  data: string;
}

interface SupabaseByeEnvelope {
  fromPeerId: string;
  hostNonce?: string;
}

type ConnEventType = 'open' | 'data' | 'close' | 'error';
type ConnEventHandler = (arg?: unknown) => void;

export class SupabasePeerConnection {
  readonly peer: string;
  open = false;
  readonly dataChannel: { bufferedAmount: number } = { bufferedAmount: 0 };

  private listeners: Map<ConnEventType, Set<ConnEventHandler>> = new Map();
  private readonly sendFn: (targetPeerId: string, data: unknown) => void;
  private readonly closeFn: (targetPeerId: string) => void;

  constructor(
    peerId: string,
    sendFn: (targetPeerId: string, data: unknown) => void,
    closeFn: (targetPeerId: string) => void
  ) {
    this.peer = peerId;
    this.sendFn = sendFn;
    this.closeFn = closeFn;
  }

  on(event: ConnEventType, handler: ConnEventHandler): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
  }

  send(data: unknown): void {
    if (!this.open) return;
    this.sendFn(this.peer, data);
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.closeFn(this.peer);
    this.emit('close');
  }

  emitOpen(): void {
    if (this.open) return;
    this.open = true;
    this.emit('open');
  }

  emitData(payload: unknown): void {
    this.emit('data', payload);
  }

  emitClose(): void {
    if (!this.open) {
      this.emit('close');
      return;
    }
    this.open = false;
    this.emit('close');
  }

  emitError(err: unknown): void {
    this.emit('error', err);
  }

  private emit(event: ConnEventType, arg?: unknown): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of Array.from(set)) {
      cb(arg);
    }
  }
}

interface PresenceMetaEntry {
  peerId?: string;
  role?: 'host' | 'client';
  joinedAt?: number;
  hostNonce?: string;
}

const MAX_OUTBOUND_QUEUE_PACKETS = 64;

export class SupabaseRealtimeRoom {
  readonly roomCode: string;
  readonly channelName: string;
  readonly localPeerId: string;
  readonly hostPeerId: string;
  readonly role: 'host' | 'client';

  onClientConnection?: (conn: SupabasePeerConnection) => void;

  private client: SupabaseClient;
  private channel: RealtimeChannel | null = null;
  private clientLinks = new Map<string, SupabasePeerConnection>();
  private hostLink: SupabasePeerConnection | null = null;
  private chunkReceiver = new SupabaseChunkReceiver();
  private sendQueue: Promise<void> = Promise.resolve();
  private queuedPackets = 0;
  private closed = false;
  private subscribed = false;
  private sawHostInPresence = false;
  private msgSeq = 0;
  private readonly localHostNonce: string | undefined;
  private verifiedHostNonce: string | null = null;

  constructor(params: {
    roomCode: string;
    localPeerId: string;
    hostPeerId: string;
    role: 'host' | 'client';
  }) {
    const client = getSupabaseRealtimeClient();
    if (!client) {
      throw new Error('Supabase Realtime is not configured.');
    }
    this.client = client;
    this.roomCode = params.roomCode;
    this.channelName = `room:${params.roomCode}`;
    this.localPeerId = params.localPeerId;
    this.hostPeerId = params.hostPeerId;
    this.role = params.role;
    this.localHostNonce =
      params.role === 'host'
        ? `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
        : undefined;
  }

  get pendingOutboundCount(): number {
    return this.queuedPackets;
  }

  hasActiveHostPresence(): boolean {
    if (!this.channel || this.closed) return false;
    const state = this.channel.presenceState<PresenceMetaEntry>();
    for (const [key, metas] of Object.entries(state)) {
      if (key === this.hostPeerId) return true;
      if (Array.isArray(metas)) {
        for (const meta of metas) {
          if (meta?.role === 'host' || meta?.peerId === this.hostPeerId) {
            return true;
          }
        }
      }
    }
    return false;
  }

  connect(timeoutMs = 8_000): Promise<SupabasePeerConnection | null> {
    if (this.closed) {
      return Promise.reject(new Error('Supabase room transport already closed.'));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const channel = this.client.channel(this.channelName, {
        config: {
          broadcast: { self: false, ack: false },
          presence: { key: this.localPeerId },
        },
      });
      this.channel = channel;

      if (this.role === 'client') {
        this.hostLink = new SupabasePeerConnection(
          this.hostPeerId,
          (_target, data) => this.sendPayload(data, this.hostPeerId),
          () => {
            void this.close();
          }
        );
      }

      const failConnect = (errMsg: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void this.close();
        reject(new Error(errMsg));
      };

      const timer = globalThis.setTimeout(() => {
        failConnect(
          `Timed out connecting to Supabase Realtime channel ${this.channelName}.`
        );
      }, timeoutMs);

      channel.on('broadcast', { event: 'mp_msg' }, ({ payload }) => {
        this.handleBroadcastMsg(payload as SupabaseMsgEnvelope);
      });

      channel.on('broadcast', { event: 'mp_chunk' }, ({ payload }) => {
        this.handleBroadcastChunk(payload as SupabaseChunkEnvelope);
      });

      channel.on('broadcast', { event: 'mp_bye' }, ({ payload }) => {
        this.handleBroadcastBye(payload as SupabaseByeEnvelope);
      });

      channel.on('presence', { event: 'sync' }, () => {
        this.handlePresenceSync();
      });

      channel.on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
        this.handlePresenceLeave(key, leftPresences as unknown as PresenceMetaEntry[]);
      });

      channel.subscribe((status, err) => {
        if (this.closed) return;

        if (status === 'SUBSCRIBED') {
          this.subscribed = true;
          void channel
            .track({
              peerId: this.localPeerId,
              role: this.role,
              joinedAt: Date.now(),
              ...(this.localHostNonce ? { hostNonce: this.localHostNonce } : {}),
            } satisfies PresenceMetaEntry)
            .catch(() => {
              // Ignoruj niekrytyczny błąd trackowania obecności
            });

          if (!settled) {
            settled = true;
            clearTimeout(timer);
            if (this.role === 'client' && this.hostLink) {
              this.hostLink.emitOpen();
              resolve(this.hostLink);
            } else {
              resolve(null);
            }
          }
        } else if (
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT' ||
          status === 'CLOSED'
        ) {
          const reason =
            err instanceof Error
              ? err.message
              : `Supabase Realtime status: ${status}`;
          if (!settled) {
            failConnect(reason);
          } else if (this.role === 'client' && this.hostLink) {
            this.hostLink.emitClose();
          }
        }
      });
    });
  }

  broadcastToAll(payload: unknown): void {
    this.sendPayload(payload, undefined);
  }

  broadcastMessagesToAll(messages: unknown[]): void {
    for (const msg of messages) {
      this.sendPayload(msg, undefined);
    }
  }

  sendToPeer(targetPeerId: string, payload: unknown): void {
    this.sendPayload(payload, targetPeerId);
  }

  private sendPayload(payload: unknown, toPeerId?: string): void {
    if (this.closed || !this.subscribed || !this.channel) return;

    const singleEnvelope: SupabaseMsgEnvelope = {
      fromPeerId: this.localPeerId,
      ...(toPeerId ? { toPeerId } : {}),
      ...(this.localHostNonce ? { hostNonce: this.localHostNonce } : {}),
      payload,
    };

    const json = JSON.stringify(singleEnvelope);
    const totalBytes = utf8Encoder.encode(json).length;

    if (totalBytes <= SUPABASE_CHUNK_LIMIT_BYTES) {
      this.enqueueBroadcast('mp_msg', singleEnvelope);
      return;
    }

    const payloadJson = JSON.stringify(payload);
    // Zostawiamy zapas na nagłówek koperty mp_chunk (~220 B)
    const chunks = splitStringIntoUtf8Chunks(
      payloadJson,
      SUPABASE_CHUNK_LIMIT_BYTES - 512
    );
    const msgId = `m_${this.localPeerId.slice(-6)}_${++this.msgSeq}_${Date.now().toString(36)}`;
    for (let i = 0; i < chunks.length; i++) {
      const chunkEnvelope: SupabaseChunkEnvelope = {
        fromPeerId: this.localPeerId,
        ...(toPeerId ? { toPeerId } : {}),
        ...(this.localHostNonce ? { hostNonce: this.localHostNonce } : {}),
        msgId,
        chunkIndex: i,
        totalChunks: chunks.length,
        data: chunks[i],
      };
      this.enqueueBroadcast('mp_chunk', chunkEnvelope);
    }
  }

  private enqueueBroadcast(event: string, payload: unknown): void {
    if (this.closed || !this.channel) return;
    // Zabezpieczenie przed nieograniczonym wyciekiem kolejki sendQueue przy zerwanym/wolnym łączu
    if (this.queuedPackets >= MAX_OUTBOUND_QUEUE_PACKETS) return;
    this.queuedPackets += 1;
    if (this.role === 'client' && this.hostLink) {
      this.hostLink.dataChannel.bufferedAmount = this.queuedPackets * 4096;
    } else {
      for (const link of this.clientLinks.values()) {
        link.dataChannel.bufferedAmount = this.queuedPackets * 4096;
      }
    }

    const pace = this.queuedPackets > 1;
    this.sendQueue = this.sendQueue
      .then(async () => {
        if (this.closed || !this.channel || !this.subscribed) return;
        await this.channel.send({
          type: 'broadcast',
          event,
          payload,
        });
        if (pace) {
          await new Promise<void>((res) => globalThis.setTimeout(res, SUPABASE_CHUNK_PACING_MS));
        }
      })
      .catch(() => {
        // Ignoruj przejściowe błędy pojedynczego pakietu broadcast
      })
      .finally(() => {
        this.queuedPackets = Math.max(0, this.queuedPackets - 1);
        const approxBuffered = this.queuedPackets * 4096;
        if (this.role === 'client' && this.hostLink) {
          this.hostLink.dataChannel.bufferedAmount = approxBuffered;
        } else {
          for (const link of this.clientLinks.values()) {
            link.dataChannel.bufferedAmount = approxBuffered;
          }
        }
      });
  }

  private isHostEnvelopeAuthentic(fromPeerId: string, hostNonce?: string): boolean {
    if (this.role !== 'client' || fromPeerId !== this.hostPeerId) return true;
    // Weryfikuj nonce Hosta przeciw obecności w pokoju, aby utrudnić podszycie się z zewnątrz
    if (this.channel) {
      const state = this.channel.presenceState<PresenceMetaEntry>();
      const entries = state[this.hostPeerId];
      if (Array.isArray(entries)) {
        const presenceNonce = entries.find((m) => m?.role === 'host' && m?.hostNonce)?.hostNonce;
        if (presenceNonce) {
          this.verifiedHostNonce = presenceNonce;
        }
      }
    }
    if (this.verifiedHostNonce && hostNonce && hostNonce !== this.verifiedHostNonce) {
      return false;
    }
    if (!this.verifiedHostNonce && hostNonce) {
      this.verifiedHostNonce = hostNonce;
    }
    return true;
  }

  private handleBroadcastMsg(envelope: SupabaseMsgEnvelope | undefined): void {
    if (!envelope || this.closed) return;
    const { fromPeerId, toPeerId, hostNonce, payload } = envelope;
    if (!fromPeerId || fromPeerId === this.localPeerId) return;
    if (toPeerId && toPeerId !== this.localPeerId) return;
    if (!this.isHostEnvelopeAuthentic(fromPeerId, hostNonce)) return;
    this.deliverPayload(fromPeerId, payload);
  }

  private handleBroadcastChunk(envelope: SupabaseChunkEnvelope | undefined): void {
    if (!envelope || this.closed) return;
    const { fromPeerId, toPeerId, hostNonce, msgId, chunkIndex, totalChunks, data } = envelope;
    if (!fromPeerId || fromPeerId === this.localPeerId) return;
    if (toPeerId && toPeerId !== this.localPeerId) return;
    if (!this.isHostEnvelopeAuthentic(fromPeerId, hostNonce)) return;
    const assembled = this.chunkReceiver.pushChunk(
      fromPeerId,
      msgId,
      chunkIndex,
      totalChunks,
      data
    );
    if (assembled !== null) {
      this.deliverPayload(fromPeerId, assembled);
    }
  }

  private deliverPayload(fromPeerId: string, payload: unknown): void {
    if (this.role === 'host') {
      // Odrzuć pakiety z podszytym hostPeerId
      if (fromPeerId === this.hostPeerId) return;
      let link = this.clientLinks.get(fromPeerId);
      if (!link) {
        link = new SupabasePeerConnection(
          fromPeerId,
          (target, data) => this.sendToPeer(target, data),
          (target) => {
            this.clientLinks.delete(target);
          }
        );
        this.clientLinks.set(fromPeerId, link);
        link.emitOpen();
        this.onClientConnection?.(link);
      } else if (!link.open) {
        link.emitOpen();
      }
      link.emitData(payload);
    } else if (this.hostLink && fromPeerId === this.hostPeerId) {
      this.sawHostInPresence = true;
      this.hostLink.emitData(payload);
    }
  }

  private handleBroadcastBye(envelope: SupabaseByeEnvelope | undefined): void {
    if (!envelope || !envelope.fromPeerId || this.closed) return;
    const leftId = envelope.fromPeerId;
    if (this.role === 'host') {
      const link = this.clientLinks.get(leftId);
      if (link) {
        this.clientLinks.delete(leftId);
        link.emitClose();
      }
    } else if (leftId === this.hostPeerId && this.hostLink) {
      this.hostLink.emitClose();
    }
  }

  private handlePresenceSync(): void {
    if (this.closed) return;
    if (this.role === 'client' && this.hasActiveHostPresence()) {
      this.sawHostInPresence = true;
    }
  }

  private handlePresenceLeave(key: string, leftPresences: PresenceMetaEntry[]): void {
    if (this.closed || !this.channel) return;
    const currentState = this.channel.presenceState<PresenceMetaEntry>();

    if (this.role === 'host') {
      const candidateIds = new Set<string>();
      if (key) candidateIds.add(key);
      if (Array.isArray(leftPresences)) {
        for (const p of leftPresences) {
          if (p?.peerId) candidateIds.add(p.peerId);
        }
      }
      for (const leftPeerId of candidateIds) {
        if (!leftPeerId || leftPeerId === this.localPeerId) continue;
        if (leftPeerId in currentState) continue;
        const link = this.clientLinks.get(leftPeerId);
        if (link) {
          this.clientLinks.delete(leftPeerId);
          link.emitClose();
        }
      }
    } else if (this.role === 'client' && this.hostLink) {
      const hostLeft =
        key === this.hostPeerId ||
        (Array.isArray(leftPresences) &&
          leftPresences.some((p) => p?.role === 'host' || p?.peerId === this.hostPeerId));
      if (hostLeft && this.sawHostInPresence && !this.hasActiveHostPresence()) {
        this.hostLink.emitClose();
      }
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const ch = this.channel;
    const wasSubscribed = this.subscribed;
    this.subscribed = false;
    this.channel = null;
    this.chunkReceiver.clear();
    this.clientLinks.clear();
    if (this.hostLink) {
      this.hostLink.open = false;
      this.hostLink = null;
    }
    if (ch) {
      try {
        if (wasSubscribed) {
          await ch.send({
            type: 'broadcast',
            event: 'mp_bye',
            payload: { fromPeerId: this.localPeerId } satisfies SupabaseByeEnvelope,
          });
          await ch.untrack();
        }
      } catch {
        // Ignoruj błędy przy zamykaniu kanału
      }
      try {
        await this.client.removeChannel(ch);
      } catch {
        try {
          await ch.unsubscribe();
        } catch {
          // Ignoruj
        }
      }
    }
  }
}

export async function testSupabaseRealtimeReadiness(): Promise<{
  ok: boolean;
  latencyMs: number;
  message: string;
}> {
  const started = performance.now();
  const client = getSupabaseRealtimeClient();
  if (!client) {
    return {
      ok: false,
      latencyMs: 0,
      message: 'Supabase URL / Anon Key not configured.',
    };
  }

  const probeName = `probe:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const channel = client.channel(probeName, {
    config: { broadcast: { self: false, ack: false } },
  });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void client.removeChannel(channel).catch(() => {});
      resolve({
        ok,
        latencyMs: Math.round(performance.now() - started),
        message,
      });
    };

    const timer = globalThis.setTimeout(() => {
      finish(false, 'Timed out connecting to Supabase Realtime WebSocket (6s).');
    }, 6_000);

    channel.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') {
        finish(true, 'Supabase Realtime WebSocket (WSS/HTTPS:443) ready.');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        finish(false, err instanceof Error ? err.message : `Supabase WS error: ${status}`);
      }
    });
  });
}
