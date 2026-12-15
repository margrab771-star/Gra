/**
 * Zero-dependency optional telemetry & error reporting layer.
 * Fires ZERO network requests unless one of the env vars is explicitly configured:
 *  - VITE_PLAUSIBLE_DOMAIN
 *  - VITE_UMAMI_WEBSITE_ID (+ optional VITE_UMAMI_URL)
 *  - VITE_SENTRY_DSN
 */

type TelemetryProps = Record<string, string | number | boolean | undefined>;

const PLAUSIBLE_DOMAIN =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_PLAUSIBLE_DOMAIN) || '';
const UMAMI_WEBSITE_ID =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_UMAMI_WEBSITE_ID) || '';
const UMAMI_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_UMAMI_URL) ||
  'https://cloud.umami.is/api/send';
const SENTRY_DSN =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SENTRY_DSN) || '';

let plausibleInjected = false;
let umamiInjected = false;

export function initTelemetryIfConfigured(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (PLAUSIBLE_DOMAIN && !plausibleInjected) {
    plausibleInjected = true;
    const script = document.createElement('script');
    script.defer = true;
    script.dataset.domain = PLAUSIBLE_DOMAIN;
    script.src = 'https://plausible.io/js/script.tagged-events.js';
    document.head.appendChild(script);
  }
  if (
    UMAMI_WEBSITE_ID &&
    !umamiInjected &&
    !document.querySelector('script[src="https://cloud.umami.is/script.js"]')
  ) {
    umamiInjected = true;
    const script = document.createElement('script');
    script.defer = true;
    script.src = 'https://cloud.umami.is/script.js';
    script.setAttribute('data-website-id', UMAMI_WEBSITE_ID);
    script.setAttribute('data-domains', 'gra-a4m.pages.dev');
    document.head.appendChild(script);
  }
}

export function trackEvent(name: string, props?: TelemetryProps): void {
  if (typeof window === 'undefined') return;

  if (PLAUSIBLE_DOMAIN) {
    try {
      const plausibleFn = (window as unknown as { plausible?: (n: string, opts?: { props?: TelemetryProps }) => void }).plausible;
      if (typeof plausibleFn === 'function') {
        plausibleFn(name, props ? { props } : undefined);
      }
    } catch {
      // Ignore analytics failures silently
    }
  }

  if (UMAMI_WEBSITE_ID) {
    try {
      if (typeof window.umami?.track === 'function') {
        window.umami.track(name, props);
        return;
      }
      const payload = JSON.stringify({
        type: 'event',
        payload: {
          website: UMAMI_WEBSITE_ID,
          hostname: window.location.hostname,
          language: navigator.language,
          screen: `${window.screen.width}x${window.screen.height}`,
          url: window.location.pathname + window.location.hash,
          name,
          data: props ?? {},
        },
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(UMAMI_URL, new Blob([payload], { type: 'application/json' }));
      }
    } catch {
      // Ignore analytics failures silently
    }
  }
}

export function reportCrashError(error: Error, componentStack?: string | null): void {
  if (!SENTRY_DSN || typeof window === 'undefined') return;
  try {
    const parsed = new URL(SENTRY_DSN);
    const key = parsed.username;
    const projectId = parsed.pathname.replace(/^\/+/, '');
    if (!key || !projectId) return;
    const endpoint = `${parsed.protocol}//${parsed.host}/api/${projectId}/envelope/?sentry_key=${encodeURIComponent(key)}&sentry_version=7`;
    const eventPayload = {
      event_id: crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : `${Date.now()}`,
      timestamp: Date.now() / 1000,
      platform: 'javascript',
      level: 'error',
      release: 'market-dominion@1.5.0-beta',
      exception: {
        values: [
          {
            type: error.name || 'Error',
            value: error.message || 'Unknown error',
            stacktrace: error.stack ? { frames: [{ filename: 'app', function: error.stack.slice(0, 600) }] } : undefined,
          },
        ],
      },
      extra: {
        componentStack: componentStack?.slice(0, 800),
        hash: window.location.hash,
      },
    };
    const envelope = `${JSON.stringify({ dsn: SENTRY_DSN })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(eventPayload)}`;
    if (navigator.sendBeacon) {
      navigator.sendBeacon(endpoint, envelope);
    }
  } catch {
    // Never crash error reporting
  }
}
