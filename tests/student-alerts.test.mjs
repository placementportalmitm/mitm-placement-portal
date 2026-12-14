import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("the service worker shows a generic message and targets the student inbox", async () => {
    const events = {};
    let shown, opened, done;
    const self = {
        addEventListener(name, handler) { events[name] = handler; },
        registration: { showNotification(title, options) { shown = {title, ...options}; } },
        clients: { matchAll: async () => [], openWindow(url) { opened = url; } },
    };
    runInNewContext(readFileSync("public/student-alerts.js", "utf8"), { self, URL });
    events.push({ data: "Private interview room", waitUntil(p) { done = p; } });
    await done;
    assert.equal(shown.title, "Recruvia");
    assert.doesNotMatch(shown.body, /Private interview room/);
    events.notificationclick({ notification: { close() {} }, waitUntil(p) { done = p; } });
    await done;
    assert.equal(opened, "/student#notifications");
});

test("worker signs empty alerts, handles lost devices, and never follows arbitrary URLs", async t => {
    let handler, result;
    const calls = [];
    globalThis.Deno = { env: { get: k => k === "SUPABASE_URL" ? "https://test.invalid" : "local-test" },
        serve: fn => { handler = fn; } };
    t.after(() => { delete globalThis.Deno; });
    await import("../supabase/functions/student-alerts/index.ts");
    const keys = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"}, true, ["sign","verify"]);
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (String(url).endsWith("/claim_student_alerts")) {
            return Response.json({
                devices: [
                    { endpoint: "https://fcm.googleapis.com/fcm/send/fixture", pending: "ok" },
                    { endpoint: "https://web.push.apple.com/fixture", pending: "gone" },
                    { endpoint: "https://updates.push.services.mozilla.com/wpush/v2/fixture", pending: "later" },
                    { endpoint: "https://example.org/blocked", pending: "invalid" },
                ],
                publicKey: "test", privateKey: JSON.stringify(await crypto.subtle.exportKey("jwk", keys.privateKey)),
            });
        }
        if (String(url).endsWith("/finish_student_alerts")) {
            result = JSON.parse(options.body);
            return new Response(null,{status:204});
        }
        calls.push({url,options});
        return new Response(null,{status: url.hostname.startsWith("fcm") ? 201 : url.hostname.startsWith("web.") ? 410 : 503});
    });
    assert.equal((await handler(new Request("https://test.invalid",{method:"POST"}))).status,403);
    const response = await handler(new Request("https://test.invalid", {
        method:"POST", headers:{"x-dispatch-ticket":crypto.randomUUID()}, body:"{}",
    }));
    assert.equal(response.status,200);
    assert.equal(calls.length,3);
    assert.deepEqual(result.p_sent,["ok"]);
    assert.deepEqual(result.p_gone.sort(),["gone","invalid"]);
    for (const {url,options} of calls) {
        assert.equal(options.redirect,"error");
        assert.equal(options.body.length,0);
        const [head,body,signature] = options.headers.Authorization.split(",")[0].slice(8).split(".");
        assert.equal(JSON.parse(Buffer.from(body,"base64url")).aud,url.origin);
        assert.ok(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},keys.publicKey,
            Buffer.from(signature,"base64url"), Buffer.from(head+"."+body)));
    }
});
