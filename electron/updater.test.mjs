// Drives the real electron/updater.cjs against a fake electron-updater so the
// Linux filename-preservation path is tested without Electron or a real
// AppImage. This matters because electron-updater renames a versioned AppImage
// to the new version and deletes the old one; that breaks Gear Lever's desktop
// entry unless the downloaded file is renamed back to the current basename.
import { afterEach, describe, expect, test } from "vitest";
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const req = createRequire(import.meta.url);
const Module = req("node:module");
const electronDir = path.dirname(fileURLToPath(import.meta.url));
const tempDirs = [];
const previousAppImages = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  for (const previous of previousAppImages.splice(0)) {
    if (previous === undefined) delete process.env.APPIMAGE;
    else process.env.APPIMAGE = previous;
  }
});

function loadUpdater({ downloadedName, helper = true }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "enlacecraft-updater-"));
  tempDirs.push(dir);

  const current = path.join(dir, "enlacecraft.appimage");
  fs.writeFileSync(current, "old");
  const downloaded = path.join(dir, downloadedName);
  fs.writeFileSync(downloaded, "new");

  const autoUpdater = Object.assign(new EventEmitter(), {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowDowngrade: true,
    allowPrerelease: true,
    downloadedUpdateHelper: helper
      ? {
          _file: downloaded,
          get file() {
            return this._file;
          },
        }
      : null,
    checkForUpdates: async () => {},
    quitAndInstall: () => {},
  });
  const electron = { app: { isPackaged: true } };

  const origLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "electron") return electron;
    if (request === "electron-updater") return { autoUpdater };
    return origLoad.call(this, request, ...rest);
  };
  for (const key of Object.keys(req.cache)) {
    if (key.startsWith(electronDir)) delete req.cache[key];
  }
  previousAppImages.push(process.env.APPIMAGE);
  process.env.APPIMAGE = current;
  try {
    const updater = req("./updater.cjs");
    updater.init();
    return { updater, autoUpdater, current, downloaded };
  } finally {
    Module._load = origLoad;
  }
}

describe("AppImage filename preservation", () => {
  test("renames the downloaded versioned file to the installed basename", () => {
    const { updater, autoUpdater, current, downloaded } = loadUpdater({
      downloadedName: "EnlaceCraft-2.0.0.AppImage",
    });

    autoUpdater.emit("update-downloaded", { version: "2.0.0" });

    expect(fs.existsSync(downloaded)).toBe(false);
    expect(fs.readFileSync(current, "utf8")).toBe("new");
    expect(autoUpdater.downloadedUpdateHelper.file).toBe(current);
    expect(updater.getStatus()).toMatchObject({ state: "downloaded", version: "2.0.0" });
  });

  test("does not touch a downloaded file that already has the installed basename", () => {
    const { updater, autoUpdater, current, downloaded } = loadUpdater({
      downloadedName: "enlacecraft.appimage",
    });

    autoUpdater.emit("update-downloaded", { version: "2.0.0" });

    expect(downloaded).toBe(current);
    expect(fs.readFileSync(current, "utf8")).toBe("new");
    expect(autoUpdater.downloadedUpdateHelper.file).toBe(current);
    expect(updater.getStatus()).toMatchObject({ state: "downloaded", version: "2.0.0" });
  });

  test("still records the download when electron-updater exposes no helper", () => {
    const { updater, autoUpdater } = loadUpdater({
      downloadedName: "EnlaceCraft-2.0.0.AppImage",
      helper: false,
    });

    expect(() => autoUpdater.emit("update-downloaded", { version: "2.0.0" })).not.toThrow();
    expect(updater.getStatus()).toMatchObject({ state: "downloaded", version: "2.0.0" });
  });
});
