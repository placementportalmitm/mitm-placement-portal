import test from "node:test";
import assert from "node:assert/strict";
import { matchSelections, parseCsv, selectionRows } from "../src/lib/selection-import.ts";

const csv = text => selectionRows(parseCsv(text));

test("interprets quoted UTF-8 CSV, ignores untrusted names and flags every duplicate", () => {
    const rows = csv('\ufeffName, usn ,Notes\r\n"Rao, A", 4mh23cs071 ,"Line 1\nLine ""2"""\r\n\r\nB,4MH23CS071,\rC,4MH23CS072,');
    assert.deepEqual(rows, [
        { number: 2, usn: "4MH23CS071", error: "Duplicate USN" },
        { number: 4, usn: "4MH23CS071", error: "Duplicate USN" },
        { number: 5, usn: "4MH23CS072", error: "" },
    ]);
});

test("rejects missing, malformed and formula USNs, preserving leading zeroes", () => {
    const rows = csv("USN,Name\n,Empty\n4MH23CS07,Short\n=4MH23CS071,Formula\n0mh23cs001,Valid");
    assert.deepEqual(rows.map(row => row.error), ["Missing USN", "Invalid USN", "Invalid USN", ""]);
    assert.equal(rows[3].usn, "0MH23CS001");
});

test("recognizes the two title bands in the Recruvia export and sparse worksheet columns", () => {
    const input = [
        { number: 1, cells: ["RECRUVIA    /    APPLICANTS"] },
        { number: 2, cells: ["Student"] },
        { number: 3, cells: ["Student name", "USN", "Recruitment status"] },
        { number: 7, cells: [, "4MH23CS074"] },
    ];
    assert.deepEqual(selectionRows(input), [{ number: 7, usn: "4MH23CS074", error: "" }]);
});

test("fails closed on ambiguous headers, empty files, bad quoting and oversized inputs", () => {
    for (const text of ["", "USN\n", "Name\nA", "USN,usn\nX,Y", 'USN\n"unterminated', 'USN\n"x"y', "USN\n\0"]) {
        assert.throws(() => csv(text));
    }
    assert.equal(csv("USN\n" + "4MH23CS071\n".repeat(1000)).length, 1000);
    assert.throws(() => csv("USN\n" + "4MH23CS071\n".repeat(1001)), /1,000/);
    assert.throws(() => csv("USN" + ",".repeat(256)), /256/);
});

test("only ready drive applicants can be selected, in file order", () => {
    const rows = csv("Name,USN\nUntrusted,4MH23CS071\nB,4MH23CS072\nC,4MH23CS073\nD,4MH23CS074\nD,4MH23CS074");
    const preview = matchSelections(rows, [
        { usn: "4MH23CS074", problem: null },
        { usn: "4MH23CS072", problem: "Pending offer" },
        { usn: "4MH23CS071", problem: null, full_name: "Actual name" },
    ]);
    assert.deepEqual(preview.map(row => row.problem), [null, "Pending offer", "No application for this drive", "Duplicate USN", "Duplicate USN"]);
    assert.equal(preview[0].match.full_name, "Actual name");
    assert.equal(preview[4].match, undefined);
});
