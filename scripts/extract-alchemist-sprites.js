const fs=require("node:fs"),path=require("node:path");
const {createRequire}=require("node:module");
const appRequire=createRequire(path.join(__dirname,"../dungeon-survival/package.json"));
const sharp=appRequire("sharp"),plist=appRequire("plist");
const {execFileSync}=require("node:child_process");
const read=(f,n)=>execFileSync("unzip",["-p",f,n],{maxBuffer:32*1024*1024});
function nums(v){const a=String(v||"").match(/[0-9.-]+/g);return a?a.map(Number):[];}
async function extract(baseApk,publicDir,hero="alchemist",atlasBase=null){
 const names=execFileSync("unzip",["-Z1",baseApk],{encoding:"utf8"}).split(String.fromCharCode(10));
 const heroDir="assets/anim/hero/"+hero+"/";
 const preferred=atlasBase?atlasBase+".plist":heroDir+hero+"0.plist";
 const plistPath=names.find(n=>n===preferred)||names.find(n=>n.startsWith(heroDir)&&n.endsWith(".plist"));
 if(!plistPath)throw new Error("Alchemist atlas plist was not found in the base APK");
 const parsed=plist.parse(read(baseApk,plistPath).toString("utf8")),frames=parsed.frames||parsed.Frames;
 if(!frames||typeof frames!=="object")throw new Error("Alchemist plist has no frames dictionary");
 const atlas=path.join(publicDir,"previews",(atlasBase?path.basename(atlasBase):hero+"0")+".png"),atlasMeta=await sharp(atlas).metadata(),meta=parsed.metadata||{};
 if(!atlasMeta.width||!atlasMeta.height)throw new Error("Decoded atlas dimensions are unavailable");
 const atlasKey=atlasBase?path.basename(atlasBase):hero+"0";
 const out=path.join(publicDir,"sprites",hero,atlasKey);fs.mkdirSync(out,{recursive:true});
 const records=[],skipped=[];
 for(const [name,f] of Object.entries(frames)){
   const rect=nums(f.textureRect||f.frame),size=nums(f.spriteSize);
   if(rect.length<4){skipped.push({name,reason:"invalid textureRect"});continue;}
   const [x,y,rw,rh]=rect,left=Math.round(x),top=Math.round(y),extractWidth=Math.round(rw),extractHeight=Math.round(rh);
   if(![left,top,extractWidth,extractHeight].every(Number.isFinite)||left<0||top<0||extractWidth<1||extractHeight<1||left+extractWidth>atlasMeta.width||top+extractHeight>atlasMeta.height){
     skipped.push({name,reason:"rectangle outside atlas",rect:[x,y,rw,rh]});continue;
   }
   try{
     let image=sharp(atlas).extract({left,top,width:extractWidth,height:extractHeight});
     if(f.textureRotated===true||f.rotated===true)image=image.rotate(270);
     const safeName=String(name).replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9._-]/g,"_");
     const filename=safeName+".png";
     await image.png().toFile(path.join(out,filename));
     records.push({name,file:"/sprites/"+hero+"/"+atlasKey+"/"+filename,x,y,width:size[0]||rw,height:size[1]||rh,rotated:!!(f.textureRotated||f.rotated),sourceSize:f.spriteSourceSize||f.sourceSize||null,offset:f.spriteOffset||f.offset||null});
   }catch(e){skipped.push({name,reason:e.message||String(e)});}
 }
 const manifestName=atlasKey+"-sprites.json";
 const report={hero,atlas:atlasKey,plistPath,format:meta.format||null,atlas:"/previews/"+atlasKey+".png",atlasWidth:atlasMeta.width,atlasHeight:atlasMeta.height,frameCount:records.length,skippedCount:skipped.length,frames:records,skipped};
 fs.writeFileSync(path.join(publicDir,manifestName),JSON.stringify(report,null,2));
 return {plistPath,atlasWidth:atlasMeta.width,atlasHeight:atlasMeta.height,frameCount:records.length,skippedCount:skipped.length,manifest:"/"+manifestName,sample:records.slice(0,8)};
}
module.exports={extract};
