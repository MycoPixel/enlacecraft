// Tells the person when a newer build's service worker has taken control.
//
// vite-plugin-pwa's `autoUpdate` mode calls skipWaiting() and clientsClaim(),
// so the new worker activates immediately — but the open page keeps running
// the old JavaScript until it is reloaded. Without a notice, a tab left open
// for days silently stays on an old build.
//
// Deliberately not an automatic reload: autosave is debounced by 1.5s, so a
// forced reload at the wrong moment can drop the last edit. The banner only
// says a new version is ready and lets the person choose when to reload.
//
// Plain DOM rather than React: it must keep working even if the React tree has
// crashed, and it is installed before the first render.

const COPY = {
  en: {
    message: "A new version of EnlaceCraft is ready.",
    reload: "Reload",
    later: "Later",
  },
  es: {
    message: "Hay una nueva versión de EnlaceCraft disponible.",
    reload: "Recargar",
    later: "Más tarde",
  },
} as const;

function copyFor(language: string) {
  return language.toLowerCase().startsWith("es") ? COPY.es : COPY.en;
}

function button(label: string, primary: boolean): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = label;
  el.style.cssText = [
    "font:inherit",
    "cursor:pointer",
    "border-radius:7px",
    "padding:6px 12px",
    primary
      ? "border:1px solid #5b8def;background:#5b8def;color:#fff"
      : "border:1px solid rgba(255,255,255,.25);background:transparent;color:inherit",
  ].join(";");
  return el;
}

function showUpdateBanner(): void {
  if (typeof document === "undefined" || !document.body) return;
  if (document.getElementById("enlacecraft-update-banner")) return;

  const copy = copyFor(typeof navigator === "undefined" ? "en" : navigator.language || "en");
  const banner = document.createElement("div");
  banner.id = "enlacecraft-update-banner";
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  banner.style.cssText = [
    "position:fixed",
    "z-index:2147483647",
    "left:50%",
    "bottom:18px",
    "transform:translateX(-50%)",
    "display:flex",
    "align-items:center",
    "gap:12px",
    "max-width:min(92vw,520px)",
    "padding:10px 12px 10px 16px",
    "border-radius:10px",
    "background:#1b2027",
    "color:#f4f6f8",
    "font:14px/1.35 system-ui,sans-serif",
    "box-shadow:0 8px 30px rgba(0,0,0,.35)",
    "border:1px solid rgba(255,255,255,.15)",
  ].join(";");

  const message = document.createElement("span");
  message.textContent = copy.message;

  const reload = button(copy.reload, true);
  reload.addEventListener("click", () => window.location.reload());

  const later = button(copy.later, false);
  later.addEventListener("click", () => banner.remove());

  banner.append(message, reload, later);
  document.body.appendChild(banner);
}

/**
 * Watches for a service worker taking control of an already-controlled page.
 * A no-op on the first visit (there is no controller yet, so the first
 * controllerchange is the initial install, not an update), in the Electron
 * build, and anywhere service workers are unavailable.
 */
export function watchForServiceWorkerUpdate(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  // Only a page that was already controlled can receive an *update*.
  if (!navigator.serviceWorker.controller) return;
  navigator.serviceWorker.addEventListener("controllerchange", showUpdateBanner, { once: true });
}
