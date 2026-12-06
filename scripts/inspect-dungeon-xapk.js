#!/usr/bin/env node
// Cloud-only XAPK inspection and one-atlas ETC1 preview. Original binaries remain private.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),zlib=require("node:zlib");
const {createRequire}=require("node:module");
const {execFileSync}=require("node:child_process");
const url=process.env.DUNGEON_XAPK_URL;
if(!url){console.log("[xapk-inspect] DUNGEON_XAPK_URL is not set; skipping.");process.exit(0);}
const root=path.resolve(__dirname,".."),outDir=path.join(root,"dungeon-survival","public"),work=fs.mkdtempSync(path.join(os.tmpdir(),"dungeon-xapk-")),xapk=path.join(work,"source.xapk");
const appRequire=createRequire(path.join(root,"dungeon-survival","package.json"));
const {decodeETC1RGB,makePNG}=appRequire("tex-decoder");
const {extract:extractSprites}=require("./extract-alchemist-sprites");
const list=f=>execFileSync("unzip",["-Z1",f],{encoding:"utf8",maxBuffer:64*1024*1024}).split(/\r?\n/).filter(Boolean);
const read=(f,n)=>execFileSync("unzip",["-p",f,n],{maxBuffer:32*1024*1024});
const extCount=a=>{const m={};for(const n of a){const b=n.split("/").pop(),e=(b.match(/\.([^.]+)$/)||[])[1]||"[none]";m[e]=(m[e]||0)+1;}return Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,40).map(([extension,count])=>({extension,count}));};
function parseCocoBinary(fileBytes){
 const header={fileDesc:fileBytes.toString("ascii",0,32).replace(/\0.*$/s,""),version:fileBytes.toString("ascii",32,64).replace(/\0.*$/s,""),dataSize:fileBytes.readUInt32LE(64),compressSize:fileBytes.readUInt32LE(68),objectCount:fileBytes.readUInt32LE(72),attribMemAddr:fileBytes.readUInt32LE(76),nodeMemAddr:fileBytes.readUInt32LE(80),stringMemAddr:fileBytes.readUInt32LE(84)};
 if(header.fileDesc!=="CocosStudio-UI"||fileBytes.length<88)throw new Error("Invalid Coco binary header");
 const packed=fileBytes.subarray(88,88+header.compressSize);
 const data=header.compressSize?zlib.inflateSync(packed):Buffer.from(packed);
 if(data.length!==header.dataSize)throw new Error("Coco payload size mismatch");
 const readCString=(offset)=>{if(offset<0||offset>=data.length)return "";const end=data.indexOf(0,offset);return data.toString("utf8",offset,end<0?data.length:end);};
 const objectAt=i=>{const p=i*12;if(p+12>data.length)throw new Error("Object descriptor out of bounds");return {attributeCount:data[p],nameOffset:data.readUInt32LE(p+4),attributeOffset:data.readUInt32LE(p+8)};};
 const attributeAt=offset=>{if(offset<0||offset+8>data.length)throw new Error("Attribute descriptor out of bounds");return {type:String.fromCharCode(data[offset]),nameOffset:data.readUInt32LE(offset+4)};};
 const nodeAt=offset=>{if(offset<0||offset+16>data.length)throw new Error("Node out of bounds");return {objectIndex:data.readInt16LE(offset),attributeIndex:data.readInt16LE(offset+2),childCount:data[offset+4],valueOffset:data.readUInt32LE(offset+8),childOffset:data.readUInt32LE(offset+12)};};
 const typeNames=["null","false","true","object","array","string","number"];
 const active=new Set();
 function decodeNode(offset,depth=0){
  if(depth>48)throw new Error("Coco tree exceeds depth limit");
  const n=nodeAt(offset),label=readCString(header.stringMemAddr+n.valueOffset),key=n.objectIndex>=0&&n.attributeIndex>=0?readCString(header.stringMemAddr+attributeAt(header.attribMemAddr+objectAt(n.objectIndex).attributeOffset+n.attributeIndex*8).nameOffset):(n.objectIndex<0&&n.attributeIndex<0&&label?label:null);
  let type,value;
  if(n.objectIndex>=0){
   if(n.attributeIndex>=0){const t=attributeAt(header.attribMemAddr+objectAt(n.objectIndex).attributeOffset+n.attributeIndex*8).type;type=({N:0,F:1,T:2,O:3,A:4,S:5,V:6})[t];}
   else type=3;
  }else if(n.attributeIndex>=0){type=n.childCount;}else type=4;
  if(n.objectIndex<0&&n.attributeIndex<0&&n.childCount===1&&label){const child=decodeNode(header.nodeMemAddr+n.childOffset,depth+1);return {key:label,value:child.value};}
  if(type===3||type===4){
   const id=offset+":"+n.childOffset;if(active.has(id))throw new Error("Cyclic Coco node");active.add(id);
   const result=type===3?{}:[];
   for(let i=0;i<n.childCount;i++){const childOffset=header.nodeMemAddr+n.childOffset+i*16,child=decodeNode(childOffset,depth+1);if(type===3){const childKey=child.key||child.value?.__key||String(i);result[childKey]=child.value;}else result.push(child.value);}
   active.delete(id);value=result;
  }else{
   const s=readCString(header.stringMemAddr+n.valueOffset);
   if(type===0)value=null;else if(type===1)value=false;else if(type===2)value=true;else if(type===6)value=Number(s);else value=s;
  }
  return {key,value};
 }
 const inspectNode=(offset,depth=0)=>{const n=nodeAt(offset),validObject=n.objectIndex>=0&&n.objectIndex<header.objectCount,o=validObject?objectAt(n.objectIndex):null,attrs=o?Array.from({length:Math.min(o.attributeCount,24)},(_,j)=>{const a=attributeAt(header.attribMemAddr+o.attributeOffset+j*8);return {j,type:a.type,name:readCString(header.stringMemAddr+a.nameOffset),nameOffset:a.nameOffset};}):[];return {offset,node:n,label:readCString(header.stringMemAddr+n.valueOffset),object:o,invalidObjectIndex:n.objectIndex>=header.objectCount?true:undefined,attrs,children:depth<2&&n.childOffset+header.nodeMemAddr<data.length?Array.from({length:Math.min(n.childCount,12)},(_,j)=>inspectNode(header.nodeMemAddr+n.childOffset+j*16,depth+1)):[]};};
 const rootNode=nodeAt(header.nodeMemAddr);
 const objectDebug=Array.from({length:Math.min(header.objectCount,4)},(_,i)=>{const o=objectAt(i);return {i,...o,attrs:Array.from({length:Math.min(o.attributeCount,8)},(_,j)=>attributeAt(header.attribMemAddr+o.attributeOffset+j*8))};});
 const root=decodeNode(header.nodeMemAddr);
 const fieldSummary=(off)=>{const n=nodeAt(off),obj=n.objectIndex>=0&&n.objectIndex<header.objectCount?objectAt(n.objectIndex):null,attr=obj&&n.attributeIndex>=0?attributeAt(header.attribMemAddr+obj.attributeOffset+n.attributeIndex*8):null;return {node:n,key:attr?readCString(header.stringMemAddr+attr.nameOffset):null,value:readCString(header.stringMemAddr+n.valueOffset),type:attr?.type};};
 const rootOffsets=Array.from({length:rootNode.childCount},(_,i)=>header.nodeMemAddr+rootNode.childOffset+i*16);
 const armWrap=nodeAt(rootOffsets[1]),armObjOff=header.nodeMemAddr+armWrap.childOffset,armObj=nodeAt(armObjOff),boneWrapOff=header.nodeMemAddr+armObj.childOffset+3*16,boneWrap=nodeAt(boneWrapOff),boneObjOff=header.nodeMemAddr+boneWrap.childOffset,boneObj=nodeAt(boneObjOff);
 const animationWrap=nodeAt(rootOffsets[2]),animationObjOff=header.nodeMemAddr+animationWrap.childOffset,animationObj=nodeAt(animationObjOff),movWrapOff=header.nodeMemAddr+animationObj.childOffset+16,movWrap=nodeAt(movWrapOff),movObjOff=header.nodeMemAddr+movWrap.childOffset,movObj=nodeAt(movObjOff);
 const boneFields=Array.from({length:boneObj.childCount},(_,i)=>fieldSummary(header.nodeMemAddr+boneObj.childOffset+i*16)),movementFields=Array.from({length:movObj.childCount},(_,i)=>fieldSummary(header.nodeMemAddr+movObj.childOffset+i*16)); const nestedSummary=(field)=>{const n=field.node;if(n.objectIndex>=0||n.childCount!==1)return null;const childOff=header.nodeMemAddr+n.childOffset,child=nodeAt(childOff),obj=child.objectIndex>=0&&child.objectIndex<header.objectCount?objectAt(child.objectIndex):null;return {wrapper:n,childOffset:childOff,child,object:obj,childFields:obj?Array.from({length:Math.min(child.childCount,20)},(_,i)=>fieldSummary(header.nodeMemAddr+child.childOffset+i*16)):[]};}; const displayData=nestedSummary(boneFields[14]),movementBoneData=nestedSummary(movementFields[7]); const frameWrapper=movementBoneData?.childFields?.[2]?.node; const frameRecords=frameWrapper?Array.from({length:Math.min(frameWrapper.childCount,12)},(_,i)=>{const off=header.nodeMemAddr+frameWrapper.childOffset+i*16,n=nodeAt(off),o=n.objectIndex>=0&&n.objectIndex<header.objectCount?objectAt(n.objectIndex):null;return {offset:off,node:n,object:o,fields:o?Array.from({length:Math.min(n.childCount,20)},(_,j)=>fieldSummary(header.nodeMemAddr+n.childOffset+j*16)):[]};}):[]; const focused={boneFields,movementFields,displayData,skinData:displayData?.childFields?.[2]?nestedSummary(displayData.childFields[2]):null,movementBoneData,frameWrapper,frameRecords};
 return {header,payloadBytes:data.length,root:root.value,debug:{focused,tree:inspectNode(header.nodeMemAddr),rootNode,objectDebug,rootChildren:Array.from({length:rootNode.childCount},(_,i)=>{const off=header.nodeMemAddr+rootNode.childOffset+i*16,n=nodeAt(off);return {off,hex:data.subarray(off,off+16).toString("hex"),node:n,valueString:readCString(header.stringMemAddr+n.valueOffset),children:Array.from({length:Math.min(n.childCount,8)},(_,j)=>{const co=header.nodeMemAddr+n.childOffset+j*16,cn=nodeAt(co);return {off:co,hex:data.subarray(co,co+16).toString("hex"),node:cn,valueString:readCString(header.stringMemAddr+cn.valueOffset)};})};})}};
}
function parsePKM(gzipBytes){
 const p=zlib.gunzipSync(gzipBytes);
 if(p.subarray(0,4).toString("ascii")!=="PKM ")throw new Error("Decompressed texture is not PKM");
 const version=p.toString("ascii",4,6),format=p.readUInt16BE(6),encodedWidth=p.readUInt16BE(8),encodedHeight=p.readUInt16BE(10),width=p.readUInt16BE(12),height=p.readUInt16BE(14);
 return {version,format,encodedWidth,encodedHeight,width,height,payload:p.subarray(16),decompressedBytes:p.length};
}
function decodeAtlas(baseApk,publicDir){
 const colorPath="assets/anim/hero/alchemist/alchemist0.pvr.ccz";
 const alphaPath="assets/anim/hero/alchemist/alchemist0@alpha.pvr.ccz";
 const color=parsePKM(read(baseApk,colorPath)),alpha=parsePKM(read(baseApk,alphaPath));
 if(color.version!=="10"||alpha.version!=="10"||color.format!==0||alpha.format!==0)throw new Error("Unexpected PKM version or ETC format");
 if(color.width!==alpha.width||color.height!==alpha.height)throw new Error("Color and alpha atlas dimensions do not match");
 const rgb=decodeETC1RGB(color.payload,color.width,color.height);
 const aRgb=decodeETC1RGB(alpha.payload,alpha.width,alpha.height);
 const pixelCount=color.width*color.height;
 if(rgb.length!==pixelCount*3||aRgb.length!==pixelCount*3)throw new Error("ETC1 decoder returned unexpected buffer lengths");
 const rgba=Buffer.alloc(pixelCount*4);
 for(let i=0,j=0;i<pixelCount;i++,j+=3){const d=i*4;rgba[d]=rgb[j];rgba[d+1]=rgb[j+1];rgba[d+2]=rgb[j+2];rgba[d+3]=aRgb[j];}
 const png=makePNG(rgba,color.width,color.height,false);
 if(png[0]!==0x89||png.toString("ascii",1,4)!=="PNG")throw new Error("PNG encoder returned an invalid PNG");
 const previewDir=path.join(publicDir,"previews");fs.mkdirSync(previewDir,{recursive:true});
 const previewPath=path.join(previewDir,"alchemist0.png");fs.writeFileSync(previewPath,png);
 return {color:{version:color.version,format:color.format,width:color.width,height:color.height,encodedWidth:color.encodedWidth,encodedHeight:color.encodedHeight,bytes:color.decompressedBytes},alpha:{width:alpha.width,height:alpha.height,bytes:alpha.decompressedBytes},pngBytes:png.length,preview:"/previews/alchemist0.png"};
}
async function main(){
 console.log("[xapk-inspect] Downloading XAPK from Dropbox...");
 const response=await fetch(url,{redirect:"follow"});if(!response.ok)throw new Error("Dropbox HTTP "+response.status);
 const buf=Buffer.from(await response.arrayBuffer());if(buf.length<1000000)throw new Error("XAPK unexpectedly small");
 fs.writeFileSync(xapk,buf);execFileSync("unzip",["-tq",xapk],{stdio:"ignore"});
 const outer=list(xapk),apks=outer.filter(x=>/\.apk$/i.test(x)),obbs=outer.filter(x=>/\.obb$/i.test(x)),manifests=outer.filter(x=>/manifest\.json$/i.test(x)),parts=path.join(work,"parts");fs.mkdirSync(parts);
 for(const n of [...apks,...obbs,...manifests])execFileSync("unzip",["-oq",xapk,n,"-d",parts],{stdio:"ignore"});
 let base=null,arm=null;const apkReports=[];
 for(const n of apks){const f=path.join(parts,n);if(!fs.existsSync(f))continue;const es=list(f),assets=es.filter(x=>x.startsWith("assets/")),libs=es.filter(x=>/^lib\//.test(x));apkReports.push({name:n,bytes:fs.statSync(f).size,entryCount:es.length,assetsCount:assets.length,libraries:libs,extensions:extCount(assets)});if(!/^config\./i.test(path.basename(n)))base=f;if(/config\.arm64_v8a\.apk$/i.test(n))arm=f;}
 const heroAssetFiles=base?list(base).filter(n=>n.startsWith("assets/anim/hero/")):[];
 const heroDirs=[...new Set(heroAssetFiles.map(n=>n.split("/").slice(0,4).join("/")))].sort();
 const heroAtlasInventory=heroDirs.map(dir=>{
  const files=heroAssetFiles.filter(n=>n.startsWith(dir+"/"));
  const plists=files.filter(n=>n.endsWith(".plist"));
  const textures=files.filter(n=>/\.pvr\.ccz$/i.test(n));
  const atlasBases=[...new Set([...plists.map(n=>n.slice(0,-6)),...textures.map(n=>n.replace(/@alpha\.pvr\.ccz$/i,"").replace(/\.pvr\.ccz$/i,""))])];
  return {directory:dir,plistCount:plists.length,textureCount:textures.length,atlases:atlasBases.map(b=>({base:b,plist:files.includes(b+".plist"),color:files.includes(b+".pvr.ccz"),alpha:files.includes(b+"@alpha.pvr.ccz")}))};
 });
 const animationAssetInventory=base?list(base).filter(n=>n.startsWith("assets/anim/")).map(n=>({path:n,extension:(n.match(/\.([^.]+)$/)||[])[1]||"[none]"})):[];
 const animationExtensionCounts={};for(const item of animationAssetInventory){animationExtensionCounts[item.extension]=(animationExtensionCounts[item.extension]||0)+1;}
 // Cocos Studio CSB binaries: extract printable identifiers and animation-like labels for analysis.
 const csbFiles=animationAssetInventory.filter(x=>x.extension==="csb").map(x=>x.path);
 const csbAnimationInventory=csbFiles.map(file=>{
  const b=read(base,file),ascii=b.toString("latin1"),utf16=b.toString("utf16le");
  const tokens=[...ascii.matchAll(/[A-Za-z][A-Za-z0-9_./-]{2,}/g)].map(m=>m[0]);
  const wide=[...utf16.matchAll(/[A-Za-z][A-Za-z0-9_./-]{2,}/g)].map(m=>m[0]);
  const unique=[...new Set([...tokens,...wide])];
  const relevant=unique.filter(s=>/(idle|walk|run|attack|skill|hurt|hit|death|die|stand|move|atk|animation|anim|action|frame|loop|bone|timeline|alchemist|assassin|musketeer|monster|boss)/i.test(s)).slice(0,100);
  const zlibSamples=[];
  for(let i=0;i<b.length-1&&zlibSamples.length<4;i++){
   if(b[i]===0x78&&[0x01,0x5e,0x9c,0xda].includes(b[i+1])){
    try{const inflated=zlib.inflateSync(b.subarray(i));const raw=inflated.toString("latin1");const strings=[...raw.matchAll(/[A-Za-z][A-Za-z0-9_./:-]{2,}/g)].map(m=>m[0]);zlibSamples.push({offset:i,compressedBytes:b.length-i,inflatedBytes:inflated.length,rootOffset:inflated.length>=4?inflated.readUInt32LE(0):null,first64Hex:inflated.subarray(0,64).toString("hex"),strings:[...new Set(strings)].slice(0,80)});}catch(e){}
   }
  }
  return {path:file,bytes:b.length,headerHex:b.subarray(0,128).toString("hex"),zlibSamples,printableTokenCount:unique.length,tokenSamples:unique.slice(0,24),animationCandidates:relevant};
 });
 const csbStringSummary={fileCount:csbAnimationInventory.length,filesWithCandidates:csbAnimationInventory.filter(x=>x.animationCandidates.length).length,totalCandidates:csbAnimationInventory.reduce((n,x)=>n+x.animationCandidates.length,0)};
 const asArray=value=>value==null?[]:Array.isArray(value)?value:[value];
 const summarizeBone=bone=>({name:bone?.name||null,parent:bone?.parent??null,x:bone?.x??0,y:bone?.y??0,z:bone?.z??0,display:asArray(bone?.display_data).map(d=>({name:d?.name||null,displayType:d?.displayType??null,skin:asArray(d?.skin_data).map(sk=>({x:sk?.x??0,y:sk?.y??0,cX:sk?.cX??1,cY:sk?.cY??1,kX:sk?.kX??0,kY:sk?.kY??0}))}))});
 const csbDecodedSamples=[];
 const csbAnimationExports=[];
 for(const file of csbFiles){
  try{
   const parsed=parseCocoBinary(read(base,file)),root=parsed.root||{},arm=root.armature_data||{},anim=root.animation_data||{};
   const bones=asArray(arm.bone_data),moves=asArray(anim.mov_data);
   const exportedMoves=moves.map(move=>{
    const tracks=asArray(move?.mov_bone_data).map(track=>{
     const bone=bones.find(item=>item?.name===track?.name);
     const displays=asArray(bone?.display_data).map(d=>d?.name).filter(Boolean);
     return {boneName:track?.name||null,delay:track?.dl??0,displayNames:displays,frames:asArray(track?.frame_data).map(frame=>({frameIndex:frame?.fi??0,x:frame?.x??0,y:frame?.y??0,z:frame?.z??0,scaleX:frame?.cX??1,scaleY:frame?.cY??1,skewX:frame?.kX??0,skewY:frame?.kY??0,tweenType:frame?.twE??0,tweenFrame:frame?.tweenFrame??0,displaySource:frame?.bd_src??null,displayTarget:frame?.bd_dst??null,displayName:displays[0]||null}))};
    });
    return {name:move?.name||null,duration:move?.dr??null,loop:move?.lp??false,tweenDuration:move?.drTW??0,tracks};
   });
   const texture=root.texture_data||{};
   const rawPlistRef=texture.plistFile||root.config_file_path||null;
   const plistRef=Array.isArray(rawPlistRef)?(rawPlistRef.find(x=>typeof x==="string")||null):(typeof rawPlistRef==="string"?rawPlistRef:null);
   const rawPngRef=root.config_png_path||null;
   const pngRef=Array.isArray(rawPngRef)?(rawPngRef.find(x=>typeof x==="string")||null):(typeof rawPngRef==="string"?rawPngRef:null);
   const baseName=plistRef?path.posix.basename(plistRef):null;
   const atlasName=texture.name||(baseName?(baseName.toLowerCase().endsWith(".plist")?baseName.slice(0,-6):baseName):null);
   const entry={path:file,armatureName:arm?.name||null,atlas:{name:atlasName,plist:plistRef,png:pngRef,width:texture.width??null,height:texture.height??null},bones:bones.map(summarizeBone),animations:exportedMoves};
   csbAnimationExports.push(entry);
   if(csbDecodedSamples.length<1)csbDecodedSamples.push({path:file,header:parsed.header,rootKeys:Object.keys(root),boneCount:bones.length,bones:bones.slice(0,2).map(summarizeBone),movementCount:moves.length,animations:exportedMoves.map(m=>({...m,tracks:m.tracks.map(t=>({...t,frames:t.frames.slice(0,5)}))})),contentScale:root.content_scale,configFiles:root.config_file_path,debug:parsed.debug});
  }catch(error){csbAnimationExports.push({path:file,error:error.message||String(error)});}
 }
 const csbExportSummary={fileCount:csbAnimationExports.length,parsedCount:csbAnimationExports.filter(x=>!x.error).length,failedCount:csbAnimationExports.filter(x=>x.error).length,armatures:csbAnimationExports.reduce((n,x)=>n+(x.bones?.length||0),0),animations:csbAnimationExports.reduce((n,x)=>n+(x.animations?.length||0),0),tracks:csbAnimationExports.reduce((n,x)=>n+(x.animations||[]).reduce((m,a)=>m+a.tracks.length,0),0),frames:csbAnimationExports.reduce((n,x)=>n+(x.animations||[]).reduce((m,a)=>m+a.tracks.reduce((k,t)=>k+t.frames.length,0),0),0)};
  const csbFailedSamples=csbAnimationExports.filter(x=>x.error).slice(0,40);
  console.log("[xapk-inspect] CSB-FAILED-SAMPLES "+JSON.stringify(csbFailedSamples));
 const encrypted=[];if(base){for(const n of list(base).filter(x=>/^assets\/data\/.*\.json$/i.test(x))){const b=read(base,n);if(b.subarray(0,5).toString("ascii")==="XXTEA")encrypted.push({path:n,bytes:b.length});}}
 const texturePreview=decodeAtlas(base,outDir);
 const spriteExtraction=await extractSprites(base,outDir);
 const additionalHeroExtractions=[];
 const allHeroAtlases=heroAtlasInventory.flatMap(item=>item.atlases.map(atlas=>({hero:item.directory.split("/").pop(),...atlas}))).filter(a=>a.hero!=="alchemist"&&a.plist&&a.color&&a.alpha);
 for(const atlasInfo of allHeroAtlases){
  const {hero,base:atlasBase}=atlasInfo;
  const colorPath=atlasBase+".pvr.ccz",alphaPath=atlasBase+"@alpha.pvr.ccz";
  try{
   const color=parsePKM(read(base,colorPath)),alpha=parsePKM(read(base,alphaPath));
   if(color.version!=="10"||alpha.version!=="10"||color.format!==0||alpha.format!==0||color.width!==alpha.width||color.height!==alpha.height)throw new Error("Unsupported PKM/ETC1 pair");
   const rgb=decodeETC1RGB(color.payload,color.width,color.height),aRgb=decodeETC1RGB(alpha.payload,alpha.width,alpha.height),count=color.width*color.height,rgba=Buffer.alloc(count*4);
   if(rgb.length!==count*3||aRgb.length!==count*3)throw new Error("Unexpected ETC1 buffer length");
   for(let i=0,j=0;i<count;i++,j+=3){const d=i*4;rgba[d]=rgb[j];rgba[d+1]=rgb[j+1];rgba[d+2]=rgb[j+2];rgba[d+3]=aRgb[j];}
   const png=makePNG(rgba,color.width,color.height,false),previewDir=path.join(outDir,"previews");fs.mkdirSync(previewDir,{recursive:true});
   const atlasName=path.basename(atlasBase);fs.writeFileSync(path.join(previewDir,atlasName+".png"),png);
   const extracted=await extractSprites(base,outDir,hero,atlasBase);
   additionalHeroExtractions.push({hero,atlas:atlasName,...extracted});
  }catch(error){additionalHeroExtractions.push({hero,atlas:path.basename(atlasBase),error:error.message||String(error)});}
 }

 // Extract atlases referenced by buff/effect CSB files, not only hero atlases.
 const buffAtlasExtractions=[];
 const sharp=appRequire("sharp"),plistLib=appRequire("plist");
 const archiveNames=new Set(list(base));
 const seenBuffAtlases=new Set();
 for(const item of csbAnimationExports.filter(x=>!x.error&&x.path.startsWith("assets/anim/buff/"))){
  const plistRef=item.atlas?.plist||null;
  if(!plistRef)continue;
  const plistName=path.posix.basename(plistRef);
  const atlasKey=plistName.toLowerCase().endsWith(".plist")?plistName.slice(0,-6):plistName;
  const folder=path.posix.dirname(item.path);
  const atlasBase=plistRef.includes("/")?(plistRef.toLowerCase().endsWith(".plist")?plistRef.slice(0,-6):plistRef):path.posix.join(folder,atlasKey);
  if(seenBuffAtlases.has(atlasBase))continue;
  seenBuffAtlases.add(atlasBase);
  const plistPath=archiveNames.has(atlasBase+".plist")?atlasBase+".plist":null;
  const colorPath=atlasBase+".pvr.ccz",alphaPath=atlasBase+"@alpha.pvr.ccz";
  try{
   if(!plistPath||!archiveNames.has(colorPath)||!archiveNames.has(alphaPath))throw new Error("Missing plist/color/alpha atlas files");
   const color=parsePKM(read(base,colorPath)),alpha=parsePKM(read(base,alphaPath));
   if(color.version!=="10"||alpha.version!=="10"||color.format!==0||alpha.format!==0||color.width!==alpha.width||color.height!==alpha.height)throw new Error("Unsupported PKM/ETC1 pair");
   const rgb=decodeETC1RGB(color.payload,color.width,color.height),aRgb=decodeETC1RGB(alpha.payload,alpha.width,alpha.height),count=color.width*color.height,rgba=Buffer.alloc(count*4);
   if(rgb.length!==count*3||aRgb.length!==count*3)throw new Error("Unexpected ETC1 buffer length");
   for(let i=0,j=0;i<count;i++,j+=3){const d=i*4;rgba[d]=rgb[j];rgba[d+1]=rgb[j+1];rgba[d+2]=rgb[j+2];rgba[d+3]=aRgb[j];}
   const png=makePNG(rgba,color.width,color.height,false),previewDir=path.join(outDir,"previews");
   fs.mkdirSync(previewDir,{recursive:true});fs.writeFileSync(path.join(previewDir,atlasKey+".png"),png);
   const parsed=plistLib.parse(read(base,plistPath).toString("utf8")),frames=parsed.frames||parsed.Frames||{};
   const meta=await sharp(path.join(previewDir,atlasKey+".png")).metadata();
   const out=path.join(outDir,"sprites","buff",atlasKey);fs.mkdirSync(out,{recursive:true});
   const records=[],skipped=[];
   const nums=v=>{const a=String(v||"").match(/[0-9.-]+/g);return a?a.map(Number):[];};
   for(const [name,frame] of Object.entries(frames)){
    const rect=nums(frame.textureRect||frame.frame),size=nums(frame.spriteSize);
    if(rect.length<4){skipped.push({name,reason:"invalid textureRect"});continue;}
    const [x,y,w,h]=rect,left=Math.round(x),top=Math.round(y),width=Math.round(w),height=Math.round(h);
    if(![left,top,width,height].every(Number.isFinite)||left<0||top<0||width<1||height<1||left+width>meta.width||top+height>meta.height){skipped.push({name,reason:"rectangle outside atlas"});continue;}
    try{
     let image=sharp(path.join(previewDir,atlasKey+".png")).extract({left,top,width,height});
     if(frame.textureRotated===true||frame.rotated===true)image=image.rotate(270);
     const filename=String(name).replace(/\\.[^.]+$/,"").replace(/[^a-zA-Z0-9._-]/g,"_")+".png";
     await image.png().toFile(path.join(out,filename));
     records.push({name,file:"/sprites/buff/"+atlasKey+"/"+filename,x,y,width:size[0]||w,height:size[1]||h,rotated:!!(frame.textureRotated||frame.rotated),sourceSize:frame.spriteSourceSize||frame.sourceSize||null,offset:frame.spriteOffset||frame.offset||null});
    }catch(error){skipped.push({name,reason:error.message||String(error)});}
   }
   const report={hero:"buff",atlas:atlasKey,plistPath,atlas:"/previews/"+atlasKey+".png",atlasWidth:meta.width,atlasHeight:meta.height,frameCount:records.length,skippedCount:skipped.length,frames:records,skipped};
   fs.writeFileSync(path.join(outDir,atlasKey+"-sprites.json"),JSON.stringify(report,null,2));
   buffAtlasExtractions.push({atlas:atlasKey,plistPath,frameCount:records.length,skippedCount:skipped.length,manifest:"/"+atlasKey+"-sprites.json"});
  }catch(error){buffAtlasExtractions.push({atlas:atlasKey,plistPath,error:error.message||String(error)});}
 }
 let manifest=null;for(const n of manifests){const f=path.join(parts,n);if(fs.existsSync(f)){try{manifest=JSON.parse(fs.readFileSync(f,"utf8"));}catch{}break;}}
 const native=[];if(arm){const lib=read(arm,"lib/arm64-v8a/libcocos2dcpp.so"),str=lib.toString("latin1").match(/[\x20-\x7e]{4,}/g)||[];native.push(...str.filter(s=>/(xxtea|decryptData|decryptDynamicKey|encryptKeyAndContent|setPvrEncryptionKey)/i.test(s)).slice(0,50));}
 const report={buffAtlasExtractions,additionalHeroExtractions,animationAssetInventory,animationExtensionCounts,csbAnimationInventory,csbDecodedSamples,csbExportSummary,csbStringSummary,heroAtlasInventory,inspectedAt:new Date().toISOString(),source:"Dropbox /dungeon/Dungeon+Survival_2.3.1.1_APKPure.xapk",xapkBytes:buf.length,archiveIntegrity:"ok",outerFiles:outer,manifest,apkReports,encryptedJsonFiles:encrypted,texturePreview,spriteExtraction, nativeSymbols:native,obbFiles:obbs};
 fs.mkdirSync(outDir,{recursive:true});fs.writeFileSync(path.join(outDir,"source-inventory.json"),JSON.stringify(report,null,2));
 fs.writeFileSync(path.join(outDir,"csb-animations.json"),JSON.stringify({format:"cocos-studio-csb-extract-v1",summary:csbExportSummary,files:csbAnimationExports},null,2));
 console.log("[xapk-inspect] CSB-STRING-SUMMARY "+JSON.stringify(csbStringSummary));
 console.log("[xapk-inspect] CSB-DECODED-SAMPLES "+JSON.stringify(csbDecodedSamples));
 console.log("[xapk-inspect] CSB-EXPORT-SUMMARY "+JSON.stringify(csbExportSummary));
 console.log("[xapk-inspect] CSB-ANIMATION-SAMPLES "+JSON.stringify(csbAnimationInventory.slice(0,12)));
 console.log("[xapk-inspect] HERO-ATLAS-INVENTORY "+JSON.stringify(heroAtlasInventory));
 console.log("[xapk-inspect] ANIMATION-ASSET-INVENTORY "+JSON.stringify({counts:animationExtensionCounts,files:animationAssetInventory}));
 console.log("[xapk-inspect] ADDITIONAL-HERO-SPRITES "+JSON.stringify(additionalHeroExtractions));
 console.log("[xapk-inspect] BUFF-ATLAS-SPRITES "+JSON.stringify(buffAtlasExtractions));
 console.log("[xapk-inspect] SPRITES-EXTRACTED "+JSON.stringify({texturePreview,spriteExtraction,encryptedJsonCount:encrypted.length,apkCount:apks.length,obbCount:obbs.length}));
 console.log("[xapk-inspect] Inventory written.");
}
main().catch(e=>{console.error("[xapk-inspect] "+(e.message||String(e)));process.exit(1);}).finally(()=>{try{fs.rmSync(work,{recursive:true,force:true});}catch{}});
