const fs=require("node:fs"),path=require("node:path");
const {createRequire}=require("node:module");\nconst appRequire=createRequire(path.join(__dirname,"../dungeon-survival/package.json"));\nconst sharp=appRequire("sharp"),plist=appRequire("plist");
const {execFileSync}=require("node:child_process");
const read=(f,n)=>execFileSync("unzip",["-p",f,n],{maxBuffer:32*1024*1024});
function nums(v){const a=String(v||"").match(/[0-9.-]+/g);return a?a.map(Number):[];}
async function extract(baseApk,publicDir){
 const names=execFileSync("unzip",["-Z1",baseApk],{encoding:"utf8"}).split(String.fromCharCode(10));
 const plistPath=names.find(n=>n==="assets/anim/hero/alchemist/alchemist0.plist") ||
   names.find(n=>n.startsWith("assets/anim/hero/alchemist/")&&n.endsWith(".plist"));
 if(!plistPath)throw new Error("Alchemist atlas plist was not found in the base APK");
 const parsed=plist.parse(read(baseApk,plistPath).toString("utf8"));
 const frames=parsed.frames||parsed.Frames;
 if(!frames||typeof frames!=="object")throw new Error("Alchemist plist has no frames dictionary");
 const atlas=path.join(publicDir,"previews","alchemist0.png");
 const meta=parsed.metadata||{};
 const out=path.join(publicDir,"sprites","alchemist");fs.mkdirSync(out,{recursive:true});
 const records=[];
 for(const [name,f] of Object.entries(frames)){
   const rect=nums(f.textureRect||f.frame),size=nums(f.spriteSize);
   if(rect.length<4)continue;
   const [x,y,rw,rh]=rect;const width=size[0]||rw,height=size[1]||rh;
   const left=Math.max(0,Math.round(x)),top=Math.max(0,Math.round(y));
   const extractWidth=Math.max(1,Math.round(rw)),extractHeight=Math.max(1,Math.round(rh));
   let image=sharp(atlas).extract({left,top,width:extractWidth,height:extractHeight});
   if(f.textureRotated===true||f.rotated===true)image=image.rotate(270);
   const filename=String(name).replace(/[^a-zA-Z0-9._-]/g,"_")+".png";
   const target=path.join(out,filename);
   await image.png().toFile(target);
   records.push({name,file:"/sprites/alchemist/"+filename,x,y,width,height,rotated:!!(f.textureRotated||f.rotated),sourceSize:f.spriteSourceSize||f.sourceSize||null,offset:f.spriteOffset||f.offset||null});
 }
 const report={plistPath,format:meta.format||null,atlas:"/previews/alchemist0.png",frameCount:records.length,frames:records};
 fs.writeFileSync(path.join(publicDir,"alchemist-sprites.json"),JSON.stringify(report,null,2));
 return {plistPath,frameCount:records.length,manifest:"/alchemist-sprites.json",sample:records.slice(0,8)};
}
module.exports={extract};
