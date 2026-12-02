import fs from "node:fs";
import z from "node:zlib";
const p=process.argv[2];
const buf=z.zstdDecompressSync(fs.readFileSync(p));
const lines=buf.toString("utf8").split("\n").filter(Boolean);
console.log("lines:",lines.length);
const types={};
for(const l of lines){try{const o=JSON.parse(l);const t=o.type||o.kind||o.event||"?";types[t]=(types[t]||0)+1;}catch(e){}}
console.log(JSON.stringify(types).slice(0,1500));
for(const l of lines.slice(0,2)){console.log("---");console.log(l.slice(0,500));}
