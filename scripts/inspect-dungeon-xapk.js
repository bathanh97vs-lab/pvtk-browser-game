#!/usr/bin/env node
// Cloud-only inspection of the user's uploaded Dungeon Survival XAPK.
// The temporary Dropbox URL is supplied only as a Render environment variable.
// No APK/OBB binaries are copied into the public web directory.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const zlib = require("node:zlib");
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
  return execFileSync("unzip", ["-Z1", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean);
}
function readZipBuffer(file, entry) {
  return execFileSync("unzip", ["-p", file, entry], { maxBuffer: 32 * 1024 * 1024 });
}
function readZipEntry(file, entry) { return readZipBuffer(file, entry).toString("utf8"); }
function summarize(entries) {
  const ext = {};
  for (const name of entries) {
    const base = name.split("/").pop(), match = base.match(/\.([^.]+)$/);
    const key = match ? match[1].toLowerCase() : "[no extension]";
    ext[key] = (ext[key] || 0) + 1;
  }
  return Object.entries(ext).sort((a,b) => b[1]-a[1]).slice(0,50).map(([extension,count]) => ({extension,count}));
}
function countDirs(entries) {
  const counts = {};
  for (const name of entries) {
    const parts = name.split("/"), key = parts.slice(0,Math.min(3,parts.length-1)).join("/");
    if (key) counts[key] = (counts[key] || 0) + 1;
  }
  return Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,120).map(([directory,count])=>({directory,count}));
}
function shapeOf(value) {
  if (Array.isArray(value)) {
    const first=value.find(x=>x&&typeof x==="object");
    return {type:"array",length:value.length,firstObjectKeys:first&&!Array.isArray(first)?Object.keys(first).slice(0,40):[]};
  }
  if (value&&typeof value==="object") {
    const keys=Object.keys(value),arrays={};
    for(const key of keys)if(Array.isArray(value[key]))arrays[key]=value[key].length;
    return {type:"object",keys:keys.slice(0,80),arrayCounts:arrays};
  }
  return {type:typeof value};
}
function printableStrings(buffer) { return buffer.toString("latin1").match(/[\x20-\x7e]{4,}/g)||[]; }
function inspectCCZ(buffer) {
  const result={bytes:buffer.length,magic:buffer.subarray(0,4).toString("ascii"),headerHex:buffer.subarray(0,16).toString("hex")};
  try {
    const plain=zlib.inflateSync(buffer.subarray(16));
    result.inflate="ok";
    result.inflatedBytes=plain.length;
    result.pvrMagicHex=plain.subarray(0,4).toString("hex");
    result.pvrMagicAscii=plain.subarray(0,4).toString("ascii");
    if(plain.length>=52) {
      result.pvr3={
        versionHex:plain.subarray(0,4).toString("hex"),
        pixelFormatLow:plain.readUInt32LE(8),
        pixelFormatHigh:plain.readUInt32LE(12),
        colourSpace:plain.readUInt32LE(16),
        channelType:plain.readUInt32LE(20),
        height:plain.readUInt32LE(24),
        width:plain.readUInt32LE(28),
        depth:plain.readUInt32LE(32),
        surfaces:plain.readUInt32LE(36),
        faces:plain.readUInt32LE(40),
        mipMaps:plain.readUInt32LE(44),
        metadataBytes:plain.readUInt32LE(48)
      };
    }
  } catch(e) { result.inflate="failed: "+String(e.message||e); }
  return result;
}
async function main() {
  console.log("[xapk-inspect] Downloading the uploaded XAPK from Dropbox...");
  const response=await fetch(url,{redirect:"follow"});
  if(!response.ok||!response.body)throw new Error("Dropbox download failed with HTTP "+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(bytes.length<1_000_000)throw new Error("Downloaded XAPK is unexpectedly small.");
  fs.writeFileSync(xapkPath,bytes);
  execFileSync("unzip",["-tq",xapkPath],{stdio:"ignore"});

  const outer=listZip(xapkPath),apkNames=outer.filter(x=>/\.apk$/i.test(x)),obbNames=outer.filter(x=>/\.obb$/i.test(x)),manifestNames=outer.filter(x=>/manifest\.json$/i.test(x));
  const extracted=path.join(workDir,"parts");fs.mkdirSync(extracted);
  for(const entry of [...apkNames,...obbNames,...manifestNames])execFileSync("unzip",["-oq",xapkPath,entry,"-d",extracted],{stdio:"ignore"});

  const apkReports=[];let baseApk=null,baseEntries=[],armApk=null;
  for(const relative of apkNames) {
    const file=path.join(extracted,relative);if(!fs.existsSync(file))continue;
    const entries=listZip(file),assets=entries.filter(x=>x.startsWith("assets/"));
    const textFiles=assets.filter(x=>/\.(json|xml|plist|lua|txt|properties|ini|csv|db|sqlite|cfg|config|js)$/i.test(x));
    const candidates=assets.filter(x=>/(map|role|hero|player|monster|enemy|skill|item|equip|scene|battle|ui|login|config|game|world|stage|level|loading|atlas)/i.test(x));
    const libs=entries.filter(x=>/^lib\//.test(x));
    apkReports.push({name:relative,bytes:fs.statSync(file).size,entryCount:entries.length,assetsCount:assets.length,libraries:libs,assetExtensions:summarize(assets),assetDirectories:countDirs(assets),textFilePaths:textFiles.slice(0,500),gameplayCandidatePaths:candidates.slice(0,500)});
    if(!/^config\./i.test(path.basename(relative))){baseApk=file;baseEntries=entries;}
    if(/config\.arm64_v8a\.apk$/i.test(relative))armApk=file;
  }

  const dataSummaries=[],atlasSummaries=[],csbSamples=[],pvrSamples=[];
  const encryptionProbe={encryptedDataFiles:[],keyFiles:[],nativeMatches:[],nativeSymbols:[],disassembly:[]};
  if(baseApk) {
    for(const entry of baseEntries.filter(x=>/^assets\/data\/.*\.json$/i.test(x))) {
      try {
        const raw=readZipBuffer(baseApk,entry),prefix=raw.subarray(0,12).toString("ascii").replace(/[^\x20-\x7e]/g,".");
        if(prefix.startsWith("XXTEA")){encryptionProbe.encryptedDataFiles.push({path:entry,bytes:raw.length,prefixHex:raw.subarray(0,12).toString("hex")});continue;}
        dataSummaries.push({path:entry,bytes:raw.length,...shapeOf(JSON.parse(raw.toString("utf8")))});
      } catch(error){dataSummaries.push({path:entry,parseError:String(error.message||error)});}
    }
    for(const entry of baseEntries.filter(x=>/(key|encrypt|crypto)/i.test(x)&&!x.endsWith("/")).slice(0,30)) {
      try{const raw=readZipBuffer(baseApk,entry);encryptionProbe.keyFiles.push({path:entry,bytes:raw.length,hex:raw.subarray(0,96).toString("hex"),printable:raw.toString("utf8").replace(/[^\x20-\x7e]/g,".").slice(0,240)});}catch{}
    }
    for(const entry of baseEntries.filter(x=>/\.plist$/i.test(x)&&/(assets\/pack\/(map_|scene_|items|common)|assets\/anim\/(hero|monster|ui))/i.test(x)).slice(0,24)) {
      try{const raw=readZipEntry(baseApk,entry),keys=[...raw.matchAll(/<key>([^<]+)<\/key>/g)].map(m=>m[1]);atlasSummaries.push({path:entry,bytes:Buffer.byteLength(raw),keyCount:keys.length,keySamples:keys.slice(0,24)});}catch{}
    }
    for(const entry of baseEntries.filter(x=>/^assets\/res\/.*\.csb$/i.test(x)).slice(0,20)) {
      try{const data=readZipBuffer(baseApk,entry);csbSamples.push({path:entry,bytes:data.length,headerHex:data.subarray(0,24).toString("hex")});}catch{}
    }
    for(const entry of baseEntries.filter(x=>/\.pvr\.ccz$/i.test(x)&&/(anim\/hero\/alchemist|pack\/map_chengbao|pack\/scene_castle)/i.test(x)).slice(0,8)) {
      try{const data=readZipBuffer(baseApk,entry);pvrSamples.push({path:entry,...inspectCCZ(data)});}catch(e){pvrSamples.push({path:entry,error:String(e.message||e)});}
    }
  }
  if(armApk) {
    const lib=readZipBuffer(armApk,"lib/arm64-v8a/libcocos2dcpp.so"),strings=printableStrings(lib);
    encryptionProbe.nativeMatches=strings.filter(s=>/(xxtea|encrypt|decrypt|dirty\.key|setkey|set_key)/i.test(s)).slice(0,100);
    const libFile=path.join(workDir,"libcocos2dcpp.so");fs.writeFileSync(libFile,lib);
    try{const symbols=execFileSync("readelf",["-Ws",libFile],{encoding:"utf8",maxBuffer:16*1024*1024});encryptionProbe.nativeSymbols=symbols.split(/\r?\n/).filter(s=>/(decryptData|xxtea_decrypt|decryptDynamicKey|encryptKeyAndContent|setPvrEncryptionKey|s_uEncryptionKey)/i.test(s)).slice(0,80);}catch(e){encryptionProbe.nativeSymbols=["readelf unavailable: "+String(e.message||e)];}
    for(const sym of ["_Z11decryptDataPN7cocos2d4DataE","_Z13xxtea_decryptPhjS_jPj","_ZN14NetworkManager17decryptDynamicKeyENSt6__ndk112basic_stringIcNS0_11char_traitsIcEENS0_9allocatorIcEEEE"]) {
      try{const dis=execFileSync("objdump",["-d","-C","--disassemble="+sym,libFile],{encoding:"utf8",maxBuffer:2*1024*1024});encryptionProbe.disassembly.push(dis.split(/\r?\n/).filter(s=>/<|^[0-9a-f]+:/.test(s)).slice(0,100));}
      catch(e){encryptionProbe.disassembly.push(["objdump unavailable or symbol absent: "+String(e.message||e)]);}
    }
  }

  const obbReports=[];
  for(const relative of obbNames){const file=path.join(extracted,relative);if(!fs.existsSync(file))continue;let entries=[];try{entries=listZip(file);}catch{}obbReports.push({name:relative,bytes:fs.statSync(file).size,zipReadable:entries.length>0,entryCount:entries.length,samples:entries.slice(0,200),topExtensions:summarize(entries)});}
  let manifest=null;
  for(const relative of manifestNames){const file=path.join(extracted,relative);if(fs.existsSync(file)){try{manifest=JSON.parse(fs.readFileSync(file,"utf8"));}catch{manifest={parseError:true};}break;}}
  const report={inspectedAt:new Date().toISOString(),source:"Dropbox /dungeon/Dungeon+Survival_2.3.1.1_APKPure.xapk",xapkBytes:bytes.length,archiveIntegrity:"ok",outerEntryCount:outer.length,outerSamples:outer,apkFiles, dataSummaries,atlasSummaries,csbSamples,pvrSamples,encryptionProbe,obbFiles:obbReports,xapkManifest:manifest,note:"Metadata and format inventory only. Original binary assets are not published by this inspection step."};
  fs.mkdirSync(outDir,{recursive:true});fs.writeFileSync(path.join(outDir,"source-inventory.json"),JSON.stringify(report,null,2));
  console.log("[xapk-inspect] FORMAT " + JSON.stringify({pvrSamples,encryptedJsonCount:encryptionProbe.encryptedDataFiles.length,keyFiles:encryptionProbe.keyFiles.map(x=>({path:x.path,bytes:x.bytes,hex:x.hex.slice(0,48),printable:x.printable.slice(0,80)})),nativeSymbols:encryptionProbe.nativeSymbols}));
  console.log("[xapk-inspect] Wrote source-inventory.json; APKs="+apkReports.length+", OBBs="+obbReports.length);
}
main().catch(error=>{console.error("[xapk-inspect] "+(error&&error.message?error.message:String(error)));process.exit(1);}).finally(()=>{try{fs.rmSync(workDir,{recursive:true,force:true});}catch{}});
