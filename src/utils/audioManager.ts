export const AUDIO_DEFAULT_VOLUME = 0.25;
export const AUDIO_STORAGE_VOLUME_KEY = 'md_soundtrack_volume';
export const AUDIO_STORAGE_MUTED_KEY = 'md_soundtrack_muted';

export interface AudioStateSnapshot {
  volume: number;
  muted: boolean;
  isPlaying: boolean;
  awaitingGesture: boolean;
}

export function resolveSoundtrackUrl(
  baseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'
): string {
  const normalized = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${normalized}audio/soundtrack.mp3`;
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

function loadSavedMuted(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(AUDIO_STORAGE_MUTED_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveAudioPrefs(volume: number, muted: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(AUDIO_STORAGE_VOLUME_KEY, String(volume));
    window.localStorage.setItem(AUDIO_STORAGE_MUTED_KEY, String(muted));
  } catch {
    // Ignore storage quota / privacy mode errors cleanly
  }
}

const GESTURE_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'click'] as const;

class SoundtrackManager {
  private audio: HTMLAudioElement | null = null;
  private initialized = false;
  private volume = AUDIO_DEFAULT_VOLUME;
  private muted = false;
  private isPlaying = false;
  private awaitingGesture = false;
  private gestureListenersAttached = false;
  private listeners: Set<() => void> = new Set();
  private snapshot: AudioStateSnapshot = {
    volume: AUDIO_DEFAULT_VOLUME,
    muted: false,
    isPlaying: false,
    awaitingGesture: false,
  };

  private readonly handleUserGesture = (): void => {
    this.removeGestureUnlock();
    this.awaitingGesture = false;
    if (!this.muted && this.volume > 0) {
      void this.tryPlay();
    } else {
      this.refreshSnapshot();
    }
  };

  constructor() {
    this.volume = loadSavedVolume();
    this.muted = loadSavedMuted();
    this.syncSnapshotObject();
  }

  private syncSnapshotObject(): void {
    this.snapshot = {
      volume: this.volume,
      muted: this.muted,
      isPlaying: this.isPlaying,
      awaitingGesture: this.awaitingGesture,
    };
  }

  private refreshSnapshot(): void {
    this.syncSnapshotObject();
    for (const cb of this.listeners) {
      cb();
    }
  }

  private ensureAudioElement(): HTMLAudioElement | null {
    if (this.audio) return this.audio;
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;

    const el = new Audio(resolveSoundtrackUrl());
    el.loop = true;
    el.preload = 'auto';
    el.volume = this.volume;
    el.muted = this.muted;

    el.addEventListener('play', () => {
      if (!this.isPlaying) {
        this.isPlaying = true;
        this.refreshSnapshot();
      }
    });
    el.addEventListener('pause', () => {
      if (this.isPlaying) {
        this.isPlaying = false;
        this.refreshSnapshot();
      }
    });

    this.audio = el;
    return el;
  }

  private attachGestureUnlock(): void {
    if (this.gestureListenersAttached || typeof window === 'undefined') return;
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

  async tryPlay(): Promise<boolean> {
    if (this.muted || this.volume <= 0) return false;
    const el = this.ensureAudioElement();
    if (!el) return false;

    el.volume = this.volume;
    el.muted = false;

    try {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        await playPromise;
      }
      this.awaitingGesture = false;
      this.isPlaying = true;
      this.removeGestureUnlock();
      this.refreshSnapshot();
      return true;
    } catch {
      this.awaitingGesture = true;
      this.isPlaying = false;
      this.attachGestureUnlock();
      this.refreshSnapshot();
      return false;
    }
  }

  init(): void {
    if (this.initialized) return;
    this.initialized = true;
    const el = this.ensureAudioElement();
    if (!el) return;
    if (!this.muted && this.volume > 0) {
      void this.tryPlay();
    }
  }

  setVolume(nextVolume: number): void {
    const clamped = clampVolume(nextVolume);
    this.volume = clamped;

    const el = this.ensureAudioElement();
    if (clamped > 0 && this.muted) {
      this.muted = false;
    }
    saveAudioPrefs(this.volume, this.muted);

    if (el) {
      el.volume = this.volume;
      el.muted = this.muted;
      if (this.volume === 0 || this.muted) {
        el.pause();
      } else if (el.paused) {
        void this.tryPlay();
      }
    }
    this.refreshSnapshot();
  }

  setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (!nextMuted && this.volume === 0) {
      this.volume = AUDIO_DEFAULT_VOLUME;
    }
    saveAudioPrefs(this.volume, this.muted);

    const el = this.ensureAudioElement();
    if (el) {
      el.volume = this.volume;
      el.muted = this.muted;
      if (this.muted) {
        this.awaitingGesture = false;
        this.removeGestureUnlock();
        el.pause();
      } else {
        void this.tryPlay();
      }
    }
    this.refreshSnapshot();
  }

  toggleMute(): void {
    this.setMuted(!this.muted);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AudioStateSnapshot => this.snapshot;
}

export const audioManager = new SoundtrackManager();
