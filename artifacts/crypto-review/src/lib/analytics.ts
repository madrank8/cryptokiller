// Google Analytics 4 (gtag.js) — loaded programmatically so the page ships no
// inline <script> (the CSP has script-src without 'unsafe-inline'; the gtag
// loader origin is explicitly allowed in server/index.ts). The Measurement ID
// is public by design (it appears in page source on every GA-tagged site).
const GA_MEASUREMENT_ID = "G-E529ZZ71JJ";

type EventData = {
  platform_search: { matched: boolean };
  featured_investigation_clicked: { slug: string };
  ad_source_clicked: { evidence_id: string };
  investigation_copy_succeeded: { format: string };
  scam_report_submitted: undefined;
};

// Replit injects its tracker when analytics is enabled in Publishing settings.
// Keep this independent of the existing Google Analytics pageview integration.
export function trackEvent<K extends keyof EventData>(name: K, data: EventData[K]): void {
  if (typeof window === "undefined") return;
  // The same action goes to Google Analytics, where it can be counted as a result ("key event").
  if (initialized) window.gtag("event", name, data ?? {});
  try {
    const result = window.umami?.track(name, data);
    if (result) void Promise.resolve(result).catch(() => {});
  } catch {
    // Analytics failures must never interrupt the user's action.
  }
}

declare global {
  interface Window {
    umami?: { track(name: string, data?: Record<string, string | number | boolean>): void | Promise<unknown> };
    dataLayer: unknown[];
    gtag: (...args: unknown[]) => void;
  }
}

let initialized = false;

// Visitors in the UK and Europe are asked before Google Analytics loads. The answer is shared with the alert pages
// (/alerts, a separate app on the same domain, web/public/ga.js there): keep the key and the list of clocks the same.
const CHOICE_KEY = "ck-analytics";

function choice(): string | null {
  try {
    return window.localStorage.getItem(CHOICE_KEY);
  } catch {
    return null;
  }
}

// Unknown clocks count as Europe, so that nobody is counted by mistake.
function inEurope(): boolean {
  let zone = "";
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    // Old browser: ask.
  }
  return !zone || /^(Europe\/|UTC|GMT|Etc\/|Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe|Faeroe)|Asia\/(Nicosia|Famagusta)|Arctic\/|Africa\/Ceuta|America\/(Cayenne|Guadeloupe|Martinique)|Indian\/(Reunion|Mayotte))/.test(zone);
}

/** True when this visitor still has to be asked (production only, like the counting itself). */
export function mustAsk(): boolean {
  return import.meta.env.PROD && !navigator.webdriver && !choice() && inEurope();
}

export function setAnalyticsChoice(allowed: boolean): void {
  try {
    window.localStorage.setItem(CHOICE_KEY, allowed ? "yes" : "no");
  } catch {
    // Private window: ask again next time.
  }
  if (allowed) {
    if (initialized) return;
    initAnalytics(true);
    trackPageview();
    return;
  }
  // The answer changed to no: forget the visitor and reload without Google.
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0].trim();
    if (!name.startsWith("_ga")) continue;
    for (const domain of ["", ";domain=.cryptokiller.org", ";domain=cryptokiller.org"]) document.cookie = `${name}=;path=/;max-age=0${domain}`;
  }
  if (initialized) window.location.reload();
}

// Production-only: dev previews and local runs must not pollute analytics.
export function initAnalytics(justAllowed = false): void {
  if (initialized || !import.meta.env.PROD || typeof window === "undefined" || navigator.webdriver) return;
  if (!justAllowed && (choice() === "no" || mustAsk())) return;
  initialized = true;

  window.dataLayer = window.dataLayer || [];
  // gtag.js expects Arguments objects on the dataLayer (a plain array is not
  // processed for every command), so this must stay a `function` using
  // `arguments`, not an arrow with rest params.
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer.push(arguments);
  };
  // Visits are counted, never used for advertising (see the privacy page).
  window.gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" });
  window.gtag("js", new Date());
  // send_page_view: false — the SPA router fires page_view explicitly on every
  // route change (including the first), so the automatic initial hit would
  // double-count the landing page.
  window.gtag("config", GA_MEASUREMENT_ID, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`;
  document.head.appendChild(script);
}

export function trackPageview(): void {
  if (!initialized || typeof window.gtag !== "function") return;
  window.gtag("event", "page_view", {
    page_path: window.location.pathname + window.location.search,
    page_location: window.location.href,
  });
}
