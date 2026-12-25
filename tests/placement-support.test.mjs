import test from "node:test";
import assert from "node:assert/strict";
import { supportView, exportRows, initialFilters, istDate } from "../src/lib/placement-support.ts";

const open = { kind: "profile", state: "open", due: null };
const scheduled = { kind: "drive", state: "contacted", scheduled: true, due: "2026-12-25", message: "private detail" };
const base = { name: "Demo", usn: "4MH23CS001", batch: 2027, branch: "CSE", applications: 2, verified: true,
    eligible: 2, participating: 1, complete: true, signals: [open, scheduled] };
const snapshot = { checked: "2026-12-24T18:30:00Z", rows: [base,
    { ...base, name: "Other", usn: "4MH22IS001", branch: "ISE", batch: 2026, participating: 0,
        signals: [{ ...open, state: "dismissed" }, { ...scheduled, state: "resolved" }] },
    { ...base, name: "Unassigned", usn: null, branch: null, batch: null, complete: false, verified: false,
        eligible: 0, participating: 0, signals: [] }] };
const view = changes => supportView(snapshot, { ...initialFilters, ...changes });

test("branch counts represent students, including those with no current reason", () => {
    assert.deepEqual(view().summary, { total: 3, eligible: 2, participating: 1, attention: 1, due: 1, ready: 2 });
    assert.equal(view().queue.length, 2);
    assert.equal(view().branches.find(b => b.branch === "CSE").attention, 1);
    assert.equal(view({ batch: "Batch 27" }).summary.total, 1);
    assert.equal(view({ branch: "Unassigned" }).summary.ready, 0);
});
test("due follow-ups use India calendar days and appear first", () => {
    assert.equal(istDate("2026-12-24T18:29:59Z"), "2026-12-24");
    assert.equal(istDate(snapshot.checked), "2026-12-25");
    assert.equal(view().queue[0].signal.kind, "drive");
    assert.equal(view({ state: "due" }).queue.length, 1);
});
test("dismissals and resolutions are separate from the active queue", () => {
    assert.equal(view({ branch: "ISE" }).queue.length, 0);
    assert.equal(view({ state: "dismissed" }).queue[0].row.name, "Other");
    assert.equal(view({ state: "resolved" }).queue.length, 1);
    assert.equal(view({ state: "resolved", kind: "profile" }).queue.length, 0);
});
test("name and USN search scope the export without leaking skill or reminder messages", () => {
    const rows = exportRows(view({ query: "4mh23", kind: "drive" }));
    assert.deepEqual(rows.at(-1), ["Demo","4MH23CS001","CSE","Batch 27",2,"Eligible drive","contacted","2026-12-25","Scheduled"]);
    assert.doesNotMatch(JSON.stringify(rows), /private detail|Other/);
    assert.equal(view({ query: "demO" }).queue.length, 2);
    assert.equal(view({ query: "unknown" }).queue.length, 0);
});
