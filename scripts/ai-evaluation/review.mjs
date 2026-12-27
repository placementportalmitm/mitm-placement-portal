// Produce a portable, offline worksheet. No answer key, accounts or network requests.
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { profiles, queries } from "./cases.mjs";
const sheet = { profiles, labels: queries.map(({id,text})=>({id,text,target:"?"})) };
const dir="output/phase-6-4/";
mkdirSync(dir,{recursive:true});
const html = readFileSync(new URL("review.html",import.meta.url),"utf8");
writeFileSync(dir+"Recruvia-HR-review.html",html.replace("/*fixture*/null",()=>JSON.stringify(sheet).replaceAll("<","\\u003c")));
console.log("Created the offline worksheet in "+dir);
