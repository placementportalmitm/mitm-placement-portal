// Only a one-use database ticket may claim a batch. Never take a target URL
// or notification text from the HTTP caller.
const encoder = new TextEncoder();
function encode(bytes: Uint8Array) {
    return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
const json64 = (data: unknown) => encode(encoder.encode(JSON.stringify(data)));
const curve = { name: "ECDSA", namedCurve: "P-256" };
async function rpc(name: string, args: object) {
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const response = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/" + name, {
        method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify(args),
    });
    if (!response.ok) throw new Error("RPC " + name + " failed: " + response.status + " " + (await response.json()).code);
    return response.status === 204 ? null : response.json();
}

type Device = { pending: string; endpoint: string };

async function notify(device: Device, key: CryptoKey, pub: string) {
    const url = new URL(device.endpoint);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
        !/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(url.hostname)) return 410;
    const token = json64({ typ: "JWT", alg: "ES256" }) + "." + json64({
        aud: url.origin, exp: Math.floor(Date.now()/1000) + 3600,
        sub: "https://mitm-placement-portal.vercel.app",
    });
    const signature = await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"}, key, encoder.encode(token));
    // Empty Web Push payload. No student, interview or offer data goes to the push provider.
    const result = await fetch(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { Authorization: "vapid t=" + token + "." + encode(new Uint8Array(signature)) + ", k=" + pub,
            TTL: "86400", Topic: "recruvia-inbox" }, body: new Uint8Array(0),
    });
    await result.body?.cancel();
    return result.status;
}

Deno.serve(async request => {
    const ticket = request.headers.get("x-dispatch-ticket");
    if (request.method !== "POST" || !ticket || !/^[a-f0-9-]{36}$/.test(ticket)) return new Response(null,{status:403});
    let phase = "initialize";
    try {
        let pub = null, priv = null;
        if ((await request.json()).initialize === true) {
            const keys = await crypto.subtle.generateKey(curve,true,["sign","verify"]) as CryptoKeyPair;
            pub = encode(new Uint8Array(await crypto.subtle.exportKey("raw",keys.publicKey)));
            priv = JSON.stringify(await crypto.subtle.exportKey("jwk",keys.privateKey));
        }
        phase = "claim";
        const batch = await rpc("claim_student_alerts",{p_ticket:ticket,p_public:pub,p_private:priv});
        phase = "sign";
        const key = await crypto.subtle.importKey("jwk",JSON.parse(batch.privateKey),curve,false,["sign"]);
        const sent: string[] = [], gone: string[] = [];
        await Promise.all((batch.devices as Device[]).map(async device => {
            const status = await notify(device,key,batch.publicKey).catch(() => 0);
            if (status >= 200 && status < 300) sent.push(device.pending);
            if (status === 404 || status === 410) gone.push(device.pending);
        }));
        phase = "finish";
        await rpc("finish_student_alerts",{p_sent:sent,p_gone:gone});
        return Response.json({sent:sent.length,expired:gone.length,retry:batch.devices.length-sent.length-gone.length});
    } catch (error) {
        const failure = error instanceof Error && error.message.startsWith("RPC ") ? error.message : phase;
        return Response.json({failure},{status:403});
    }
});
