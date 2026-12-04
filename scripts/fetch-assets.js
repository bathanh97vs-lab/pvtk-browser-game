// Downloads the user's public Dropbox APK during the Render build and extracts only the browser client.
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const shareUrl = "https://www.dropbox.com/scl/fi/gqbhzdjmd3skz214ptq8d/PVTK_Offline.apk?rlkey=3zcbdx2s9h3nvhrp5jzy5fbyu&dl=1";
const apkPath = "/tmp/PVTK_Offline.apk";

async function main() {
  console.log("Downloading PVTK APK from the user's Dropbox share...");
  const response = await fetch(shareUrl, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Dropbox download failed: HTTP ${response.status}`);
  }
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html")) {
    throw new Error("Dropbox returned an HTML page instead of the APK file.");
  }
  const file = fs.createWriteStream(apkPath);
  await new Promise((resolve, reject) => {
    response.body.pipeTo(new WritableStream({
      write(chunk) { return new Promise((res, rej) => file.write(Buffer.from(chunk), err => err ? rej(err) : res())); },
      close() { file.end(resolve); },
      abort(err) { file.destroy(err); reject(err); }
    })).catch(reject);
  });
  const stat = fs.statSync(apkPath);
  if (stat.size < 300_000_000) {
    throw new Error(`Downloaded APK is unexpectedly small: ${stat.size} bytes`);
  }
  console.log(`Downloaded ${stat.size} bytes. Verifying archive...`);
  const test = spawnSync("unzip", ["-tq", apkPath], { stdio: "inherit" });
  if (test.status !== 0) throw new Error("APK ZIP integrity check failed.");
  fs.mkdirSync("assets", { recursive: true });
  const extract = spawnSync("unzip", ["-oq", apkPath, "assets/www/*", "-d", "."], { stdio: "inherit" });
  if (extract.status !== 0) throw new Error("Could not extract assets/www from APK.");
  if (!fs.existsSync("assets/www/client/standalone.html")) {
    throw new Error("Expected browser client assets/www/client/standalone.html were not found.");
  }
  // Temporary source inspection: locate the real offline menu and inventory handlers.
  const root = "assets/www";
  const terms = /inventory|backpack|bag|item|goods|prop|offline|addItem|addGoods|背包|物品|道具|仓库|添加|离线/gi;
  const found = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = require("node:path").join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.js$/i.test(ent.name)) {
        const st = fs.statSync(full);
        if (st.size > 20_000_000) continue;
        const src = fs.readFileSync(full, "utf8");
        const hits = [...src.matchAll(terms)].slice(0, 80).map(m => m[0].toLowerCase());
        if (hits.length) found.push({ full, hits: [...new Set(hits)].slice(0, 18), size: st.size });
      }
    }
  }
  walk(root);
  found.sort((a,b) => b.hits.length-a.hits.length);
  const inspectFiles = [
    "assets/www/web/offline.js",
    "assets/www/analysis/modules/0010.js",
    "assets/www/analysis/modules/0018.js",
    "assets/www/analysis/modules/0019.js",
    "assets/www/analysis/modules/0067.js",
    "assets/www/analysis/modules/1168.js"
  ];
  for (const file of inspectFiles) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8");
    const re = /背包|物品|道具|仓库|添加|addItem|addGoods|addProp|goods|bag|inventory|offline/gi;
    const snippets = [];
    for (const m of src.matchAll(re)) {
      const start = Math.max(0, m.index - 260);
      const end = Math.min(src.length, m.index + 520);
      snippets.push({ term: m[0], at: m.index, text: src.slice(start, end) });
      if (snippets.length >= 24) break;
    }
    console.log("PVTK_SOURCE_CONTEXT", file, JSON.stringify(snippets));
  }
  console.log("PVTK_INSPECT_JS_CANDIDATES", JSON.stringify(found.slice(0, 35)));
  fs.unlinkSync(apkPath);
  console.log("PVTK browser client assets are ready.");
}
main().catch(err => { console.error(err); process.exit(1); });
