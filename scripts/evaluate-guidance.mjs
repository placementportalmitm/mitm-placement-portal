// Only public, synthetic queries go to Gemini. Results use the same signed-in
// student search function used by the product, without writing any examples.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { embedQuery, queryText } from "../src/lib/hybrid-guidance.ts";

const queries = [
    ["git", "How should two teammates resolve conflicting edits before merging branches?"],
    ["postgres", "PostgreSQL transactions and row locks for a seat reservation"],
    ["react", "React state and stale responses while typing in a filter box"],
    ["search", "Combine exact keyword hits with semantic similarity in a search assistant"],
    ["ml", "Prevent leakage between the training set and evaluation records"],
    ["analytics", "Data analyst dashboard and spreadsheet reporting"],
    ["embedded", "Firmware that reads a microcontroller sensor with limited memory"],
    ["quality", "How would you test a checkout form at boundary values?"],
    ["delivery", "Prioritize tasks when a release date suddenly moves forward", "hr"],
    ["communication", "Explain technical findings to a nontechnical client", "hr"],
    ["accountability", "I made a mistake in a report already sent to a manager", "hr"],
    ["ambiguity", "How to clarify incomplete requirements from a stakeholder", "hr"],
];
const dir = "supabase/local-exports/phase6/";
const read = file => readFileSync(dir + file, "utf8").trim();
const account = JSON.parse(read("accounts.json")).ready;
const key = read("publishable.txt");
if (!key.startsWith("sb_publishable_") || account.email !== "recruvia-classroom-ready@example.invalid")
    throw Error("Use the staging demo cohort.");
if (!process.env.GEMINI_API_KEY) throw Error("Set GEMINI_API_KEY locally to run the evaluation.");
const db = createClient("https://anonuecqvezwckbrriap.supabase.co",key,
    {auth:{persistSession:false,autoRefreshToken:false}});
const {data, error} = await db.auth.signInWithPassword({email:account.email,password:account.password});
if (error || data.user.id !== account.id || data.user.app_metadata.demo !== "recruvia-classroom")
    throw Error("Seed the demo accounts first.");
async function rank(target, track, query, embedding) {
    const { data, error } = await db.rpc("search_guidance", {
        p_query:query, p_track:track, p_embedding:embedding
    });
    if (error || !Array.isArray(data)) throw Error("Guidance search failed.");
    return data.findIndex(row => row.id === target) + 1;
}
try {
    const results = [];
    for (const [target, text, track = "technical"] of queries) {
        const query = queryText([text]);
        const vector = await embedQuery(query,process.env.GEMINI_API_KEY,new AbortController().signal).catch(()=>null);
        if (!vector) throw Error("Embedding unavailable. Incomplete run, no scores published.");
        const [fts,semantic,rrf] = await Promise.all([
            rank(target,track,query,null), rank(target,track,"",vector), rank(target,track,query,vector)
        ]);
        results.push({ target,fts,semantic,rrf });
    }
    console.table(results);
    for (const method of ["fts","semantic","rrf"]) {
        const ranks = results.map(row => row[method]);
        console.log(method, {
            queries:ranks.length, top1:ranks.filter(x=>x===1).length, top3:ranks.filter(Boolean).length,
            mrrAt3:(ranks.reduce((sum,r)=>sum+(r?1/r:0),0)/ranks.length).toFixed(3)
        });
    }
} finally { await db.auth.signOut({scope:"local"}); }
