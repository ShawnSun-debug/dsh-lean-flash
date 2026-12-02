import fs from "node:fs";
import path from "node:path";
import z from "node:zlib";
function walk(d,acc=[]){let es;try{es=fs.readdirSync(d,{withFileTypes:true})}catch{return acc}for(const e of es){const p=path.join(d,e.name);if(e.isDirectory())walk(p,acc);else if(e.name.endsWith(".jsonl.zstd"))acc.push(p)}return acc}
const files=walk("C:\\Users\\charl\\.dsh\\sessions");
const per={};  // preset -> {calls:0, names:{}, ptc:0, steps:0}
for(const f of files){
  let evs; try{evs=z.zstdDecompressSync(fs.readFileSync(f)).toString("utf8").split("\n").filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{continue}
  let preset="unknown";
  const b={calls:0,names:{},ptc:0,steps:0};
  for(const e of evs){
    if(e.type==="session"&&typeof e.agentPreset==="string"){preset=e.agentPreset;continue}
    if(e.type==="tool/call"){b.calls++;const n=e.data?.name??"?";b.names[n]=(b.names[n]||0)+1;}
    if(e.type==="tool/ptc-dispatch")b.ptc++;
    if(e.type==="step/start")b.steps++;
  }
  const t=per[preset]??(per[preset]={calls:0,names:{},ptc:0,steps:0});
  t.calls+=b.calls; t.ptc+=b.ptc; t.steps+=b.steps;
  for(const [k,v] of Object.entries(b.names))t.names[k]=(t.names[k]||0)+v;
}
for(const [p,t] of Object.entries(per).sort((a,b)=>b[1].calls-a[1].calls)){
  const top=Object.entries(t.names).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([k,v])=>`${k}:${(v/t.calls*100).toFixed(0)}%`).join(" ");
  console.log(`${p}: steps=${t.steps} calls=${t.calls} calls/step=${(t.calls/t.steps).toFixed(2)} ptcDisp=${t.ptc} ptc/call=${(t.ptc/t.calls).toFixed(2)}`);
  console.log(`   top: ${top}`);
}
