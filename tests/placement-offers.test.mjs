import assert from "node:assert/strict";
import test from "node:test";
import { offerDeadlineDefault, offerStatus, pdfPayload } from "../src/lib/placement-offers.ts";
import { generateOfferLetter, offerDocument } from "../src/lib/offer-letter.ts";
import { finalStages, eventTitle, fromCampusInput } from "../src/lib/application-history.ts";
import { offerMetrics } from "../src/lib/recruitment-funnel.ts";

const cutoff = "2027-01-10T12:30:00.000Z";
const pending = { accepted_by_student: null, expired_at: null, expires_at: cutoff };

test("the seven-day deadline rounds up in campus time even across the new year", () => {
    const instant = Date.parse("2026-12-31T18:32:04Z");
    const input = offerDeadlineDefault(instant);
    assert.equal(input, "2027-01-08T00:03");
    assert.equal(fromCampusInput(input), "2027-01-07T18:33:00.000Z");
});

test("response controls stop exactly at expiry and recorded outcomes remain final", () => {
    const now = Date.parse(cutoff);
    assert.equal(offerStatus(pending, now - 1), "Pending");
    assert.equal(offerStatus(pending, now), "Expired");
    assert.equal(offerStatus({ ...pending, expired_at: cutoff }, now - 1), "Expired");
    assert.equal(offerStatus({ ...pending, accepted_by_student: false }, now + 1), "Declined");
    assert.equal(offerStatus({ ...pending, accepted_by_student: true }, now + 1), "Accepted");
    assert.equal(eventTitle({ kind: "status", status: "offer_expired" }), "Offer expired");
    assert.ok(finalStages.has("offer_expired"));
});

test("expired offers count as issued, and only actual responses affect decision rates", () => {
    assert.deepEqual(offerMetrics({ accepted: 1, declined: 1, expired: 2, pending: 1 }, 10),
        { issued: 5, decided: 2, offerRate: "50%", acceptance: "50%", decline: "50%" });
});

test("generated PDF includes the reviewed terms and the IST deadline", async () => {
    const letter = {
        company: "Sample Labs", recruiter: "A. Rao", designation: "Recruiter", candidate: "Dev Malik",
        usn: "4MH23IS001", title: "Software Engineer", tier: "Dream", ctc: 9.5,
        location: "Mysuru", joining: "2027-06-15", notes: "Bring transcripts.",
        deadline: cutoff, prepared: "2027-01-03T05:00:00Z",
    };
    const content = JSON.stringify(offerDocument(letter).content);
    for (const text of ["Dev Malik", "Sample Labs", "Software Engineer", "9.50", "Mysuru", "15 June 2027",
        "Bring transcripts.", "A. Rao", "10 January 2027"]) assert.ok(content.includes(text), text);
    assert.match(content, /6:00\s*pm IST/i);
    const file = await generateOfferLetter(letter);
    assert.equal(file.type, "application/pdf");
    assert.equal(await file.slice(0, 5).text(), "%PDF-");
    assert.match(await file.slice(-16).text(), /%%EOF\s*$/);
    assert.ok(file.size < 5 * 1024 * 1024);
});

test("reject files without a PDF header and PDFs above the upload limit", async () => {
    await assert.rejects(pdfPayload(new Blob(["test"])), /valid PDF/);
    await assert.rejects(pdfPayload(new Blob(["%PDF-", new Uint8Array(5 * 1024 * 1024)])), /5 MB/);
});
