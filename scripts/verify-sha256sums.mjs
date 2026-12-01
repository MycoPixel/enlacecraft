// Verifies a sha256sums file against the files next to it.
//
// The installers workflow downloads only one platform's backend archives from
// the "backends" release, then needs to know they arrived intact. GNU
// sha256sum exists on Linux and inside Git Bash on Windows, but relying on a
// shell utility here would make the check subtly different on the two
// runners; Node is already installed on both.
//
// Usage:
//     node scripts/verify-sha256sums.mjs <SHA256SUMS-file> <directory>
//
// Accepts the standard `hash  name` and `hash *name` (binary mode) formats.
// Every listed file must exist and match: these are per-platform checksum
// files, and the workflow downloads every archive they list. A missing file is
// a failure, not a skip.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [sumsFile, directory] = process.argv.slice(2);
if (!sumsFile || !directory) {
  console.error("usage: node scripts/verify-sha256sums.mjs <SHA256SUMS> <directory>");
  process.exit(2);
}

const text = fs.readFileSync(sumsFile, "utf8");
const entries = [];
for (const raw of text.split(/\r?\n/)) {
  const line = raw.trim();
  if (!line) continue;
  const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line);
  if (!match) {
    console.error(`malformed checksum line: ${raw}`);
    process.exit(2);
  }
  entries.push({ expected: match[1].toLowerCase(), name: match[2] });
}

if (entries.length === 0) {
  console.error(`no checksums found in ${sumsFile}`);
  process.exit(2);
}

let verified = 0;
const problems = [];
for (const { expected, name } of entries) {
  const file = path.join(directory, name);
  if (!fs.existsSync(file)) {
    problems.push(`${name}: missing`);
    continue;
  }
  const actual = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  if (actual !== expected) {
    problems.push(`${name}: checksum mismatch (expected ${expected}, got ${actual})`);
    continue;
  }
  verified++;
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`ERROR: ${problem}`);
  process.exit(1);
}
console.log(`verified ${verified} file(s) against ${path.basename(sumsFile)}`);
