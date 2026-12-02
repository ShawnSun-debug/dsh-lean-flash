import fs from "node:fs";
import z from "node:zlib";
const p=process.argv[2];
const lines=z.zstdDecompressSync(fs.readFileSync(p)).toString("utf8").split("\n").filter(Boolean);
// ? data.message.content ? >=2 ? tool-call ? assistant/message??????? step ? tool/call|tool/result ??
for(let i=0;i<lines.length;i++){
  let o; try{o=JSON.parse(lines[i]);}catch(e){continue;}
  if(o.type!=="assistant/message") continue;
  const c=o.data?.message?.content; if(!Array.isArray(c)) continue;
  const tc=c.filter(b=>b&&b.type==="tool-call");
  if(tc.length<2) continue;
  console.log("=== multi message: turn="+o.data.turn+" step="+o.data.step+" calls="+tc.length+" seq="+o.seq);
  console.log("call ids/names:", tc.map(t=>t.id.slice(0,10)+":"+t.name).join(" | "));
  console.log("--- following tool events ---");
  for(let j=i+1;j<lines.length;j++){
    let e; try{e=JSON.parse(lines[j]);}catch{continue;}
    if(e.type==="assistant/message"){console.log("(next assistant message)");break;}
    if(e.type==="tool/call"){console.log("  seq="+e.seq+" tool/call   id="+String(e.data?.callId).slice(0,10)+" name="+e.data?.name+" t="+e.time);}
    else if(e.type==="tool/result"){console.log("  seq="+e.seq+" tool/result id="+String(e.data?.message?.content&&e.data.message.content.find("")||"")+" idx=? t="+e.time);}
    else if(e.type==="step/end"){console.log("  step/end seq="+e.seq);break;}
  }
  break;
}
