#!/usr/bin/env node
// Cloud-only inspection of the user's uploaded Dungeon Survival XAPK.
// The temporary Dropbox URL is supplied only as a Render environment variable.
// No APK/OBB binaries are copied into the public web directory.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

const url = process.env.DUNGEON_XAPK_URL;
if (!url) {
  console.log("[xapk-inspect] DUNGEON_XAPK_URL is not set; skipping source inspection.");
  process.exit(0);
}
const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "dungeon-survival", "public");
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "dungeon-xapk-"));
const xapkPath = path.join(workDir, "source.xapk");

function listZip(file) {
  return execFileSync("unzip", ["-Z1", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split(/\r?\n/).filter(Boolean);
}
function summarize(entries) {
  const ext = {};
  for (const name of entries) {
    const base = name.split("/").pop();
    const match = base.match(/\.([^.]+)$/);
    const key = match ? match[1].toLowerCase() : "[no extension]";
    ext[key] = (ext[key] || 0) + 1;
  }
  return Object.entries(ext).sort((a,b) => b[1]-a[1]).slice(0,50)
    .map(([extension,count]) => ({ extension, count }));
}
function countDirs(entries) {
  const counts = {};
  for (const name of entries) {
    const parts = name.split("/");
    const key = parts.slice(0, Math.min(3, parts.length - 1)).join("/");
    if (key) counts[key] = (counts[key] || 0) + 1;
  }
  return Object.entries(counts).sort((a,b) => b[1]-a[1])
    .slice(0,120).map(([directory,count]) => ({directory,count}));
}
async function main() {
  console.log("[xapk-inspect] Downloading the uploaded XAPK from Dropbox...");
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error("Dropbox download failed with HTTP " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 1_000_000) throw new Error("Downloaded XAPK is unexpectedly small.");
  fs.writeFileSync(xapkPath, bytes);
  execFileSync("unzip", ["-tq", xapkPath], { stdio: "ignore" });

  const outer = listZip(xapkPath);
  const apkNames = outer.filter(x => /\.apk$/i.test(x));
  const obbNames = outer.filter(x => /\.obb$/i.test(x));
  const manifestNames = outer.filter(x => /manifest\.json$/i.test(x));
  const extracted = path.join(workDir, "parts");
  fs.mkdirSync(extracted);
  for (const entry of [...apkNames, ...obbNames, ...manifestNames]) {
    execFileSync("unzip", ["-oq", xapkPath, entry, "-d", extracted], { stdio: "ignore" });
  }

  const apkReports = [];
  for (const relative of apkNames) {
    const file = path.join(extracted, relative);
    if (!fs.existsSync(file)) continue;
    const entries = listZip(file);
    const assets = entries.filter(x => x.startsWith("assets/"));
    const textFiles = assets.filter(x => /\.(json|xml|plist|lua|txt|properties|ini|csv|db|sqlite|cfg|config|js)$/i.test(x));
    const candidates = assets.filter(x => /(map|role|hero|player|monster|enemy|skill|item|equip|scene|battle|ui|login|config|game|world|stage|level|loading|atlas)/i.test(x));
    const libs = entries.filter(x => /^lib\//.test(x));
    apkReports.push({
      name: relative,
      bytes: fs.statSync(file).size,
      entryCount: entries.length,
      manifestPresent: entries.includes("AndroidManifest.xml"),
      assetsCount: assets.length,
      libraries: libs,
      assetExtensions: summarize(assets),
      assetDirectories: countDirs(assets),
      textFilePaths: textFiles.slice(0,500),
      gameplayCandidatePaths: candidates.slice(0,500)
    });
  }

  const obbReports = [];
  for (const relative of obbNames) {
    const file = path.join(extracted, relative);
    if (!fs.existsSync(file)) continue;
    let entries = [];
    try { entries = listZip(file); } catch {}
    obbReports.push({ name: relative, bytes: fs.statSync(file).size, zipReadable: entries.length > 0, entryCount: entries.length, samples: entries.slice(0,200), topExtensions: summarize(entries) });
  }

  let manifest = null;
  for (const relative of manifestNames) {
    const file = path.join(extracted, relative);
    if (fs.existsSync(file)) {
      try { manifest = JSON.parse(fs.readFileSync(file, "utf8")); } catch { manifest = { parseError: true }; }
      break;
    }
  }
  const report = {
    inspectedAt: new Date().toISOString(),
    source: "Dropbox /dungeon/Dungeon+Survival_2.3.1.1_APKPure.xapk",
    xapkBytes: bytes.length,
    archiveIntegrity: "ok",
    outerEntryCount: outer.length,
    outerSamples: outer,
    apkFiles: apkReports,
    obbFiles: obbReports,
    xapkManifest: manifest,
    note: "Inventory only. Original binary assets are not published by this inspection step."
  };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "source-inventory.json"), JSON.stringify(report, null, 2));
  console.log("[xapk-inspect] REPORT " + JSON.stringify({
    xapkBytes: report.xapkBytes,
    xapkManifest: report.xapkManifest,
    apkFiles: report.apkFiles.map(a => ({
      name:a.name, bytes:a.bytes, entryCount:a.entryCount, assetsCount:a.assetsCount,
      libraries:a.libraries, assetExtensions:a.assetExtensions,
      assetDirectories:a.assetDirectories, textFilePaths:a.textFilePaths,
      gameplayCandidatePaths:a.gameplayCandidatePaths
    })),
    obbFiles: report.obbFiles
  }));
  console.log("[xapk-inspect] Wrote source-inventory.json; APKs=" + apkReports.length + ", OBBs=" + obbReports.length);
}
main().catch(error => {
  console.error("[xapk-inspect] " + (error && error.message ? error.message : String(error)));
  process.exit(1);
}).finally(() => {
  try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
});
