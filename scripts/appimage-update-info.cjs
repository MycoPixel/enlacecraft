// Post-process the Linux AppImage after electron-builder has produced it.
//
// Two things are needed for AppImage users who manage the file with Gear
// Lever (or any AppImageUpdate-compatible tool):
//
//   1. The AppImage must carry `gh-releases-zsync|owner|repo|latest|pattern`
//      in its ELF `.upd_info` section. Gear Lever reads that section when an
//      AppImage is added; without it, the app has no update source and Gear
//      Lever cannot keep its entry in sync after an update.
//   2. The matching `.zsync` file must be published next to the AppImage.
//      Gear Lever uses its `SHA-1` header to detect updates and its `URL`
//      header to download the new image. zsyncmake writes both.
//
// This runs as electron-builder's `artifactBuildCompleted` hook: the AppImage
// exists by then, but `latest-linux.yml` has not been written yet. The hook
// patches the image, rebuilds its embedded block map and overwrites
// `event.updateInfo`, so the manifest electron-builder writes afterwards
// already carries the post-patch sha512/size/blockMapSize. The generated
// `.zsync` is returned from `afterAllArtifactBuild` so `--publish always`
// uploads it too.
//
// `npm run appimage:update-info` runs the same processing against an already
// built AppImage and its existing manifest (useful locally or to repair an
// artifact); it is idempotent.
//
// zsyncmake is only needed for release builds. A local build without it still
// gets the embedded update info, but no `.zsync`; set RELEASE_TAG (as the
// workflow does) to make a missing zsyncmake fatal.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { execFileSync } = require("node:child_process");
const yaml = require("js-yaml");
const { buildBlockMap } = require("app-builder-lib/out/targets/blockmap/blockmap.js");

const REPO = "MycoPixel/enlacecraft";
const UPDATE_INFO = `gh-releases-zsync|${REPO}|latest|EnlaceCraft-*.AppImage.zsync`;
const APPIMAGE_UPDATE_INFO_SECTION = ".upd_info";

function readUInt(buffer, offset, size, littleEndian) {
  if (size === 2) {
    return littleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
  }
  if (size === 4) {
    return littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
  }
  const value = littleEndian ? buffer.readBigUInt64LE(offset) : buffer.readBigUInt64BE(offset);
  return Number(value);
}

/** Locate the reserved ELF `.upd_info` section without touching the squashfs. */
function findUpdateInfoSection(file) {
  const fd = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(64);
    fs.readSync(fd, header, 0, header.length, 0);
    if (header.subarray(0, 4).toString("binary") !== "\x7fELF") {
      throw new Error(`${file} is not an ELF file`);
    }
    if (header[4] !== 2) {
      throw new Error(`${file} is not an ELF64 file`);
    }
    const littleEndian = header[5] === 1;
    const read16 = (buffer, offset) => readUInt(buffer, offset, 2, littleEndian);
    const read32 = (buffer, offset) => readUInt(buffer, offset, 4, littleEndian);
    const read64 = (buffer, offset) => readUInt(buffer, offset, 8, littleEndian);

    const sectionHeadersOffset = read64(header, 40);
    const sectionHeaderSize = read16(header, 58);
    const sectionCount = read16(header, 60);
    const stringTableIndex = read16(header, 62);
    if (!sectionHeadersOffset || !sectionHeaderSize || !sectionCount || stringTableIndex >= sectionCount) {
      throw new Error(`${file} has no usable ELF section table`);
    }

    const readSectionHeader = (index) => {
      const buffer = Buffer.alloc(sectionHeaderSize);
      fs.readSync(fd, buffer, 0, buffer.length, sectionHeadersOffset + index * sectionHeaderSize);
      return buffer;
    };

    const stringTableHeader = readSectionHeader(stringTableIndex);
    const stringTableOffset = read64(stringTableHeader, 24);
    const stringTableSize = read64(stringTableHeader, 32);
    const stringTable = Buffer.alloc(stringTableSize);
    fs.readSync(fd, stringTable, 0, stringTable.length, stringTableOffset);

    for (let index = 0; index < sectionCount; index += 1) {
      const sectionHeader = readSectionHeader(index);
      const nameOffset = read32(sectionHeader, 0);
      let nameEnd = stringTable.indexOf(0, nameOffset);
      if (nameEnd < 0) nameEnd = stringTable.length;
      const name = stringTable.subarray(nameOffset, nameEnd).toString("utf8");
      if (name === APPIMAGE_UPDATE_INFO_SECTION) {
        return {
          offset: read64(sectionHeader, 24),
          size: read64(sectionHeader, 32),
        };
      }
    }
    throw new Error(`${file} has no ${APPIMAGE_UPDATE_INFO_SECTION} section`);
  } finally {
    fs.closeSync(fd);
  }
}

function embedUpdateInfo(file) {
  const section = findUpdateInfoSection(file);
  const bytes = Buffer.from(UPDATE_INFO, "utf8");
  if (bytes.length + 1 > section.size) {
    throw new Error(
      `${APPIMAGE_UPDATE_INFO_SECTION} is ${section.size} bytes but "${UPDATE_INFO}" needs ${bytes.length + 1}`,
    );
  }

  const contents = Buffer.alloc(section.size);
  bytes.copy(contents);
  const fd = fs.openSync(file, "r+");
  try {
    fs.writeSync(fd, contents, 0, contents.length, section.offset);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * electron-builder appends `<deflateRaw(blockmap)> <uint32be length>` to the
 * AppImage. Return the length only when the tail really is a block map; an
 * AppImage built without one must not be truncated by mistake.
 */
function readEmbeddedBlockMapSize(file) {
  const fileSize = fs.statSync(file).size;
  if (fileSize < 5) return 0;

  const fd = fs.openSync(file, "r");
  try {
    const tail = Buffer.alloc(4);
    fs.readSync(fd, tail, 0, tail.length, fileSize - 4);
    const size = tail.readUInt32BE(0);
    // Block maps are a few hundred KB to a few MB. A bogus length means there
    // is no embedded block map (for example a manually supplied AppImage).
    if (size === 0 || size > fileSize - 4 || size > 64 * 1024 * 1024) return 0;

    const compressed = Buffer.alloc(size);
    fs.readSync(fd, compressed, 0, compressed.length, fileSize - 4 - size);
    const parsed = JSON.parse(zlib.inflateRawSync(compressed).toString("utf8"));
    if (!parsed || !Array.isArray(parsed.files)) return 0;
    return size;
  } catch {
    return 0;
  } finally {
    fs.closeSync(fd);
  }
}

function downloadUrl(file) {
  const tag = process.env.RELEASE_TAG;
  const base = tag
    ? `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}`
    : `https://github.com/${REPO}/releases/latest/download`;
  return `${base}/${encodeURIComponent(path.basename(file))}`;
}

function writeZsync(file) {
  const zsyncPath = `${file}.zsync`;
  fs.rmSync(zsyncPath, { force: true });
  try {
    execFileSync("zsyncmake", ["-u", downloadUrl(file), "-o", zsyncPath, file], { stdio: "inherit" });
    return zsyncPath;
  } catch (error) {
    if (error.code === "ENOENT") {
      if (process.env.RELEASE_TAG) {
        throw new Error("zsyncmake is required for a release build (install the zsync package)");
      }
      console.warn("[appimage] zsyncmake not found; skipping .zsync generation");
      return null;
    }
    throw error;
  }
}

function rewriteManifest(manifestPath, appImagePath, info) {
  const manifest = yaml.load(fs.readFileSync(manifestPath, "utf8"));
  if (!manifest || typeof manifest !== "object") {
    throw new Error(`${manifestPath} did not contain a YAML object`);
  }

  const name = path.basename(appImagePath);
  const isAppImage = (entry) => entry && (entry.url === name || String(entry.url || "").endsWith(".AppImage"));
  for (const entry of Array.isArray(manifest.files) ? manifest.files : []) {
    if (!isAppImage(entry)) continue;
    entry.sha512 = info.sha512;
    entry.size = info.size;
    entry.blockMapSize = info.blockMapSize;
  }
  if (isAppImage({ url: manifest.path })) {
    manifest.path = name;
    manifest.sha512 = info.sha512;
  }

  fs.writeFileSync(manifestPath, yaml.dump(manifest, { lineWidth: -1 }), "utf8");
}

async function processAppImage(file, manifestPath) {
  const oldBlockMapSize = readEmbeddedBlockMapSize(file);
  if (oldBlockMapSize > 0) {
    fs.truncateSync(file, fs.statSync(file).size - oldBlockMapSize - 4);
  }

  embedUpdateInfo(file);
  fs.chmodSync(file, 0o755);

  // Rebuild the block map over the modified image. This also returns the final
  // sha512/size that the updater manifest must advertise.
  const info = await buildBlockMap(file, "deflate");
  if (manifestPath) rewriteManifest(manifestPath, file, info);

  const printed = execFileSync(file, ["--appimage-updateinfo"], { encoding: "utf8" }).trim();
  if (printed !== UPDATE_INFO) {
    throw new Error(`embedded update info mismatch: ${JSON.stringify(printed)}`);
  }

  const zsyncPath = writeZsync(file);
  console.log(
    `[appimage] ${path.basename(file)}: update info embedded, block map ${info.blockMapSize} bytes` +
      (zsyncPath ? `, wrote ${path.basename(zsyncPath)}` : ""),
  );
  return { info, zsyncPath };
}

// Artifacts produced by this process, handed to afterAllArtifactBuild so
// `--publish always` uploads the .zsync alongside the AppImage.
const generatedZsync = [];

/**
 * Runs after the AppImage is built but before electron-builder hashes it for
 * latest-linux.yml. Mutating event.updateInfo is what makes the manifest carry
 * the post-patch sha512/size/blockMapSize instead of the pre-patch values.
 */
async function artifactBuildCompleted(event) {
  if (!event.file || !event.file.endsWith(".AppImage")) return;
  const { info, zsyncPath } = await processAppImage(path.resolve(event.file), null);
  event.updateInfo = { ...(event.updateInfo || {}), ...info };
  if (zsyncPath) generatedZsync.push(zsyncPath);
}

function afterAllArtifactBuild() {
  return generatedZsync.splice(0);
}

function findManifest(outDir) {
  for (const name of ["latest-linux.yml", "latest.yml"]) {
    const file = path.join(outDir, name);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/** AppImages referenced by the updater manifest, so old builds in release/ are ignored. */
function appImagesFromManifest(manifestPath) {
  const manifest = yaml.load(fs.readFileSync(manifestPath, "utf8"));
  const urls = [];
  if (Array.isArray(manifest?.files)) {
    for (const entry of manifest.files) {
      if (String(entry?.url || "").endsWith(".AppImage")) urls.push(entry.url);
    }
  }
  if (String(manifest?.path || "").endsWith(".AppImage")) urls.push(manifest.path);
  return [...new Set(urls)].map((url) => path.resolve(path.dirname(manifestPath), url));
}

async function main() {
  const args = process.argv.slice(2);
  let outDir = "release";
  const outDirIndex = args.indexOf("--out-dir");
  if (outDirIndex >= 0 && args[outDirIndex + 1]) outDir = args[outDirIndex + 1];

  const manifestPath = findManifest(outDir);
  if (!manifestPath) {
    console.warn(`[appimage] no latest*.yml in ${outDir}; nothing to do`);
    return;
  }

  const appImages = appImagesFromManifest(manifestPath).filter((file) => fs.existsSync(file));
  if (appImages.length === 0) {
    console.warn(`[appimage] ${manifestPath} does not reference an AppImage; nothing to do`);
    return;
  }

  for (const file of appImages) {
    await processAppImage(file, manifestPath);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  artifactBuildCompleted,
  afterAllArtifactBuild,
  processAppImage,
  embedUpdateInfo,
  UPDATE_INFO,
};
