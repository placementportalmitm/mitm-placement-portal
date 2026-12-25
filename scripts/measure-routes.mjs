import {readFileSync} from "node:fs";
import {gzipSync} from "node:zlib";
for(const route of ["login","tpo","student","hr"]){
    const html=readFileSync(".next/server/app/"+route+".html","utf8");
    const files=[...new Set(Array.from(html.matchAll(/<script[^>]* src="\/_next\/(static\/chunks\/[^"?]+\.js)/g),m=>m[1]))];
    const bytes=files.map(f=>gzipSync(readFileSync(".next/"+f)).length);
    if (!files.length) throw Error("No initial scripts found for " + route);
    console.log(route, files.length, "scripts,", bytes.reduce((x,y)=>x+y,0), "gzip bytes");
}
