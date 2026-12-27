import { profiles, queries } from "./cases.mjs";
import assert from "node:assert/strict";

export function score([, f, s], method) {
    if (method === "keyword") return f ? 1/f : 0;
    if (method === "semantic") return s ? 1/s : 0;
    assert.equal(method, "hybrid");
    return (f ? 1/(60+f) : 0) + (s ? 1/(60+s) : 0);
}

// Require an unambiguous first place. For ties, use the last possible position.
// Avoid giving a high score just because an application got a favourable random UUID.
export function position(hits, target, method) {
    const hit = hits.find(row => row[0] === target);
    const relevance = hit && score(hit,method);
    if (!relevance) return null;
    return hits.filter(row => score(row,method) >= relevance).length;
}

export function evaluate(rows, method, cases=queries) {
    const results = new Map(rows.map(row=>[row.id,row]));
    assert.ok(rows.length === cases.length && results.size === cases.length,"Missing or duplicate queries");
    let positives=0, negatives=0, top1=0, top3=0, rr=0, empty=0, returned=0;
    const misses = [];
    for (const q of cases) {
        const row = results.get(q.id);
        assert.ok(row && row.profiles===Object.keys(profiles).length && row.indexed===row.profiles,"Incomplete fixture");
        const seen = new Set();
        let previous=Infinity;
        for (const hit of row.hits) {
            const [tag,f,s] = hit;
            assert.ok(!seen.has(tag) && Object.hasOwn(profiles,tag),"Unexpected profile");
            seen.add(tag);
            assert.ok([f,s].every(n=>n===null || (Number.isInteger(n) && n>=1 && n<=row.profiles)) && (s || f));
            assert.ok(score(hit,"hybrid")<=previous,"Database ordering differs from equal-weight fusion");
            previous=score(hit,"hybrid");
        }
        const count = row.hits.filter(hit=>score(hit,method)>0).length;
        returned += count;
        if (q.expected===null) {
            negatives++;
            if (!count) empty++;
            else misses.push(q.id);
            continue;
        }
        assert.ok(Object.hasOwn(profiles,q.expected),"Unknown target");
        positives++;
        const rank = position(row.hits,q.expected,method);
        if (rank===1) top1++;
        else misses.push(q.id);
        if (rank && rank<=3) {top3++;rr+=1/rank;}
    }
    return {method,top1,top3,positives,mrrAt3:positives?+(rr/positives).toFixed(3):null,empty,negatives,returned,misses};
}
