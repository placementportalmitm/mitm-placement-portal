// Generates an isolated, rollback-only staging SQL benchmark. Never reads student records.
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { profiles, queries } from "./cases.mjs";
import { embedMatchingText } from "../../src/lib/gemini-matching.ts";

// Standalone benchmark uses synthetic inputs only, outside portal account limits.
const benchmark = {
    embed: (body, signal) => fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent", {
        method: "POST", headers: { "Content-Type":"application/json", "x-goog-api-key":process.env.GEMINI_API_KEY },
        body: JSON.stringify(body), signal,
    }),
};
const dir = "supabase/local-exports/phase6/";
mkdirSync(dir,{recursive:true});
const cache = dir+"eval-vectors.json";
const texts = [...new Set([...Object.values(profiles).flat(), ...queries.map(q=>q.text)])];
const vectors = process.argv.includes("--reuse") || process.argv.includes("--extend") ? JSON.parse(readFileSync(cache,"utf8")) : {};
if (!process.argv.includes("--reuse")) {
    const missing = texts.filter(text=>!Object.hasOwn(vectors,text));
    for (let i=0;i<missing.length;i+=3) {
        await Promise.all(missing.slice(i,i+3).map(async text=>{
            const values = await embedMatchingText(text,new AbortController().signal,benchmark);
            if (!Array.isArray(values)) throw Error('Embedding failed');
            vectors[text] = values.map(v=>Number(v.toPrecision(7)));
        }));
        writeFileSync(cache,JSON.stringify(vectors));
    }
}
for (const text of texts) {
    const value = vectors[text];
    if (!Array.isArray(value) || value.length!==3072 || !value.every(Number.isFinite) || !value.some(Boolean))
        throw Error("Incomplete embeddings. Generate the fixture again.");
}
const quote = s => "'" + s.replaceAll("'","''") + "'";
const vector = s => s ? quote(JSON.stringify(vectors[s])) + "::extensions.vector" : "NULL";
const people = Object.entries(profiles).map(([id,[skills,evidence]],i) =>
    "(" + [i+1,quote(id),quote(skills),vector(skills),evidence?quote(evidence):"NULL",vector(evidence)].join(",") + ")");
const searches = queries.map(({id,text})=>"("+[id,quote(text),vector(text)].join(",")+")");
const source = readFileSync(new URL("discovery.sql",import.meta.url),"utf8");
writeFileSync(dir+"evaluation.sql",source.replace("-- profiles here",()=>people.join(",\n")).replace("-- queries here",()=>searches.join(",\n")));
console.log("Prepared",people.length,"synthetic profiles and",searches.length,"queries for staging.");
