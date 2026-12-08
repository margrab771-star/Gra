import { useEffect, useRef } from 'react';
import { GAME_CONFIG } from '../config/gameConfig';
import type { GamePhase, GameSpeed } from '../engine/types';

export function useGameLoop(
  phase: GamePhase,
  speed: GameSpeed,
  isAuthoritative: boolean,
  onSimulationTick: () => void,
  onSecondElapsed: () => void
) {
  const tickRef = useRef(onSimulationTick);
  const secRef = useRef(onSecondElapsed);

  useEffect(() => {
    tickRef.current = onSimulationTick;
    secRef.current = onSecondElapsed;
  }, [onSimulationTick, onSecondElapsed]);

  // Główny timer symulacji bez nakładania (non-overlapping timeout + limit max 2 klatek catch-up)
  useEffect(() => {
    if (phase !== 'Playing' || speed === 0 || !isAuthoritative) return;
    const intervalMs = Math.max(95, Math.round(GAME_CONFIG.tickIntervalMs / speed));
    let cancelled = false;
    let timerId = 0;
    let nextExpectedAt = performance.now() + intervalMs;

    const runStep = () => {
      if (cancelled) return;
      const now = performance.now();
      let steps = 1;
      if (now > nextExpectedAt + intervalMs) {
        const overdue = Math.floor((now - nextExpectedAt) / intervalMs);
        steps = Math.min(2, 1 + overdue);
      }
      for (let i = 0; i < steps; i++) {
        tickRef.current();
      }
      const after = performance.now();
      nextExpectedAt = Math.max(after + 16, nextExpectedAt + steps * intervalMs);
      if (nextExpectedAt < after) {
        nextExpectedAt = after + intervalMs;
      }
      const delay = Math.max(16, Math.min(intervalMs, nextExpectedAt - after));
      timerId = window.setTimeout(runStep, delay);
    };

    timerId = window.setTimeout(runStep, intervalMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [phase, speed, isAuthoritative]);

  // Zegar rzeczywisty dla trybu Wyzwanie 1h / MP Tryb Przyspieszony oraz głosowań MP (działa także w trakcie pauzy)
  useEffect(() => {
    if (phase !== 'Playing' || !isAuthoritative) return;
    let cancelled = false;
    let timerId = 0;

    const runSecond = () => {
      if (cancelled) return;
      secRef.current();
      if (!cancelled) {
        timerId = window.setTimeout(runSecond, 1000);
      }
    };

    timerId = window.setTimeout(runSecond, 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [phase, isAuthoritative]);
}
