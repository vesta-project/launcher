import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const [directory, version, attempt] = process.argv.slice(2);
if (!directory || !version || !attempt) {
  throw new Error("Usage: node scripts/release-manifest.mjs <artifacts> <version> <attempt>");
}

function available(file) {
  const info = statSync(join(directory, file), { throwIfNoEntry: false });
  return info?.isFile() && info.size > 0;
}

function readSignature(file) {
  const contents = readFileSync(join(directory, file), "utf8").trim();
  const envelope = contents.startsWith("untrusted comment:")
    ? contents
    : decodeBase64(contents)?.toString("utf8");
  const lines = envelope?.trim().split(/\r?\n/);
  if (lines?.length !== 4
    || !lines[0].startsWith("untrusted comment: ")
    || !lines[2].startsWith("trusted comment: ")
    || decodeBase64(lines[1])?.length !== 74
    || decodeBase64(lines[3])?.length !== 64) {
    return undefined;
  }
  // Tauri decodes a base64-wrapped minisign document, including both signatures.
  return Buffer.from(lines.join("\n") + "\n", "utf8").toString("base64");
}

function decodeBase64(value) {
  const decoded = Buffer.from(value, "base64");
  return decoded.toString("base64") === value ? decoded : undefined;
}

const prefix = `Vesta_Launcher_${version}`;
const platforms = {};
const base = `https://r2.vestalauncher.com/launcher/releases/${version}/${attempt}`;
const required = {
  "windows-x86_64": [`${prefix}_x64.msi`, `${prefix}_x64.msi.zip`, `${prefix}_x64-setup.exe`],
  "windows-aarch64": [`${prefix}_arm64.msi`, `${prefix}_arm64.msi.zip`, `${prefix}_arm64-setup.exe`],
  "darwin-x86_64": [`${prefix}_x64.app.tar.gz`],
  "darwin-aarch64": [`${prefix}_aarch64.app.tar.gz`],
  "linux-x86_64": [`${prefix}_x86_64.AppImage`],
  "linux-aarch64": [`${prefix}_aarch64.AppImage`],
};

for (const [platform, candidates] of Object.entries(required)) {
  for (const file of candidates) {
    if (!available(file) || !available(file + ".sig")) continue;
    if (platform.startsWith("darwin-") && !available(file.replace(/\.app\.tar\.gz$/, ".dmg"))) continue;
    const signature = readSignature(file + ".sig");
    if (!signature) continue;
    platforms[platform] = { url: `${base}/${file}`, signature };
    break;
  }
  if (!platforms[platform]) throw new Error(`Missing signed ${platform} installer or its companion download`);
}

console.log(JSON.stringify({
  version,
  notes: "Automatic release",
  pub_date: new Date().toISOString(),
  platforms,
}, null, 2));
