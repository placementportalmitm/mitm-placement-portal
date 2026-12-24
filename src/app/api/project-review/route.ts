import { createClient } from "@supabase/supabase-js";
import { candidateData, draftLimiter } from "@/lib/gemini-job-description";
import {
    collectEvidence, discussion, projectPrompt, ProjectError, signReport, verifyReport,
    type Evidence, type ProjectReport, type SignedReview,
} from "@/lib/github-project";

export const maxDuration = 60;
const allowPreview = draftLimiter();
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const maxBody = 24000;

function reply(body: unknown, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function coaching(evidence: Evidence[], signal: AbortSignal) {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) return null;
    try {
        const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent", {
            method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(24000)]),
            body: JSON.stringify(projectPrompt(evidence)),
        });
        return response.ok ? discussion(candidateData(await response.json()), evidence.length) : null;
    } catch {
        return null;
    }
}

async function requestBody(request: Request) {
    if (Number(request.headers.get("content-length")) > maxBody || !request.body) return null;
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBody) { await reader.cancel(); return null; }
        chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

type Stored = {
    owner: string; recipient: string | null; company: string | null;
    version: string | null; shared_at: string | null;
    payload: string | null; signature: string | null;
};

export async function POST(request: Request) {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to view projects." }, 401);
    const input = await requestBody(request).catch(() => null);
    if (!input || !["preview", "read", "share", "remove"].includes(input.action)) {
        return reply({ error: "Invalid project request." }, 400);
    }
    const { action, application, version, recipient } = input;
    const denied = "Access to this project is unavailable for this account.";
    try {
        const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { headers: { Authorization: "Bearer " + token } },
        });
        const { data: { user } } = await db.auth.getUser(token);
        if (!user) return reply({ error: "Sign in again." }, 401);
        const account = await db.from("users").select("role,is_active").eq("id", user.id).single();
        if (account.error || !account.data.is_active ||
            (account.data.role !== "student" && !(account.data.role === "hr" && action === "read"))) {
            return reply({ error: denied }, 403);
        }
        const signingKey = process.env.PROJECT_REVIEW_SIGNING_KEY?.trim() || process.env.GEMINI_API_KEY?.trim();
        if (action === "preview") {
            if (input.consent !== true) return reply({ error: "Confirm permission to review this public project." }, 400);
            if (!allowPreview(user.id, Date.now())) return reply({ error: "Too many previews. Wait a minute and try again." }, 429);
            const signal = AbortSignal.any([request.signal, AbortSignal.timeout(18000)]);
            const snapshot = await collectEvidence(input.repo, signal).catch(error => {
                if (error instanceof ProjectError) throw error;
                throw new ProjectError("GitHub could not load this revision. Check the project link or retry.", 503);
            });
            const report: ProjectReport = { ...snapshot, generated: new Date().toISOString(),
                discussion: await coaching(snapshot.evidence, request.signal) };
            const payload = JSON.stringify(report);
            return reply({ report, signed: signingKey ? { payload, signature: signReport(signingKey, user.id, payload) } : null });
        }

        if (typeof application !== "string" || !uuid.test(application) ||
            (action !== "read" && version !== null && (typeof version !== "string" || !uuid.test(version))) ||
            (action === "remove" && !version)) return reply({ error: "Reopen this application and try again." }, 400);

        let signed: SignedReview | null = null;
        if (action === "share") {
            if (input.confirm !== true || typeof recipient !== "string" || !uuid.test(recipient) ||
                !signingKey || !verifyReport(signingKey, user.id, input.signed)) {
                return reply({ error: "Generate a new preview and confirm the recipient before sharing." }, 400);
            }
            signed = input.signed;
        }
        const { data, error } = await db.rpc("application_project", {
            p_application: application, p_action: action, p_expected: action === "read" ? null : version,
            p_recipient: action === "share" ? recipient : null,
            p_payload: signed?.payload ?? null, p_signature: signed?.signature ?? null,
        });
        if (error?.code === "42501") return reply({ error: denied }, 403);
        if (error?.code === "PGR01") return reply({ error: "The recipient or report changed. Close and reopen to review the latest version." }, 409);
        if (error || !data) return reply({ error: "Could not confirm sharing status. Close and reopen the review." }, 503);
        const stored = data as Stored;
        const report = stored.payload && stored.signature && signingKey
            ? verifyReport(signingKey, stored.owner, { payload: stored.payload, signature: stored.signature }) : null;
        // Only return authenticated snapshots. Owners can still delete a snapshot after key rotation.
        return reply({ report, version: stored.version, sharedAt: stored.shared_at,
            company: stored.company, recipient: stored.recipient });
    } catch (error) {
        if (error instanceof ProjectError) return reply({ error: error.message }, error.status);
        return reply({ error: "Project review is unavailable. Try again later." }, 503);
    }
}
