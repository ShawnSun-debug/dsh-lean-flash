import fs from "node:fs";
import path from "node:path";
import z from "node:zlib";
function walk(d,acc=[]){let es;try{es=fs.readdirSync(d,{withFileTypes:true})}catch{return acc}for(const e of es){const p=path.join(d,e.name);if(e.isDirectory())walk(p,acc);else if(e.name.endsWith(".jsonl.zstd"))acc.push(p)}return acc}
const files=walk("C:\\Users\\charl\\.dsh\\sessions");
let batches=0, overlapped=0, serial=0;
const overlapTools={}, multiTools={};
const samples=[];
for(const f of files){
  let evs; try{evs=z.zstdDecompressSync(fs.readFileSync(f)).toString("utf8").split("\n").filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{continue}
  for(let i=0;i<evs.length;i++){
    const o=evs[i]; if(o.type!=="assistant/message") continue;
    const c=o.data?.message?.content; if(!Array.isArray(c)) continue;
    const tc=c.filter(b=>b&&b.type==="tool-call");
    if(tc.length<2) continue;
    batches++;
    const names=tc.map(t=>t.name).sort().join("+");
    multiTools[names]=(multiTools[names]||0)+1;
    // ???? step ? in-flight ??
    let open=0, peak=0; const openNames=new Set(); let seenResults=0;
    for(let j=i+1;j<evs.length;j++){
      const e=evs[j];
      if(e.type==="assistant/message"||e.type==="step/end") break;
      if(e.type==="tool/call"){ open++; if(open>peak) peak=open; openNames.add(e.data?.name); }
      else if(e.type==="tool/result"){ open--; seenResults++; }
    }
    if(peak>=2){ overlapped++; const k=[...openNames].sort().join("+"); overlapTools[k]=(overlapTools[k]||0)+1; if(samples.length<5)samples.push({file:path.basename(path.dirname(f)),names,k,peak}); }
    else serial++;
  }
}
console.log("multi-call batches:", batches);
console.log("  serial (peak in-flight=1):", serial);
console.log("  overlapped (peak>=2)    :", overlapped);
console.log("\ntop tool combos in multi batches:");
for(const [k,v] of Object.entries(multiTools).sort((a,b)=>b[1]-a[1]).slice(0,12)) console.log("  "+v+"  "+k);
console.log("\noverlap tool sets:");
for(const [k,v] of Object.entries(overlapTools).sort((a,b)=>b[1]-a[1]).slice(0,12)) console.log("  "+v+"  "+k);
if(samples.length) console.log("\nsamples:", JSON.stringify(samples,null,1));
