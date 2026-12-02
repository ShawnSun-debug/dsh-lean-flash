import fs from "node:fs";
import z from "node:zlib";
const p=process.argv[2];
const lines=z.zstdDecompressSync(fs.readFileSync(p)).toString("utf8").split("\n").filter(Boolean);
let n=0; const hist={};
for(const l of lines){
  let o; try{o=JSON.parse(l);}catch(e){continue;}
  if(o.type!=="assistant/message") continue;
  const content=o.data?.message?.content ?? o.message?.content;
  if(n===0){ console.log("EVENT:", JSON.stringify(o).slice(0,900)); }
  const types=Array.isArray(content)?content.map(b=>b&&b.type).join(","):"NOT_ARRAY";
  hist[types]=(hist[types]||0)+1;
  n++;
}
console.log("total assistant/message:",n);
const top=Object.entries(hist).sort((a,b)=>b[1]-a[1]).slice(0,8);
for(const [k,v] of top) console.log(v, "|", String(k).slice(0,120));
