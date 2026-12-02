import fs from "node:fs";
import z from "node:zlib";
const p=process.argv[2];
const lines=z.zstdDecompressSync(fs.readFileSync(p)).toString("utf8").split("\n").filter(Boolean);
let shown=0;
for(const l of lines){
  let o; try{o=JSON.parse(l);}catch(e){continue;}
  if(o.type!=="assistant/message") continue;
  const content=o.data?.message?.content;
  if(!Array.isArray(content)) { if(shown<1){console.log("NO CONTENT ARRAY", JSON.stringify(o).slice(0,300)); shown++;} continue; }
  const tc=content.filter(b=>b&&b.type==="tool-call");
  if(tc.length>=2 && shown<2){
    console.log("=== assistant/message with",tc.length,"tool-calls ===");
    console.log("keys:",Object.keys(o), "| data keys:",Object.keys(o.data));
    console.log("block types:",content.map(b=>b.type).join(","));
    console.log("sample call:",JSON.stringify(tc[0]).slice(0,200));
    shown++;
  }
}
console.log("done, shown:",shown);
