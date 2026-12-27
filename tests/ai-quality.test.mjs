import { test } from "node:test";
import assert from "node:assert/strict";
import { readCandidate } from "../src/lib/gemini-job-description.ts";
import { queryText, withGuidance } from "../src/lib/hybrid-guidance.ts";

const candidate = (parts,finishReason="STOP") => ({candidates:[{finishReason,content:{parts}}]});

test("all structured AI endpoints accept a complete answer across UTF-8 chunks, excluding thoughts",async () => {
    const value = {result:"Résumé — ಕರ್ನಾಟಕ"};
    const bytes = new TextEncoder().encode(JSON.stringify(candidate([
        {thought:true,text:"private"}, {text:JSON.stringify(value)},
    ])));
    const stream = new ReadableStream({start(c) {
        for (const byte of bytes) c.enqueue(Uint8Array.of(byte));
        c.close();
    }});
    assert.deepEqual(await readCandidate(new Response(stream)),value);
});

test("incomplete, malformed, excessive and unsuccessful model responses have no usable candidate", async () => {
    const good = candidate([{text:"{}"}]);
    for (const response of [Response.json(good,{status:503}),new Response("partial"),Response.json(null),
        Response.json(candidate([{text:"{}"}],"MAX_TOKENS")),Response.json(candidate([{text:"{}"}],"SAFETY")),
        Response.json(candidate([{text:"{}"},...Array(129).fill({text:" "})])),
        Response.json(good,{headers:{"content-length":"262145"}}),
        Response.json(candidate([{text:JSON.stringify({value:"x".repeat(262145)})}])),
        new Response(new Uint8Array([0xc2,0x42])),new Response(null)]) {
        assert.equal(await readCandidate(response),null);
    }
});

test("guidance removes repeated terms, additional USN formats and contact links before retrieval",() => {
    assert.equal(queryText(["Java","java","4MH23AIM098","github.com/example","linkedin.com/in/test",
        "x@y.test","C++","SQL\u200b", "C#","ＳＱＬ"]), "Java C++ SQL C#");
});

test("guidance preserves prior messages, keeps unique examples in fusion order and drops blanks",async t => {
    t.mock.method(globalThis,"fetch",async()=>Response.json({}, {status:503}));
    const prompt = {systemInstruction:{parts:[]},contents:[{role:"user",parts:[{text:"brief"}]},
        {role:"model",parts:[{text:"follow up"}]}]};
    const examples = [{topic:"Query",example:"Join invoices"}, {topic:" ",example:"Skip"},
        {topic:"Other",example:" join  INVOICES "}, {topic:"Races",example:"Share a lock"}];
    const db = {rpc:()=>({abortSignal:async()=>({data:examples})})};
    const answer = await withGuidance(prompt,db,"demo",{track:"technical",terms:["SQL"]},new AbortController().signal);
    assert.deepEqual(answer.contents[1],prompt.contents[1]);
    assert.deepEqual(JSON.parse(answer.contents[0].parts[1].text).examples,[examples[0],examples[3]]);
    assert.equal(prompt.contents[0].parts.length,1);
});
