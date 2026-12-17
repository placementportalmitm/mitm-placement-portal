import assert from "node:assert/strict";
import test from "node:test";
import { funnelStages, offerMetrics, rate, stageMetrics } from "../src/lib/recruitment-funnel.ts";

test("offer decisions exclude pending responses while the offer rate includes every issued offer", () => {
    assert.deepEqual(offerMetrics({ accepted: 2, declined: 1, pending: 2 }, 10), {
        issued: 5, decided: 3, offerRate: "50%", acceptance: "66.7%", decline: "33.3%",
    });
});

test("pending and empty cohorts do not imply a rejection rate", () => {
    const pending = offerMetrics({ accepted: 0, declined: 0, pending: 1 }, 5);
    assert.equal(pending.acceptance, "—");
    assert.equal(pending.decline, "—");
    assert.equal(pending.offerRate, "20%");
    assert.equal(rate(0, 0), "—");
    assert.equal(rate(0, 4), "0%");
    assert.equal(rate(3, 3), "100%");
});

test("conversion uses applicants shared by ordered stages, so skipped rounds cannot inflate it", () => {
    const progression = Object.fromEntries(funnelStages.map(([key], i) => [
        key, { prior: i ? funnelStages[i - 1][0] : null, reached: 0, converted: 0 },
    ]));
    progression.applied.reached = 10;
    Object.assign(progression.shortlisted, { reached: 4, converted: 4 });
    Object.assign(progression.aptitude_cleared, { reached: 5, converted: 3 });
    Object.assign(progression.offered, { reached: 3 });
    Object.assign(progression.accepted, { reached: 2, converted: 2 });
    const rows = stageMetrics({ total: 10, progression });
    assert.equal(rows[0].conversion, "—");
    assert.equal(rows[1].conversion, "40%");
    assert.equal(rows[2].share, "50%");
    assert.equal(rows[2].conversion, "75%");
    assert.equal(rows[6].conversion, "—");
    assert.equal(rows[7].conversion, "66.7%");
});
