#!/usr/bin/env node
// Cloud-only XAPK metadata inspection. No original binary assets are published.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),zlib=require("node:zlib");
const {execFileSync}=require("node:child_process");
const url=process.env.DUNGEON_XAPK_URL;
if(!url){console.log("[xapk-inspect] DUNGEON_XAPK_URL is not set; skipping.");process.exit(0);}
const root=path.resolve(__dirname,".."),outDir=path.join(root,"dungeon-survival","public"),work=fs.mkdtempSync(path.join(os.tmpdir(),"dungeon-xapk-")),xapk=path.join(work,"source.xapk");
const list=f=>execFileSync("unzip",["-Z1",f],{encoding:"utf8",maxBuffer:64*1024*1024}).split(/\r?\n/).filter(Boolean);
const read=(f,n)=>execFileSync("unzip",["-p",f,n],{maxBuffer:32*1024*1024});
const extCount=a=>{const m={};for(const n of a){const b=n.split("/").pop(),e=(b.match(/\.([^.]+)$/)||[])[1]||"[none]";m[e]=(m[e]||0)+1;}return Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,40).map(([extension,count])=>({extension,count}));};
function inspectTexture(b){
 const r={bytes:b.length,containerMagic:b.subarray(0,4).toString("hex")};let p=null;
 try{if(b[0]===0x1f&&b[1]===0x8b){r.container="gzip";p=zlib.gunzipSync(b);}else if(b.subarray(0,4).toString("ascii")==="CCZ!"){r.container="CCZ";p=zlib.inflateSync(b.subarray(16));}else{r.container="unknown";}}
 catch(e){r.decompressError=String(e.message||e);}
 if(p){r.decompressedBytes=p.length;r.pvrMagicHex=p.subarray(0,4).toString("hex");r.pvrMagicAscii=p.subarray(0,4).toString("ascii");if(p.length>=52)r.pvrHeader={versionHex:p.subarray(0,4).toString("hex"),flags:p.readUInt32LE(4),pixelFormatLow:p.readUInt32LE(8),pixelFormatHigh:p.readUInt32LE(12),colourSpace:p.readUInt32LE(16),channelType:p.readUInt32LE(20),height:p.readUInt32LE(24),width:p.readUInt32LE(28),depth:p.readUInt32LE(32),surfaces:p.readUInt32LE(36),faces:p.readUInt32LE(40),mipMaps:p.readUInt32LE(44),metadataBytes:p.readUInt32LE(48)};}
 return r;
}
async function main(){
 console.log("[xapk-inspect] Downloading XAPK...");
 const res=await fetch(url);if(!res.ok)throw new Error("Dropbox HTTP "+res.status);const buf=Buffer.from(await res.arrayBuffer());if(buf.length<1000000)throw new Error("XAPK unexpectedly small");fs.writeFileSync(xapk,buf);execFileSync("unzip",["-tq",xapk],{stdio:"ignore"});
 const outer=list(xapk),apks=outer.filter(x=>/\.apk$/i.test(x)),obbs=outer.filter(x=>/\.obb$/i.test(x)),manifests=outer.filter(x=>/manifest\.json$/i.test(x)),parts=path.join(work,"parts");fs.mkdirSync(parts);
 for(const n of [...apks,...obbs,...manifests])execFileSync("unzip",["-oq",xapk,n,"-d",parts],{stdio:"ignore"});
 let base=null,baseEntries=[],arm=null;const apkReports=[];
 for(const n of apks){const f=path.join(parts,n);if(!fs.existsSync(f))continue;const es=list(f),assets=es.filter(x=>x.startsWith("assets/")),libs=es.filter(x=>/^lib\//.test(x));apkReports.push({name:n,bytes:fs.statSync(f).size,entryCount:es.length,assetsCount:assets.length,libraries:libs,extensions:extCount(assets)});if(!/^config\./i.test(path.basename(n))){base=f;baseEntries=es;}if(/config\.arm64_v8a\.apk$/i.test(n))arm=f;}
 const encrypted=[],keyFiles=[],pvrSamples=[],plistSamples=[],dataFiles=[];
 if(base){
  for(const n of baseEntries.filter(x=>/^assets\/data\/.*\.json$/i.test(x))){const b=read(base,n);if(b.subarray(0,5).toString("ascii")==="XXTEA")encrypted.push({path:n,bytes:b.length});else dataFiles.push({path:n,bytes:b.length});}
  for(const n of baseEntries.filter(x=>/(key|encrypt|crypto)/i.test(x)&&!x.endsWith("/")).slice(0,20)){const b=read(base,n);keyFiles.push({path:n,bytes:b.length,firstBytesHex:b.subarray(0,48).toString("hex"),preview:b.toString("utf8").replace(/[^\x20-\x7e]/g,".").slice(0,100)});}
  for(const n of baseEntries.filter(x=>/\.pvr\.ccz$/i.test(x)&&/(anim\/hero\/alchemist|pack\/map_chengbao|pack\/scene_castle)/i.test(x)).slice(0,8))pvrSamples.push({path:n,...inspectTexture(read(base,n))});
  for(const n of baseEntries.filter(x=>/\.plist$/i.test(x)&&/(anim\/hero\/alchemist|pack\/map_chengbao|pack\/scene_castle)/i.test(x)).slice(0,8)){const s=read(base,n).toString("utf8"),keys=[...s.matchAll(/<key>([^<]+)<\/key>/g)].map(x=>x[1]);plistSamples.push({path:n,bytes:Buffer.byteLength(s),frameKeyCount:keys.length,frameNames:keys.filter(x=>/\.png$/i.test(x)).slice(0,25)});}
 }
 let manifest=null;for(const n of manifests){const f=path.join(parts,n);if(fs.existsSync(f)){try{manifest=JSON.parse(fs.readFileSync(f,"utf8"));}catch{}break;}}
 const native=[];if(arm){const lib=read(arm,"lib/arm64-v8a/libcocos2dcpp.so"),str=lib.toString("latin1").match(/[\x20-\x7e]{4,}/g)||[];native.push(...str.filter(s=>/(xxtea|decryptData|decryptDynamicKey|encryptKeyAndContent|setPvrEncryptionKey)/i.test(s)).slice(0,50));}
 const report={inspectedAt:new Date().toISOString(),source:"Dropbox /dungeon/Dungeon+Survival_2.3.1.1_APKPure.xapk",xapkBytes:buf.length,archiveIntegrity:"ok",outerFiles:outer,manifest,apkReports,encryptedJsonFiles:encrypted,plainJsonFiles:dataFiles,keyFiles,pvrSamples,plistSamples,nativeSymbols:native,obbFiles:obbs};
 fs.mkdirSync(outDir,{recursive:true});fs.writeFileSync(path.join(outDir,"source-inventory.json"),JSON.stringify(report,null,2));
 console.log("[xapk-inspect] TEXTURE-RESULT "+JSON.stringify({pvrSamples,encryptedJsonCount:encrypted.length,plainJsonFiles:dataFiles,keyFiles,nativeSymbols:native}));
 console.log("[xapk-inspect] Inventory written; APKs="+apks.length+", OBBs="+obbs.length);
}
main().catch(e=>{console.error("[xapk-inspect] "+(e.message||String(e)));process.exit(1);}).finally(()=>{try{fs.rmSync(work,{recursive:true,force:true});}catch{}});
