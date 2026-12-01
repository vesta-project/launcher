import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const appRoot = join(import.meta.dir, "..", "apps", "desktop-solid");
const configFile = join(appRoot, "src-tauri", "tauri.conf.json");
const packageFile = join(appRoot, "package.json");
const manifestFile = join(appRoot, "src-tauri", "Cargo.toml");
const lockFile = join(appRoot, "src-tauri", "Cargo.lock");

function parseVersion(version: string) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta)\.([1-9]\d*))?$/.exec(version);
  if (!match) throw new Error(`Invalid release version: ${version}`);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    channel: match[4] as "alpha" | "beta" | undefined,
    number: match[5] ? Number(match[5]) : 0,
  };
}

function msiVersion(version: ReturnType<typeof parseVersion>) {
  const { major, minor, patch, channel, number } = version;
  // Windows Installer compares three fields. Reserve the last three digits of
  // the build field for prereleases and final releases of the same patch.
  const build = patch * 1000 + (channel === "alpha" ? number : channel === "beta" ? 500 + number : 999);
  if (major > 255 || minor > 255 || build > 65535 || number > 399) {
    throw new Error("The release version exceeds the supported MSI version range");
  }
  return { value: `${major}.${minor}.${build}`, order: (major * 256 + minor) * 65536 + build };
}

function bump(current: string, action: string) {
  const { major, minor, patch, channel, number } = parseVersion(current);
  switch (action) {
    case "major": return `${major + 1}.0.0`;
    case "minor": return `${major}.${minor + 1}.0`;
    case "patch": return `${major}.${minor}.${patch + 1}`;
    case "alpha":
    case "beta": {
      const nextPatch = !channel || (channel === "beta" && action === "alpha") ? patch + 1 : patch;
      return `${major}.${minor}.${nextPatch}-${action}.${channel === action ? number + 1 : 1}`;
    }
    default: return action;
  }
}

function cargoVersion(text: string, pattern: RegExp, current: string, next: string, file: string) {
  const matches = [...text.matchAll(pattern)];
  if (matches.length !== 1 || matches[0][2] !== current) {
    throw new Error(`Expected exactly one matching rewrite version in ${file}`);
  }
  return text.replace(pattern, (_match, prefix, _version, suffix) => prefix + next + suffix);
}

function run() {
  const [action, ...extra] = process.argv.slice(2);
  if (!action || extra.length) throw new Error("Usage: bun scripts/bump-version.ts <version|major|minor|patch|alpha|beta>");

  const originalConfig = readFileSync(configFile, "utf8");
  const originalPackage = readFileSync(packageFile, "utf8");
  const originalManifest = readFileSync(manifestFile, "utf8");
  const originalLock = readFileSync(lockFile, "utf8");
  const config = JSON.parse(originalConfig);
  const app = JSON.parse(originalPackage);
  const wix = config.bundle?.windows?.wix;
  const current = config.version;
  if (typeof current !== "string" || app.version !== current || typeof wix?.version !== "string") {
    throw new Error("The rewrite package, Tauri version, or WiX version is missing or inconsistent");
  }

  const next = bump(current, action);
  const currentMsi = msiVersion(parseVersion(current));
  if (wix.version !== currentMsi.value) {
    throw new Error("The WiX version does not match the current rewrite version");
  }
  const msi = msiVersion(parseVersion(next));
  if (msi.order <= currentMsi.order) {
    throw new Error("The new release version must be higher than the current version");
  }

  config.version = next;
  wix.version = msi.value;
  app.version = next;
  const manifestPattern = /(\[package\]\r?\nname = "vesta-launcher-rewrite"\r?\nversion = ")([^"]+)(")/g;
  const lockPattern = /(\[\[package\]\]\r?\nname = "vesta-launcher-rewrite"\r?\nversion = ")([^"]+)(")/g;
  const updates = [
    [configFile, originalConfig, JSON.stringify(config, null, 2) + "\n"],
    [packageFile, originalPackage, JSON.stringify(app, null, 2) + "\n"],
    [manifestFile, originalManifest, cargoVersion(originalManifest, manifestPattern, current, next, manifestFile)],
    [lockFile, originalLock, cargoVersion(originalLock, lockPattern, current, next, lockFile)],
  ];

  const attempted: typeof updates = [];
  try {
    for (const update of updates) {
      attempted.push(update);
      writeFileSync(update[0], update[2]);
    }
  } catch (error) {
    const failures = [error];
    for (const [file, original] of attempted.reverse()) {
      try {
        writeFileSync(file, original);
      } catch (restoreError) {
        failures.push(restoreError);
      }
    }
    throw new Error(failures.map(String).join("\n"));
  }
  console.log(`Updated rewrite to ${next} (MSI ${msi.value})`);
}

try {
  run();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
