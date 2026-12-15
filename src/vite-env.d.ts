/// <reference types="vite/client" />

interface UmamiTracker {
  track: (
    eventNameOrPayload?: string | Record<string, unknown>,
    eventData?: Record<string, string | number | boolean | undefined>
  ) => void;
}

declare global {
  interface Window {
    umami?: UmamiTracker;
  }
}

export {};
