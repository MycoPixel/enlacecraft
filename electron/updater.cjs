// Wraps electron-updater's autoUpdater with the same lightweight
// status-object pattern as server.cjs/structure3d_server.cjs, so the
// renderer can show its own "checking / downloading / ready to
// restart" UI instead of relying on electron-updater's default native
// OS notification (checkForUpdatesAndNotify()).
//
// Only active in a packaged build (app.isPackaged === true) - there's
// no app-update.yml to read outside a real electron-builder build
// (electron-builder generates it from the "publish" config in
// package.json at build time), and autoUpdater throws if you call it
// without one.
const fs = require("node:fs");
const path = require("node:path");
const { app } = require("electron");
const { autoUpdater } = require("electron-updater");

// Download automatically once an update is found (small, low-friction
// background work) but do NOT auto-install the moment it's ready.
// This app already has a careful unsaved-changes flow for closing the
// window (see main.cjs's will-prevent-unload handler) - silently
// restarting mid-edit would blow right past that. Instead: install is
// either triggered explicitly by the user (quitAndInstall(), wired to
// a "restart to update" prompt in the renderer) or happens naturally
// the next time they quit on their own, via autoInstallOnAppQuit.
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
// Never install an older or pre-release build over a stable one, even if a
// release feed is tampered with or mis-tagged. (These are the defaults;
// spelled out so a future edit has to change them on purpose.)
autoUpdater.allowDowngrade = false;
autoUpdater.allowPrerelease = false;

const status = {
  state: "idle", // "idle" | "checking" | "downloading" | "downloaded" | "not-available" | "error"
  version: null,
  percent: null,
  error: null,
};

function getStatus() {
  return { ...status };
}

// electron-updater replaces a versioned AppImage with the *new* versioned file
// name and deletes the old one (AppImageUpdater.doInstall). That breaks the
// desktop entry Gear Lever created for the old path, so Gear Lever loses the
// app after an in-app update. Renaming the downloaded file to the current
// AppImage's basename makes electron-updater overwrite the existing file in
// place instead, keeping both the path and Gear Lever's per-path config.
//
// `_file` is electron-updater's private backing field for the installerPath
// getter. There is no public setter, so guard the whole thing and fall back to
// electron-updater's normal behaviour if its internals ever change.
function keepAppImageFilename() {
  if (process.platform !== "linux" || !process.env.APPIMAGE) return;

  const helper = autoUpdater.downloadedUpdateHelper;
  const downloaded = helper && helper.file;
  if (!downloaded) return;

  const desiredName = path.basename(process.env.APPIMAGE);
  if (path.basename(downloaded) === desiredName) return;

  const target = path.join(path.dirname(downloaded), desiredName);
  try {
    fs.rmSync(target, { force: true });
    try {
      fs.renameSync(downloaded, target);
    } catch (error) {
      if (error.code !== "EXDEV") throw error;
      fs.copyFileSync(downloaded, target);
      fs.rmSync(downloaded, { force: true });
    }
    helper._file = target;
    console.log(`[updater] Preserving AppImage filename ${desiredName} so desktop entries survive the update.`);
  } catch (error) {
    console.warn("[updater] Could not preserve the AppImage filename:", error);
  }
}

function init() {
  if (!app.isPackaged) {
    console.log("[updater] Skipping - not a packaged build (no app-update.yml to read).");
    return;
  }

  autoUpdater.on("checking-for-update", () => {
    status.state = "checking";
    console.log("[updater] Checking for update...");
  });

  autoUpdater.on("update-available", (info) => {
    // autoDownload=true means the download starts immediately after
    // this fires - "downloading" is the more useful state for the UI
    // to show than a momentary "available".
    status.state = "downloading";
    status.version = info.version;
    status.percent = 0;
    console.log(`[updater] Update available: ${info.version} - downloading.`);
  });

  autoUpdater.on("update-not-available", () => {
    status.state = "not-available";
    console.log("[updater] Already on the latest version.");
  });

  autoUpdater.on("download-progress", (progress) => {
    status.percent = Math.round(progress.percent);
  });

  autoUpdater.on("update-downloaded", (info) => {
    keepAppImageFilename();
    status.state = "downloaded";
    status.version = info.version;
    status.percent = 100;
    console.log(`[updater] Update ${info.version} downloaded - ready to install.`);
  });

  autoUpdater.on("error", (error) => {
    status.state = "error";
    status.error = String(error);
    console.error("[updater] Error:", error);
  });

  autoUpdater.checkForUpdates().catch((error) => {
    // checkForUpdates() already emits 'error' above for most failure
    // modes, but a launch-time network failure (e.g. opened offline)
    // can reject this promise too - catching here just stops that
    // becoming an unhandled rejection. Missing one check isn't worth
    // surfacing to the user; the next launch tries again.
    console.error("[updater] checkForUpdates() rejected:", error);
  });
}

// Only proceeds if an update has actually finished downloading -
// calling electron-updater's quitAndInstall() with nothing downloaded
// yet is a no-op at best and a confusing error at worst, so the
// renderer's "restart to update" prompt should only appear once
// status.state === "downloaded" anyway, but this guards the IPC call
// itself too.
function quitAndInstall() {
  if (status.state !== "downloaded") return false;
  autoUpdater.quitAndInstall();
  return true;
}

module.exports = { init, getStatus, quitAndInstall };
