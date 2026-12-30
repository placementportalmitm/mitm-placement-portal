import "server-only";
import { after } from "next/server";
import { randomUUID } from "node:crypto";
import { createRuntime } from "./ai-gateway";
export { aiProblem } from "./ai-gateway";

// Never log keys, RPC errors (which can contain arguments) or student content.
// Receipts make a retry after an ambiguous connection failure idempotent.
export const aiGateway = createRuntime((db, event) => {
    const key = process.env.AI_OPERATIONS_KEY?.trim();
    if (!key) {
        console.warn("AI metering is not configured");
        return;
    }
    const payload = { ...event, id: randomUUID() };
    after(async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const { error, status } = await db.rpc("ai_meter", { p_key: key, p_event: payload })
                    .abortSignal(AbortSignal.timeout(3500));
                if (!error) return;
                if (status >= 400 && status < 500) break;
            } catch { /* Retry without resending the Gemini request. */ }
        }
        console.warn("AI usage event could not be recorded");
    });
});
