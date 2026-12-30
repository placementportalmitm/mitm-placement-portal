// Requires an isolated --reliability classroom and a staging preview. No live URL argument.
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const root = "supabase/local-exports/phase6/";
const fixtures = JSON.parse(readFileSync(root + "reliability/accounts.json", "utf8"));
const key = readFileSync(root + "publishable.txt", "utf8").trim();
const actors = await Promise.all(["ready", "review", "missing", "interview", "offer"].map(async name => {
    const { id, email, password } = fixtures[name];
    assert.ok(/^recruvia-classroom-.*@example\.invalid$/.test(email));
    const db = createClient("https://anonuecqvezwckbrriap.supabase.co", key,
        { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.auth.signInWithPassword({ email, password });
    assert.ok(!error && data.user?.id === id && data.user.app_metadata.demo === "recruvia-classroom", "Check staging fixtures");
    const { data: account } = await db.from("users").select("role,is_active").eq("id", id).single();
    assert.ok(account?.is_active && account.role === "student");
    return { db, token: data.session.access_token };
}));
const endpoint = "http://127.0.0.1:3217/api/embed";
const sample = "SQL, data visualisation and Python for a graduate analyst";
async function embed(actor, text = sample) {
    const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + actor.token },
        body: JSON.stringify({ text }), signal: AbortSignal.timeout(25000), redirect: "error",
    });
    if (response.ok) {
        const { embedding } = await response.json();
        assert.ok(embedding?.length === 3072 && embedding.every(Number.isFinite) && embedding.some(Boolean));
    }
    return { status: response.status, wait: Number(response.headers.get("retry-after")) };
}
async function reserve(actor, args = { p_attempt: randomUUID(), p_fingerprint: randomBytes(32).toString("hex") }) {
    const { data, error } = await actor.db.rpc("ai_admission", args);
    assert.ok(!error && Number.isInteger(data), "Staging admission failed");
    return { data, args };
}
async function release(actor, list) {
    await Promise.all(list.filter(r => r.data === 0).map(r => reserve(actor, { ...r.args, p_finish: true })));
}

const start = performance.now();
const burst = await Promise.all(actors.map(actor => Promise.all([embed(actor), embed(actor), embed(actor)])));
const elapsed = Math.round(performance.now() - start);
const warm = await Promise.all(actors.map(actor => embed(actor)));
console.log({ accounts: actors.length, simultaneous: burst.flat().length, elapsed,
    responses: burst.map(group => group.map(r => r.status)), replay: warm.map(r => r.status) });
assert.ok(burst.every(group => group.some(r => r.status === 200) && group.every(r => [200,409].includes(r.status))));
assert.ok(warm.every(r => r.status === 200));

const [a, b] = actors;
const active = await Promise.all(Array.from({ length: 6 }, () => reserve(a)));
assert.equal(active.filter(r => r.data === 0).length, 4);
assert.equal(active.filter(r => r.data === 3).length, 2);
const shared = active.find(r => !r.data).args.p_fingerprint;
const duplicate = await reserve(a, { p_attempt: randomUUID(), p_fingerprint: shared });
const separate = await reserve(b, { p_attempt: randomUUID(), p_fingerprint: shared });
assert.equal(duplicate.data, -1);
assert.equal(separate.data, 0);
await Promise.all([release(a, active), release(b, [separate])]);
let limited = false;
for (let i = 0; i < 13; i++) {
    const next = await reserve(a);
    if (next.data > 0) { limited = true; break; }
    await release(a, [next]);
}
assert.ok(limited);
const denied = await embed(a, sample + " new test");
assert.ok(denied.status === 429 && denied.wait > 0);
assert.equal((await embed(a)).status, 200);
const other = await reserve(b);
assert.equal(other.data, 0);
await release(b, [other]);
console.log("Four parallel slots, shared duplicate control, independent accounts, 429 with delay and cached reuse passed.");

// A capped student still sees the published sources while a second student can use Gemini.
async function ask(actor) {
    const response = await fetch("http://127.0.0.1:3217/api/ask-recruvia", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + actor.token },
        body: JSON.stringify({ question: "Can I apply for another drive after accepting a placement offer?" }),
        signal: AbortSignal.timeout(35000), redirect: "error",
    });
    assert.equal(response.status, 200);
    const answer = await response.json();
    return { mode: answer.mode, sources: answer.sources.length, semantic: answer.semantic,
        verificationUnavailable: answer.verificationUnavailable };
}
const [limitedReply, normalReply] = await Promise.all([ask(a), ask(b)]);
console.log({ limitedReply, normalReply });
assert.ok(limitedReply.sources > 0 && !limitedReply.semantic && limitedReply.verificationUnavailable);
assert.ok(normalReply.sources > 0);
