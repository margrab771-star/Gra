export type AudioTrackKey = 'lobby' | 'gameplay';

export const AUDIO_DEFAULT_VOLUME = 0.25;
export const AUDIO_STORAGE_VOLUME_KEY = 'md_lobby_music_volume';
export const AUDIO_STORAGE_ENABLED_KEY = 'md_lobby_music_enabled';

export interface AudioManagerSnapshot {
  enabled: boolean;
  volume: number;
  activeTrack: AudioTrackKey | null;
  playingTrack: AudioTrackKey | null;
  awaitingGesture: boolean;
}

export function resolveTrackAudioUrl(
  track: AudioTrackKey,
  baseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'
): string {
  const normalized = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${normalized}audio/${track}.mp3`;
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return AUDIO_DEFAULT_VOLUME;
  return Math.round(Math.max(0, Math.min(1, value)) * 100) / 100;
}

function loadSavedVolume(): number {
  if (typeof window === 'undefined' || !window.localStorage) return AUDIO_DEFAULT_VOLUME;
  try {
    const raw = window.localStorage.getItem(AUDIO_STORAGE_VOLUME_KEY);
    if (raw === null) return AUDIO_DEFAULT_VOLUME;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampVolume(parsed) : AUDIO_DEFAULT_VOLUME;
  } catch {
    return AUDIO_DEFAULT_VOLUME;
  }
}

function loadSavedEnabled(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  try {
    const raw = window.localStorage.getItem(AUDIO_STORAGE_ENABLED_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function saveAudioPrefs(enabled: boolean, volume: number): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(AUDIO_STORAGE_ENABLED_KEY, String(enabled));
    window.localStorage.setItem(AUDIO_STORAGE_VOLUME_KEY, String(volume));
  } catch {
    // Ignore storage quota or private-browsing errors cleanly
  }
}

interface TrackSlot {
  audio: HTMLAudioElement | null;
  fadeTimer: ReturnType<typeof setInterval> | null;
  failed: boolean;
}

const TRACK_KEYS: readonly AudioTrackKey[] = ['lobby', 'gameplay'];
const GESTURE_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'click'] as const;

class DualTrackAudioManager {
  private slots: Record<AudioTrackKey, TrackSlot> = {
    lobby: { audio: null, fadeTimer: null, failed: false },
    gameplay: { audio: null, fadeTimer: null, failed: false },
  };
  private enabled = true;
  private volume = AUDIO_DEFAULT_VOLUME;
  private activeTrack: AudioTrackKey | null = null;
  private playingTrack: AudioTrackKey | null = null;
  private awaitingGesture = false;
  private gestureListenersAttached = false;
  private listeners: Set<() => void> = new Set();
  private snapshot: AudioManagerSnapshot = {
    enabled: true,
    volume: AUDIO_DEFAULT_VOLUME,
    activeTrack: null,
    playingTrack: null,
    awaitingGesture: false,
  };

  private readonly handleUserGesture = (): void => {
    this.removeGestureUnlock();
    this.awaitingGesture = false;
    if (this.activeTrack && this.enabled && this.volume > 0) {
      void this.tryPlayTrack(this.activeTrack, 650);
    } else {
      this.refreshSnapshot();
    }
  };

  constructor() {
    this.enabled = loadSavedEnabled();
    this.volume = loadSavedVolume();
    this.syncSnapshotObject();
  }

  private syncSnapshotObject(): void {
    this.snapshot = {
      enabled: this.enabled,
      volume: this.volume,
      activeTrack: this.activeTrack,
      playingTrack: this.playingTrack,
      awaitingGesture: this.awaitingGesture,
    };
  }

  private refreshSnapshot(): void {
    this.syncSnapshotObject();
    for (const cb of this.listeners) {
      cb();
    }
  }

  private clearSlotFade(track: AudioTrackKey): void {
    const slot = this.slots[track];
    if (slot.fadeTimer !== null) {
      clearInterval(slot.fadeTimer);
      slot.fadeTimer = null;
    }
  }

  private ensureSlotAudio(track: AudioTrackKey): HTMLAudioElement | null {
    const slot = this.slots[track];
    if (slot.failed) return null;
    if (slot.audio) return slot.audio;
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;

    try {
      const el = new Audio(resolveTrackAudioUrl(track));
      el.loop = true;
      // Nie pobieraj 4.35 MB pliku gameplay.mp3 na starcie menu (cold load optimization!)
      el.preload = track === 'gameplay' ? 'none' : 'metadata';
      el.volume = 0;

      el.addEventListener('error', () => {
        slot.failed = true;
        this.clearSlotFade(track);
        if (this.playingTrack === track) {
          this.playingTrack = null;
        }
        this.refreshSnapshot();
      });

      el.addEventListener('play', () => {
        if (this.activeTrack === track && this.playingTrack !== track) {
          this.playingTrack = track;
          this.refreshSnapshot();
        }
      });

      el.addEventListener('pause', () => {
        if (this.playingTrack === track) {
          this.playingTrack = null;
          this.refreshSnapshot();
        }
      });

      slot.audio = el;
      return el;
    } catch {
      slot.failed = true;
      return null;
    }
  }

  private attachGestureUnlock(): void {
    if (
      this.gestureListenersAttached ||
      typeof window === 'undefined' ||
      !this.activeTrack ||
      !this.enabled
    ) {
      return;
    }
    this.gestureListenersAttached = true;
    for (const evt of GESTURE_EVENTS) {
      window.addEventListener(evt, this.handleUserGesture, { passive: true });
    }
  }

  private removeGestureUnlock(): void {
    if (!this.gestureListenersAttached || typeof window === 'undefined') return;
    this.gestureListenersAttached = false;
    for (const evt of GESTURE_EVENTS) {
      window.removeEventListener(evt, this.handleUserGesture);
    }
  }

  private animateVolume(
    track: AudioTrackKey,
    targetVol: number,
    durationMs: number,
    onDone?: (el: HTMLAudioElement) => void
  ): void {
    const slot = this.slots[track];
    const el = slot.audio;
    this.clearSlotFade(track);
    if (!el) return;

    const clampedTarget = clampVolume(targetVol);
    const startVol = Number.isFinite(el.volume) ? el.volume : 0;

    if (durationMs <= 0 || Math.abs(clampedTarget - startVol) < 0.005) {
      el.volume = clampedTarget;
      onDone?.(el);
      return;
    }

    const steps = Math.max(8, Math.round(durationMs / 25));
    const stepMs = Math.max(15, Math.round(durationMs / steps));
    let currentStep = 0;

    slot.fadeTimer = setInterval(() => {
      currentStep += 1;
      const ratio = Math.min(1, currentStep / steps);
      const next = startVol + (clampedTarget - startVol) * ratio;
      el.volume = Math.max(0, Math.min(1, next));
      if (currentStep >= steps) {
        this.clearSlotFade(track);
        el.volume = clampedTarget;
        onDone?.(el);
      }
    }, stepMs);
  }

  private fadeOutAndPause(track: AudioTrackKey, durationMs = 450): void {
    const slot = this.slots[track];
    const el = slot.audio;
    this.clearSlotFade(track);
    if (!el || el.paused) {
      if (this.playingTrack === track) {
        this.playingTrack = null;
        this.refreshSnapshot();
      }
      return;
    }

    this.animateVolume(track, 0, durationMs, (targetEl) => {
      try {
        targetEl.pause();
        if (track === 'gameplay') {
          targetEl.currentTime = 0;
        }
      } catch {
        // Ignore seek/pause errors cleanly
      }
      if (this.playingTrack === track) {
        this.playingTrack = null;
      }
      this.refreshSnapshot();
    });
  }

  private async tryPlayTrack(track: AudioTrackKey, fadeInMs = 700): Promise<boolean> {
    if (this.activeTrack !== track || !this.enabled || this.volume <= 0) return false;
    const el = this.ensureSlotAudio(track);
    if (!el) return false;

    this.clearSlotFade(track);
    el.muted = false;

    if (!el.paused) {
      this.awaitingGesture = false;
      this.playingTrack = track;
      this.removeGestureUnlock();
      this.animateVolume(track, this.volume, fadeInMs);
      this.refreshSnapshot();
      return true;
    }

    el.volume = fadeInMs > 0 ? 0 : this.volume;

    try {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        await playPromise;
      }
      if (this.activeTrack !== track || !this.enabled || this.volume <= 0) {
        el.pause();
        el.volume = 0;
        if (this.playingTrack === track) this.playingTrack = null;
        this.refreshSnapshot();
        return false;
      }
      this.awaitingGesture = false;
      this.playingTrack = track;
      this.removeGestureUnlock();
      this.animateVolume(track, this.volume, fadeInMs);
      this.refreshSnapshot();
      return true;
    } catch {
      el.volume = this.volume;
      if (this.activeTrack === track && this.enabled) {
        this.awaitingGesture = true;
        if (this.playingTrack === track) this.playingTrack = null;
        this.attachGestureUnlock();
        this.refreshSnapshot();
      }
      return false;
    }
  }

  setTrack(track: AudioTrackKey | null): void {
    const alreadyRunning =
      this.activeTrack === track &&
      (track === null || !this.enabled || this.playingTrack === track);
    if (alreadyRunning) return;

    this.activeTrack = track;
    this.refreshSnapshot();

    for (const other of TRACK_KEYS) {
      if (other !== track) {
        this.fadeOutAndPause(other, track ? 500 : 320);
      }
    }

    if (!track || !this.enabled || this.volume <= 0) {
      this.awaitingGesture = false;
      this.removeGestureUnlock();
      return;
    }

    void this.tryPlayTrack(track, 750);
  }

  stopAll(fadeMs = 300): void {
    this.setTrack(null);
    if (fadeMs === 0) {
      for (const k of TRACK_KEYS) {
        this.fadeOutAndPause(k, 0);
      }
    }
  }

  setVolume(nextVolume: number): void {
    const clamped = clampVolume(nextVolume);
    this.volume = clamped;
    if (clamped > 0 && !this.enabled) {
      this.enabled = true;
    } else if (clamped === 0) {
      this.enabled = false;
    }
    saveAudioPrefs(this.enabled, this.volume);

    if (!this.enabled || this.volume <= 0) {
      this.removeGestureUnlock();
      for (const k of TRACK_KEYS) {
        this.clearSlotFade(k);
        const el = this.slots[k].audio;
        if (el) {
          el.volume = 0;
          el.pause();
        }
      }
      this.playingTrack = null;
      this.refreshSnapshot();
      return;
    }

    if (this.activeTrack) {
      const slot = this.slots[this.activeTrack];
      this.clearSlotFade(this.activeTrack);
      if (slot.audio && !slot.audio.paused) {
        slot.audio.volume = this.volume;
      } else {
        void this.tryPlayTrack(this.activeTrack, 150);
      }
    }
    this.refreshSnapshot();
  }

  setEnabled(nextEnabled: boolean): void {
    this.enabled = nextEnabled;
    if (nextEnabled && this.volume === 0) {
      this.volume = AUDIO_DEFAULT_VOLUME;
    }
    saveAudioPrefs(this.enabled, this.volume);

    if (!this.enabled) {
      this.awaitingGesture = false;
      this.removeGestureUnlock();
      for (const k of TRACK_KEYS) {
        this.clearSlotFade(k);
        const el = this.slots[k].audio;
        if (el) {
          el.pause();
        }
      }
      this.playingTrack = null;
      this.refreshSnapshot();
      return;
    }

    this.refreshSnapshot();
    if (this.activeTrack) {
      void this.tryPlayTrack(this.activeTrack, 350);
    }
  }

  toggleEnabled(): void {
    this.setEnabled(!this.enabled);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AudioManagerSnapshot => this.snapshot;
}

export const audioManager = new DualTrackAudioManager();
