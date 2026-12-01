import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";
import { readFileSync } from "node:fs";

// The version shown in the UI ("About"/keyboard-shortcuts footer) comes from
// package.json — the single source of truth electron-builder already stamps
// into release artifacts — so it can never drift from the packaged build.
// Injected as a build-time constant: the whole object isn't shipped, just the
// version string.
const appVersion = (
  JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string }
).version;

/**
 * Content-Security-Policy, injected as a <meta> tag into the BUILT index.html
 * only (the dev server needs inline scripts for React Fast Refresh and a
 * websocket for HMR, so `apply: "build"` leaves `npm run dev` untouched).
 * A <meta> CSP is used rather than an HTTP header because it also covers the
 * packaged Electron app, which loads dist/ from file:// where no headers exist.
 *
 * Derived from what the built app actually does (checked against dist/):
 *  - script-src 'self': index.html has no inline scripts (module entry +
 *    registerSW.js). No 'unsafe-eval': the one `eval` in the bundle is
 *    3Dmol's makeFunction(), reached only for string callbacks, which the
 *    app never passes.
 *  - style-src 'unsafe-inline': React style="" attributes, sanitized
 *    annotation styles, and the inline <style> the print export writes
 *    into its iframe.
 *  - worker-src blob:: 3Dmol builds its surface worker from a Blob URL.
 *  - img-src data: blob:: PNG/SVG export and canvas snapshots.
 *  - connect-src: exactly the origins in src/io (PubChem, MassBank, GitHub
 *    releases API, MyMemory translation) plus the three bundled localhost
 *    backends. A missing entry here is invisible in `npm run dev` — this
 *    plugin only applies to the build — and shows up in the released app as
 *    every request to that host failing with a bare "Failed to fetch".
 * NOT expressible in a meta tag: frame-ancestors (clickjacking) — set that
 * one as an HTTP header on the web host (see README notes / vercel.json).
 *
 * Escape hatch if a host or integration needs it off: VITE_DISABLE_CSP=1.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://pubchem.ncbi.nlm.nih.gov https://massbank.eu https://api.github.com https://api.mymemory.translated.net http://localhost:8000 http://localhost:8001 http://localhost:8002",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "enlacecraft-content-security-policy",
    apply: "build",
    transformIndexHtml() {
      if (process.env.VITE_DISABLE_CSP === "1") return [];
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

// Using a relative base so the build works when hosted at any sub-path
// (GitHub Pages project sites, Vercel, a plain static file server, etc).
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [
    react(),
    contentSecurityPolicy(),
    VitePWA({
      // "autoUpdate" silently swaps in a new service worker (and its
      // freshly-cached assets) the moment a new build is deployed and the
      // person reloads/opens the app again — no "update available, click
      // to refresh" prompt to wire up, which fits a small drawing tool
      // better than manual update UX would.
      registerType: "autoUpdate",
      // Vite's own base is relative ("./"), which lets the build sit at
      // any sub-path; the PWA manifest/SW need an explicit absolute-ish
      // scope instead, since "installed app" semantics (start_url, the
      // service worker's control scope) don't have the same notion of
      // "relative to the current page" a normal asset URL does. "." here
      // resolves relative to the manifest's own location at build output
      // root, which keeps it working under a sub-path the same way base
      // does for everything else.
      manifest: {
        id: ".",
        name: "EnlaceCraft",
        short_name: "EnlaceCraft",
        description: "A browser-based molecule drawing application, inspired by ChemDraw.",
        start_url: ".",
        scope: ".",
        display: "standalone",
        theme_color: "#1b2027",
        background_color: "#1b2027",
        icons: [
          { src: "pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "pwa-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // Precache the built app shell (JS/CSS/HTML/icons) so the app
        // itself opens offline. PubChem/translation lookups still need a
        // live connection — that's a deliberate, separate runtime-caching
        // policy below, not part of the app shell.
        //
        // The 3D-structure feature (3Dmol.js and the 3D panel) is
        // deliberately excluded from this list via globIgnores below — it's a
        // secondary, optional view most sketching sessions never open, and
        // 3Dmol is large enough that forcing every offline install to carry
        // it would be a bad trade. It is still fetched (and then
        // browser-HTTP-cached) the first time someone opens the 3D panel
        // while online. OpenChemLib is NOT excluded: the molecule-info
        // popover uses it, so the app shell needs it offline.
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff,woff2}"],
        // 3Dmol and the 3D panel are optional and large; they are fetched the
        // first time the 3D view is opened. OpenChemLib is NOT ignored: the
        // molecule-info popover uses it, so the app shell needs it offline.
        globIgnores: ["**/molecule3d-*.js", "**/3dmol-*.js"],
        runtimeCaching: [
          {
            // Compound-by-name/SMILES/autocomplete lookups: prefer a fresh
            // network response (PubChem data doesn't change, but a search
            // should never silently show something stale if it can reach
            // the network), falling back to the last cached answer for the
            // same query when offline — handy for re-opening a compound
            // you already looked up today without a connection.
            urlPattern: /^https:\/\/pubchem\.ncbi\.nlm\.nih\.gov\/rest\//,
            handler: "NetworkFirst",
            options: {
              cacheName: "pubchem-api",
              networkTimeoutSeconds: 8,
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  base: "./",
  build: {
    rollupOptions: {
      output: {
        // 3Dmol.js is only used by the optional 3D panel, which App.tsx
        // lazy-loads. Keep it in its own chunk so it is not fetched (or
        // precached) until someone opens that panel.
        //
        // The panel's own components get a second, stably-named chunk for the
        // same reason. OpenChemLib gets a third: it is genuinely needed at
        // startup (the molecule-info popover and the top bar's NMR/IR
        // prediction both import it eagerly), but it is ~1.2MB and merging it
        // into the entry pushed the entry over Workbox's 2MB precache limit,
        // which failed the whole build.
        //
        // `includeDependenciesRecursively: false` is the load-bearing part.
        // Rolldown otherwise pulls a group's dependencies into it, so the
        // molecule3d group would swallow OpenChemLib and 3Dmol (through
        // embed3d.ts) and put them back on the startup path.
        //
        // The names have to stay predictable - globIgnores matches on them by
        // pattern, not by content hash.
        codeSplitting: {
          groups: [
            {
              name: "3dmol",
              test: /node_modules[\\/]3dmol[\\/]/,
              includeDependenciesRecursively: false,
            },
            {
              // OpenChemLib is ~1.2MB and eagerly needed, so it gets its own
              // chunk: merged into the entry it pushed index over Workbox's
              // 2MB precache limit, which made the PWA build fail. A separate
              // chunk is precached normally and loaded in parallel.
              name: "openchemlib",
              test: /node_modules[\\/]openchemlib[\\/]/,
              includeDependenciesRecursively: false,
            },
            {
              name: "molecule3d",
              test: (id: string) =>
                id.includes(`${path.sep}src${path.sep}components${path.sep}Molecule3D${path.sep}`) &&
                // structureStyle.ts is imported eagerly by the store for the
                // "default 3D style" setting; leaving it in the entry chunk
                // avoids a static entry -> molecule3d edge.
                !id.endsWith(`${path.sep}structureStyle.ts`),
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
});
