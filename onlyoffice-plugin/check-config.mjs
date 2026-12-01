#!/usr/bin/env node
// Validates the ONLYOFFICE plugin before it is zipped.
//
// This exists because an invalid config.json fails in the worst possible way:
// ONLYOFFICE installs the .plugin silently and then shows nothing at all in
// the Plugins tab, with no error in the editor console. The two mistakes that
// caused exactly that here were an invalid variation `type` ("visual" instead
// of "window") and a window plugin with no `buttons`, so there was no OK to
// insert the drawing even if the window did open.
//
// Run from anywhere:
//   node onlyoffice-plugin/check-config.mjs [--built] [--zip <file>]
//
//   --built   also require web/index.html (the bundled app)
//   --zip     also require config.json at the archive root and every file the
//             config points at to be present in the archive
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const wantBuilt = args.includes("--built");
const zipIndex = args.indexOf("--zip");
const zipFile = zipIndex >= 0 ? args[zipIndex + 1] : null;

const errors = [];
const warnings = [];
const fail = (message) => errors.push(message);
const warn = (message) => warnings.push(message);

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    fail(`config.json is not valid JSON: ${error.message}`);
    return null;
  }
}

function exists(rel) {
  return existsSync(path.join(here, rel));
}

const configPath = path.join(here, "config.json");
if (!existsSync(configPath)) {
  fail("config.json is missing");
}

const config = existsSync(configPath) ? readJson(configPath) : null;

if (config) {
  if (typeof config.name !== "string" || !config.name.trim()) fail("`name` must be a non-empty string");
  if (typeof config.version !== "string" || !/^\d+\.\d+/.test(config.version)) fail("`version` must look like \"1.1.0\"");
  if (typeof config.guid !== "string" || !/^asc\.\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/i.test(config.guid)) {
    fail(`\`guid\` must be "asc.{UUID}", got ${JSON.stringify(config.guid)}`);
  }
  if (config.baseUrl === undefined) warn("`baseUrl` is missing; \"\" is the usual value for a locally installed plugin");

  if (!Array.isArray(config.variations) || config.variations.length === 0) {
    fail("`variations` must be a non-empty array");
  } else {
    const VALID_TYPES = new Set(["system", "background", "window", "panel", "panelRight", "unvisible"]);
    config.variations.forEach((variation, index) => {
      const where = `variations[${index}]`;
      const type = variation.type;

      // `type` is the modern field (8.1+). If it is present it must be one of
      // the documented values; an unknown one makes the plugin invisible.
      if (type !== undefined && !VALID_TYPES.has(type)) {
        fail(`${where}.type is ${JSON.stringify(type)}; expected one of ${[...VALID_TYPES].join(", ")}`);
      }

      const wantsWindow = type === "window" || type === "panel" || type === "panelRight" ||
        (!type && variation.isVisual === true && variation.isInsideMode !== true);
      if (wantsWindow) {
        if (!Array.isArray(variation.buttons) || variation.buttons.length === 0) {
          fail(`${where}.buttons is empty; a window/panel plugin needs at least an OK and a Cancel button`);
        } else {
          const texts = variation.buttons.map((b) => String(b && b.text || ""));
          if (!texts.some((t) => /^(ok|accept|insert|save)$/i.test(t))) {
            warn(`${where}.buttons has no obvious primary button (OK/Accept/Insert/Save)`);
          }
          if (!texts.some((t) => /^(cancel|close)$/i.test(t))) {
            warn(`${where}.buttons has no Cancel/Close button`);
          }
        }
      }

      if (typeof variation.url !== "string" || !variation.url) {
        fail(`${where}.url must point at the entry HTML file`);
      } else if (!exists(variation.url)) {
        fail(`${where}.url points at missing file ${variation.url}`);
      }

      if (Array.isArray(variation.icons)) {
        if (variation.icons.length === 0) fail(`${where}.icons is empty`);
        variation.icons.forEach((icon) => {
          if (typeof icon !== "string" || !icon) return fail(`${where}.icons contains a non-string entry`);
          // Smart icon patterns are expanded by ONLYOFFICE; do not try to
          // resolve them here. Explicit paths must exist.
          if (!icon.includes("%") && !exists(icon)) fail(`${where}.icons points at missing file ${icon}`);
        });
      } else if (typeof variation.icons === "string" && !variation.icons.includes("%") && !exists(variation.icons)) {
        fail(`${where}.icons points at missing file ${variation.icons}`);
      } else if (variation.icons === undefined) {
        fail(`${where}.icons is missing; the plugin will have no icon`);
      }

      if (Array.isArray(variation.icons2)) {
        variation.icons2.forEach((style, styleIndex) => {
          for (const [scale, state] of Object.entries(style || {})) {
            if (!state || typeof state !== "object") continue;
            for (const [stateName, icon] of Object.entries(state)) {
              if (typeof icon !== "string") continue;
              if (!icon.includes("%") && !exists(icon)) {
                fail(`${where}.icons2[${styleIndex}].${scale}.${stateName} points at missing file ${icon}`);
              }
            }
          }
        });
      }
    });
  }
}

if (!exists("index.html")) fail("index.html (the plugin entry point) is missing");
if (wantBuilt && !exists("web/index.html")) {
  fail("web/index.html is missing; run ./build.sh (the bundled app must be inside the plugin)");
}

// The archive root is what ONLYOFFICE looks at. A zip that contains a top-level
// `onlyoffice-plugin/` folder installs "successfully" and then shows nothing.
if (zipFile) {
  if (!existsSync(zipFile)) {
    fail(`archive ${zipFile} does not exist`);
  } else {
    let listing;
    try {
      listing = execFileSync("unzip", ["-Z1", zipFile], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
    } catch (error) {
      fail(`could not list ${zipFile}: ${error.message}`);
      listing = [];
    }
    if (listing.length) {
      if (!listing.includes("config.json")) {
        fail(`${zipFile} does not have config.json at its root; re-zip the CONTENTS of the plugin folder`);
      }
      if (!listing.includes("index.html")) fail(`${zipFile} does not have index.html at its root`);
      for (const required of ["web/index.html", "resources/img/icon.png"]) {
        if (!listing.includes(required)) fail(`${zipFile} is missing ${required}`);
      }
    }
  }
}

if (warnings.length) {
  console.warn(`onlyoffice-plugin: ${warnings.length} warning(s)`);
  for (const message of warnings) console.warn(`  - ${message}`);
}
if (errors.length) {
  console.error(`onlyoffice-plugin: ${errors.length} error(s)`);
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}
console.log(`onlyoffice-plugin: config OK${wantBuilt ? " (bundled app present)" : ""}${zipFile ? " (archive root OK)" : ""}`);
