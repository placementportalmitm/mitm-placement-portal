import test from "node:test";
import assert from "node:assert/strict";
import { byDay, features, latency, money, ratio, summarize, warnings } from "../src/lib/ai-operations.ts";

const sample = {
    today:"2028-02-29",month:"2028-02-01",configured:true,
    settings:{day_usd:1,month_usd:10},
    current:{day:0.79,month:8,quota:0,unpriced:0,cooldown:0},
    rows:[
        {day:"2028-02-29",feature:"policy",attempts:1,successes:1,elapsed_ms:400,hits:1,shared:2,
            input_tokens:300,output_tokens:10,usd:0.001,saved:0.003,helpful:2},
        {day:"2028-02-01",feature:"matching",attempts:3,successes:2,elapsed_ms:800,approx_tokens:50,
            usd:0.002,unpriced:1,unhelpful:1},
    ],
};
test("per-attempt rates and costs weight raw counts, keep estimated tokens separate and do not count reuse as spend",()=>{
    const totals=summarize(sample.rows);
    assert.equal(totals.successRate,"75%");
    assert.equal(totals.failureRate,"25%");
    assert.equal(totals.average,300);
    assert.equal(totals.hitRate,"14.3%");
    assert.equal(totals.reuseRate,"42.9%");
    assert.equal(totals.tokens,360);
    assert.equal(totals.satisfaction,"66.7%");
    assert.equal(totals.saved,0.003);
    assert.equal(totals.usd,0.003);
    assert.equal(totals.unpriced,1);
});
test("IST date buckets handle leap days and missing data without inventing perfect reliability",()=>{
    const days=byDay(sample);
    assert.equal(days.length,29);
    assert.equal(days.at(-1).day,"2028-02-29");
    assert.equal(days.at(-1).tokens,310);
    assert.equal(days[1].successRate,"—");
    assert.equal(days[1].satisfaction,"—");
    assert.equal(latency(days[1].average),"—");
    assert.equal(ratio(9999,10000),">99.9%");
    assert.equal(money(0.00000009),"<$0.000001");
    assert.equal(money(90*0.001,true),"₹0.09");
});
test("warnings use current thresholds even when inspecting an older month",()=>{
    assert.equal(warnings(sample).length,1);
    assert.match(warnings(sample)[0],/Monthly.*approaching/);
    const alerts=warnings({...sample,configured:false,current:{day:1,month:10,quota:4,cooldown:2,unpriced:1}});
    assert.equal(alerts.length,6);
    assert.match(alerts.join(" "),/Daily.*reached/);
    assert.match(alerts.join(" "),/4 quota/);
    assert.equal(new Set(features).size,14);
});
