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
  fs.unlinkSync(apkPath);
  console.log("PVTK browser client assets are ready.");
}
main().catch(err => { console.error(err); process.exit(1); });
