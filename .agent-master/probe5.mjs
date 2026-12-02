import fs from "node:fs";
import path from "node:path";
import z from "node:zlib";
function walk(d,acc=[]){let es;try{es=fs.readdirSync(d,{withFileTypes:true})}catch{return acc}for(const e of es){const p=path.join(d,e.name);if(e.isDirectory())walk(p,acc);else if(e.name.endsWith(".jsonl.zstd"))acc.push(p)}return acc}
const files=walk("C:\\Users\\charl\\.dsh\\sessions");
let dumped=false, found=false;
for(const f of files){
  const lines=z.zstdDecompressSync(fs.readFileSync(f)).toString("utf8").split("\n").filter(Boolean);
  let evs=[]; for(const l of lines){try{evs.push(JSON.parse(l))}catch{}}
  if(!dumped){ const tr=evs.find(e=>e.type==="tool/result"); if(tr){console.log("SAMPLE tool/result:", JSON.stringify(tr).slice(0,500)); console.log(""); dumped=true;} }
  for(let i=0;i<evs.length;i++){
    const o=evs[i]; if(o.type!=="assistant/message") continue;
    const c=o.data?.message?.content; if(!Array.isArray(c)) continue;
    const tc=c.filter(b=>b&&b.type==="tool-call");
    if(tc.length<2) continue;
    console.log("FILE:", path.basename(f));
    console.log("=== turn="+o.data.turn+" step="+o.data.step+" calls="+tc.length);
    console.log("ids:", tc.map(t=>String(t.id).slice(0,12)+":"+t.name).join(" | "));
    for(let j=i+1;j<evs.length && j<i+14;j++){
      const e=evs[j];
      if(e.type==="assistant/message"){console.log("  (next assistant/message)");break;}
      if(e.type==="tool/call")console.log("  seq="+e.seq+" tool/call   "+String(e.data?.callId).slice(0,12)+" "+e.data?.name);
      if(e.type==="tool/result"){const m=e.data?.message; console.log("  seq="+e.seq+" tool/result "+String(m?.callId??e.data?.callId).slice(0,12)+" role="+m?.role);}
      if(e.type==="step/end"){console.log("  seq="+e.seq+" step/end");break;}
    }
    found=true; break;
  }
  if(found) break;
}
if(!found) console.log("NO multi-call message found in corpus");
