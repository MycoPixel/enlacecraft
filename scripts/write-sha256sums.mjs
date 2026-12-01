// Writes a sha256sums file for the regular files in a directory.
//
// Kept in Node rather than `sha256sum` so the two workflows (Linux and
// Windows) produce byte-identical checksum files. The installer workflow
// verifies them with verify-sha256sums.mjs.
//
// Usage:
//     node scripts/write-sha256sums.mjs <directory> <output-file>
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [directory, outputFile] = process.argv.slice(2);
if (!directory || !outputFile) {
  console.error("usage: node scripts/write-sha256sums.mjs <directory> <output-file>");
  process.exit(2);
}

const names = fs
  .readdirSync(directory, { withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name)
  .sort();

if (names.length === 0) {
  console.error(`no files in ${directory}`);
  process.exit(1);
}

const lines = names.map((name) => {
  const hash = createHash("sha256").update(fs.readFileSync(path.join(directory, name))).digest("hex");
  return `${hash}  ${name}`;
});

fs.writeFileSync(outputFile, `${lines.join("\n")}\n`);
console.log(`wrote ${names.length} checksum(s) to ${outputFile}`);
