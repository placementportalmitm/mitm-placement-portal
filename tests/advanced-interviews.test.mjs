import test from "node:test";
import assert from "node:assert/strict";
import { eventTitle, interviewSlots, meetingLink, monthDays, toCampusInput } from "../src/lib/application-history.ts";

test("preview includes the gap between slots, preserves IST and rolls into the next date", () => {
    const slots = interviewSlots("2027-01-31T23:30", 25, 10, 3);
    assert.equal(slots[0].start, "2027-01-31T18:00:00.000Z");
    assert.equal(toCampusInput(slots[1].start), "2027-02-01T00:05");
    assert.equal(toCampusInput(slots[2].end), "2027-02-01T01:05");
    const adjacent = interviewSlots("2027-01-31T09:00", 20, 0, 2);
    assert.equal(adjacent[0].end, adjacent[1].start);
});

test("invalid interview lengths and missing start times produce no slots", () => {
    for (const [minutes, gap] of [[0, 1], [-1, 5], [15.5, 0], [30, -1], [30, NaN]]) {
        assert.deepEqual(interviewSlots("2027-01-31T09:00", minutes, gap, 2), []);
    }
    assert.deepEqual(interviewSlots("", 30, 0, 2), []);
});

test("calendar starts on Monday, includes leap days, and never drops the last Sunday", () => {
    assert.equal(monthDays("2027-02")[0], "2027-02-01");
    assert.equal(monthDays("2027-02").at(-1), "2027-02-28");
    assert.equal(monthDays("2028-02").at(-1), "2028-02-29");
    assert.equal(monthDays("2026-11")[6], "2026-11-01");
});

test("meeting actions allow HTTPS links without credentials and reject unsafe or malformed URLs", () => {
    const url = "https://example.org/meet/abc?token=123#join";
    assert.equal(meetingLink(url), url);
    for (const bad of [null, "", "Room 3", "http://example.org", "https://user:pass@example.org",
        "https://example.org/a b", "javascript:alert(1)", "https://example.org:99999"]) {
        assert.equal(meetingLink(bad), null);
    }
});

test("reminders distinguish the two delivery windows and outdated slots", () => {
    assert.match(eventTitle({ kind: "reminder_day", status: "interviewing" }), /24 hours/);
    assert.match(eventTitle({ kind: "reminder_hour", status: "interviewing" }), /one hour/);
    assert.match(eventTitle({ kind: "reminder_retired", status: "interviewing" }), /schedule changed/);
});
