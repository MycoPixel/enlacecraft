# EnlaceCraft for ONLYOFFICE

An ONLYOFFICE plugin for the Document, Spreadsheet and Presentation editors
(desktop and server). It puts the whole EnlaceCraft editor inside a plugin
window, stores the drawing in the document as an OLE object (a PNG preview
plus the `.enlacecraft` project JSON as its data), and opens it again on
double-click.

**No server is involved.** The production build of the app is bundled inside
the `.plugin` file and runs from local files, so it works offline.

## Build

```bash
./build.sh
```

That runs `npm run build` at the repository root, copies `dist/` to `web/`,
and writes `EnlaceCraft-ONLYOFFICE.plugin` (a zip) next to this README.

The app's Vite config already uses a relative base (`base: "./"`), which is
what lets it run from `file://` inside the plugin. `build.sh` checks for
that and fails loudly if it ever changes.

## Install

Build the archive first (`./build.sh`). Installing the source folder or a zip
of the source folder will **not** work — ONLYOFFICE needs `config.json` at the
archive root, plus the bundled `web/` app.

1. In ONLYOFFICE: **Plugins → Plugin Manager → My plugins → Install plugin
   manually**, pick `EnlaceCraft-ONLYOFFICE.plugin`.
2. Fully close and reopen ONLYOFFICE (not just the document). A newer build
   replaces an older one the same way.
3. Open a document and go to the **Plugins** tab. EnlaceCraft appears there as
   an icon; click it to draw.

**OK** inserts the drawing; **double-click** a drawing (or right-click → Edit)
to edit it again.

> The plugin does **not** appear under **Insert**. ONLYOFFICE lists custom
> plugins in the **Plugins** tab; the Insert menu is for built-in objects.

### Troubleshooting "installed but no icon"

- **Was the built `.plugin` used?** The archive must contain `config.json` at
  its root. A zip whose first entry is `onlyoffice-plugin/` installs silently
  and shows nothing.
- **Restart ONLYOFFICE completely.** Installing a plugin does not add it to
  documents that are already open.
- **Check the version.** The plugin needs ONLYOFFICE 7.0 or newer. The modern
  `type: "window"` field is used from 8.1; older versions fall back to the
  legacy `isVisual`/`isModal` flags, which the config still carries.
- **Validate the build.** `node check-config.mjs --built` (also run
  automatically by `build.sh`) catches the failures that produce no icon: an
  invalid variation type, missing buttons, missing icon files, or a missing
  `web/index.html`.

## How it works

- `index.html` loads ONLYOFFICE's plugin SDK and the editor iframe
  (`web/index.html?embed&chrome`). `&chrome` keeps EnlaceCraft's own toolbox
  (top bar, tabs, sidebar, rulers and status bar) visible while `?embed` still
  enables the postMessage bridge; without it the plugin window would be a bare
  canvas with only keyboard shortcuts for choosing tools.
- `bridge.js` speaks EnlaceCraft's embedding protocol
  (`src/io/embedBridge.ts`): `{enlacecraft:1, id, op, args}` in,
  `{enlacecraft:1, id, ok, result}` out, plus `ready`/`change`/`selection`
  events. It also forwards ONLYOFFICE's light/dark theme.
- `insert.js` exports the project JSON, an SVG (for the physical size) and a
  3× PNG, then builds the `AddOleObject`/`EditOleObject` parameters.
- `plugin.js` wires init/save/close and remembers the window size.

## Notes

- The plugin wrapper and the bundled editor are both AGPL-3.0-or-later (see
  the repository's `LICENSE`). The wrapper follows the architecture Reactio
  Draw documents for its own ONLYOFFICE integration, but contains no code
  from it.
- The plugin GUID is unique to this project. Do not reuse another editor's
  GUID: ONLYOFFICE would treat the two plugins as the same one.
- `config.json` uses the modern `type: "window"` (ONLYOFFICE 8.1+) and still
  carries the legacy `isVisual`/`isModal` flags for older hosts. It also
  declares the **OK**/**Cancel** window buttons: without them the plugin window
  opens but has no way to insert the drawing.
- The ONLYOFFICE SDK is loaded from `../v1/plugins.js` (desktop layout),
  then `../../v1/plugins.js` (Docs/server layout), then the official CDN. The
  CDN is the only network request the wrapper can make.

## Testing without ONLYOFFICE

`mock/` is a harness that replaces ONLYOFFICE's SDK with a recording fake and
runs the real `bridge.js`, `insert.js` and `plugin.js` against the editor:

```bash
cd onlyoffice-plugin
python3 -m http.server 8099
# open http://localhost:8099/mock/harness.html
```

It checks that a new drawing becomes `AddOleObject` with a PNG preview, the
project JSON and a size that keeps the picture's proportions and fits a
170 mm text column; that reopening the object calls `EditOleObject` with the
same data; and that Cancel inserts nothing. The log under the results lists
every call the wrapper made. Point the editor URL at a dev server
(`http://localhost:5173/?embed&chrome`) to test against source instead of
`web/`.
