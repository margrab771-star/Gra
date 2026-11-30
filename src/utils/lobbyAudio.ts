export const LOBBY_AUDIO_DEFAULT_VOLUME = 0.25;
export const LOBBY_AUDIO_VOLUME_KEY = 'md_lobby_music_volume';
export const LOBBY_AUDIO_ENABLED_KEY = 'md_lobby_music_enabled';

export interface LobbyAudioSnapshot {
  enabled: boolean;
  volume: number;
  isPlaying: boolean;
  scopeActive: boolean;
  awaitingGesture: boolean;
}

export function resolveLobbyAudioUrl(
  baseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'
): string {
  const normalized = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${normalized}audio/lobby.mp3`;
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return LOBBY_AUDIO_DEFAULT_VOLUME;
  return Math.round(Math.max(0, Math.min(1, value)) * 100) / 100;
}

function loadSavedVolume(): number {
  if (typeof window === 'undefined' || !window.localStorage) return LOBBY_AUDIO_DEFAULT_VOLUME;
  try {
    const raw = window.localStorage.getItem(LOBBY_AUDIO_VOLUME_KEY);
    if (raw === null) return LOBBY_AUDIO_DEFAULT_VOLUME;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampVolume(parsed) : LOBBY_AUDIO_DEFAULT_VOLUME;
  } catch {
    return LOBBY_AUDIO_DEFAULT_VOLUME;
  }
}

function loadSavedEnabled(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  try {
    const raw = window.localStorage.getItem(LOBBY_AUDIO_ENABLED_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function saveLobbyAudioPrefs(enabled: boolean, volume: number): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(LOBBY_AUDIO_ENABLED_KEY, String(enabled));
    window.localStorage.setItem(LOBBY_AUDIO_VOLUME_KEY, String(volume));
  } catch {
    // Ignore storage quota or private-browsing errors cleanly
  }
}

const GESTURE_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'click'] as const;

class LobbyAudioManager {
  private audio: HTMLAudioElement | null = null;
  private enabled = true;
  private volume = LOBBY_AUDIO_DEFAULT_VOLUME;
  private scopeActive = false;
  private isPlaying = false;
  private awaitingGesture = false;
  private gestureListenersAttached = false;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private listeners: Set<() => void> = new Set();
  private snapshot: LobbyAudioSnapshot = {
    enabled: true,
    volume: LOBBY_AUDIO_DEFAULT_VOLUME,
    isPlaying: false,
    scopeActive: false,
    awaitingGesture: false,
  };

  private readonly handleUserGesture = (): void => {
    this.removeGestureUnlock();
    this.awaitingGesture = false;
    if (this.scopeActive && this.enabled && this.volume > 0) {
      void this.tryPlay();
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
      isPlaying: this.isPlaying,
      scopeActive: this.scopeActive,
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

    const el = new Audio(resolveLobbyAudioUrl());
    el.loop = true;
    el.preload = 'auto';
    el.volume = this.volume;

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
    if (this.gestureListenersAttached || typeof window === 'undefined' || !this.scopeActive) return;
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

  private cancelFadeOut(): void {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  private stopImmediateOrFade(fadeMs = 300): void {
    this.awaitingGesture = false;
    this.removeGestureUnlock();
    this.cancelFadeOut();

    const el = this.audio;
    if (!el || el.paused) {
      this.isPlaying = false;
      this.refreshSnapshot();
      return;
    }

    if (fadeMs <= 0 || el.volume <= 0.01) {
      el.pause();
      el.volume = this.volume;
      this.isPlaying = false;
      this.refreshSnapshot();
      return;
    }

    const startVol = el.volume;
    const steps = 15;
    const stepMs = Math.max(10, Math.round(fadeMs / steps));
    let currentStep = 0;

    this.fadeTimer = setInterval(() => {
      currentStep += 1;
      const ratio = Math.max(0, 1 - currentStep / steps);
      el.volume = Math.max(0, startVol * ratio);
      if (currentStep >= steps || el.paused) {
        this.cancelFadeOut();
        el.pause();
        el.volume = this.volume;
        this.isPlaying = false;
        this.refreshSnapshot();
      }
    }, stepMs);
  }

  async tryPlay(): Promise<boolean> {
    if (!this.scopeActive || !this.enabled || this.volume <= 0) return false;
    const el = this.ensureAudioElement();
    if (!el) return false;

    this.cancelFadeOut();
    el.volume = this.volume;
    el.muted = false;

    if (!el.paused) {
      this.awaitingGesture = false;
      this.isPlaying = true;
      this.removeGestureUnlock();
      this.refreshSnapshot();
      return true;
    }

    try {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        await playPromise;
      }
      if (!this.scopeActive || !this.enabled) {
        el.pause();
        this.isPlaying = false;
        this.refreshSnapshot();
        return false;
      }
      this.awaitingGesture = false;
      this.isPlaying = true;
      this.removeGestureUnlock();
      this.refreshSnapshot();
      return true;
    } catch {
      if (this.scopeActive && this.enabled) {
        this.awaitingGesture = true;
        this.isPlaying = false;
        this.attachGestureUnlock();
        this.refreshSnapshot();
      }
      return false;
    }
  }

  setScopeActive(active: boolean): void {
    if (this.scopeActive === active && (!active || this.isPlaying || !this.enabled)) {
      return;
    }
    this.scopeActive = active;

    if (!active) {
      this.stopImmediateOrFade(280);
      return;
    }

    this.cancelFadeOut();
    if (this.audio) {
      this.audio.volume = this.volume;
    }
    this.refreshSnapshot();
    if (this.enabled && this.volume > 0) {
      void this.tryPlay();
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
    saveLobbyAudioPrefs(this.enabled, this.volume);

    const el = this.ensureAudioElement();
    if (el) {
      el.volume = this.volume;
      if (!this.enabled || this.volume <= 0 || !this.scopeActive) {
        this.removeGestureUnlock();
        el.pause();
      } else if (el.paused) {
        void this.tryPlay();
      }
    }
    this.refreshSnapshot();
  }

  setEnabled(nextEnabled: boolean): void {
    this.enabled = nextEnabled;
    if (nextEnabled && this.volume === 0) {
      this.volume = LOBBY_AUDIO_DEFAULT_VOLUME;
    }
    saveLobbyAudioPrefs(this.enabled, this.volume);

    const el = this.ensureAudioElement();
    if (!this.enabled) {
      this.awaitingGesture = false;
      this.removeGestureUnlock();
      this.cancelFadeOut();
      if (el) el.pause();
      this.isPlaying = false;
      this.refreshSnapshot();
      return;
    }

    if (el) {
      el.volume = this.volume;
    }
    this.refreshSnapshot();
    if (this.scopeActive) {
      void this.tryPlay();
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

  getSnapshot = (): LobbyAudioSnapshot => this.snapshot;
}

export const lobbyAudio = new LobbyAudioManager();
