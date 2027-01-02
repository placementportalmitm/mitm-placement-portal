import test from "node:test";
import assert from "node:assert/strict";
import { alumniError, matchesAlumni, ongoing } from "../src/lib/alumni.ts";

test("Mentors and stories can be filtered by company, job and preparation topic",()=>{
    const fields=["North Labs","Business analyst",null,"Practise SQL joins"];
    assert.ok(matchesAlumni("  sql  NORTH analyst ",fields));
    assert.ok(matchesAlumni("ＮＯＲＴＨ",fields));
    assert.ok(matchesAlumni("",fields));
    assert.ok(!matchesAlumni("North Java",fields));
    assert.ok(!matchesAlumni(".*",fields));
});

test("Only pending and accepted requests block another request",()=>{
    for(const state of ["accepted","pending"])assert.equal(ongoing({state}),true);
    for(const state of ["cancelled","declined","closed"])assert.equal(ongoing({state}),false);
});

test("Action errors explain the next step and never echo database details",()=>{
    assert.match(alumniError("23505"),/already exists/);
    assert.match(alumniError("PT409"),/Refresh/);
    assert.match(alumniError("PT422"),/TPO/);
    assert.match(alumniError("22023"),/contact/);
    assert.doesNotMatch(alumniError("private backend detail"),/private backend detail/);
});
