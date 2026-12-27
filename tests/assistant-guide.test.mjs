import assert from "node:assert/strict";
import test from "node:test";
import { planQuestion, policyContext, needsDrive } from "../src/lib/assistant-guide.ts";
import { checkSupport, policyPrompt, policyQuestion, policyReply } from "../src/lib/policy-assistant.ts";

const jobs = [
    {id:"n",company_name:"North Labs",title:"Analyst"},
    {id:"s",company_name:"South Labs",title:"Web Engineer"},
    {id:"a",company_name:"Other Ltd",title:"Analyst"},
];

test("follow the same role across turns, change company, ask when ambiguous",()=>{
    const eligible=planQuestion("Am I eligible for North Labs?",jobs);
    assert.deepEqual(eligible,{topic:"eligibility",drive:"n"});
    const deadline=planQuestion("When does it close?",jobs,eligible);
    assert.deepEqual(deadline,{topic:"deadline",drive:"n"});
    const skills=planQuestion("What skills are required?",jobs,deadline);
    assert.deepEqual(skills,{topic:"details",drive:"n"});
    assert.deepEqual(planQuestion("What about South Labs?",jobs,skills),{topic:"details",drive:"s"});
    assert.deepEqual(planQuestion("What about the Analyst deadline?",jobs,skills).choices,["n","a"]);
    assert.equal(planQuestion("Deadline for Acme?",jobs,deadline).drive,undefined);
    assert.equal(planQuestion("When does it close?",jobs.slice(1),eligible).drive,undefined);
    assert.deepEqual(planQuestion("What about another drive?",jobs,eligible),{topic:"eligibility",drive:undefined});
    assert.equal(planQuestion("What about it?",jobs).topic,"clarify");
    assert.equal(planQuestion("When is it?",jobs).topic,"clarify");
});

test("student dashboard questions stay local and use allowlisted destinations",()=>{
    const pairs=[
        ["Show my offers","offers"],["My application status","applications"],
        ["When is my next interview?","interviews"],["Mock interview","mock"],
        ["Quiz for Web Engineer","skills"],["Check my ATS score","resume"],["Upload my résumé","profile"],
        ["Can I apply with a backlog?","eligibility"],["Check my eligibility","eligibility"],
        ["Which drives am I eligible for?","eligible"],["What is the CTC for North Labs?","details"],
        ["Career guidance","career"],["View placement rules","rules"],["Contact TPO","support"],
    ];
    for(const [question,topic] of pairs) assert.equal(planQuestion(question,jobs).topic,topic,question);
    assert.equal(needsDrive("mock"),true);
    assert.equal(needsDrive("policy"),false);
});

test("follow-ups keep the policy subject and reset on unrelated topics",()=>{
    const anchor="Can I apply after accepting an offer?";
    assert.equal(planQuestion(anchor,jobs).topic,"policy");
    for(const question of ["What if I decline it?","Can I apply to a higher tier?","What if I miss its deadline?","Can I still apply?"]) {
        assert.equal(policyContext(question,anchor),anchor);
        assert.equal(planQuestion(question,jobs,{topic:"policy"},anchor).topic,"policy");
    }
    assert.equal(policyContext("What if I miss a round?",anchor),undefined);
    assert.equal(policyContext("What should I wear?",anchor),undefined);
    assert.equal(planQuestion("What if I miss an interview?",jobs).topic,"policy");
    assert.equal(planQuestion("My interview schedule",jobs,{topic:"policy"},anchor).topic,"interviews");
});

test("context has a version check and never supplies rules, links or identifiers",()=>{
    const input={question:"What if I decline it?",previous:"Can I accept another offer?",previousVersion:2};
    assert.deepEqual(policyQuestion(input),input);
    for(const previousVersion of [0,-1,1.5,"2"]) assert.equal(policyQuestion({...input,previousVersion}),null);
    assert.equal(policyQuestion({...input,previous:undefined}),null);
    assert.equal(policyQuestion({...input,previous:"a@school.example"}),null);
    for (const question of ["USN 4MH23AIM013", "user＠school.example", "Contact 98765 43210"]) {
        assert.equal(policyQuestion({...input,question}),null);
    }
    assert.equal(policyQuestion({...input,link:"/hr"}),null);
    assert.equal(policyQuestion({...input,question:"linkedin.com/in/example"}),null);
    const body=JSON.parse(policyPrompt(input,[]).contents[0].parts[0].text);
    assert.equal(body.previousVersion,undefined);
});

test("general clauses cannot establish specific penalties, uniforms or scores",()=>{
    const hit={id:1,rule:"Attend every scheduled round.",explanation:"Be there.",title:"Attendance",fts_rank:1,semantic_rank:1};
    const reply=policyReply(3,[hit],true,{ids:[1]});
    for(const q of ["What fine will I pay?","Can I wear jeans?","What is the minimum CGPA?"]) {
        const result=checkSupport(q,reply);
        assert.equal(result.mode,"related");
        assert.equal(result.sources[0].explanation,null);
    }
    const partial=policyReply(3,[{...hit,rule:"Wear shoes. A fine of 100 applies."}],true,{ids:[1]});
    for (const q of ["Can I wear jeans?", "Is the fine 300?", "Are exceptions allowed?"]) {
        assert.equal(checkSupport(q,partial).mode,"related");
    }
    assert.equal(checkSupport("Do I have to attend?",reply).mode,"answer");
    assert.equal(policyReply(3,[hit],false,null).verificationUnavailable,true);
    assert.equal(policyReply(3,[hit],true,{ids:[]}).mode,"unknown");
});

test("dashboard follow-ups use the right subject without passing personal details to a rule search",()=>{
    const drive={topic:"details",drive:"n"};
    const interviews=planQuestion("My interview schedule",jobs,drive);
    assert.deepEqual(interviews,{topic:"interviews"});
    assert.deepEqual(planQuestion("Where is it?",jobs,interviews),interviews);
    assert.deepEqual(planQuestion("When is it?",jobs,interviews),interviews);
    assert.deepEqual(planQuestion("What about South Labs?",jobs,interviews),{topic:"interviews",drive:"s"});
    assert.deepEqual(planQuestion("My application status for this drive",jobs,drive),{topic:"applications",drive:"n"});
    const offers=planQuestion("My offer from South Labs",jobs);
    assert.deepEqual(offers,{topic:"offers",drive:"s"});
    assert.deepEqual(planQuestion("When is the deadline?",jobs,offers),offers);
    for (const [question,last,topic] of [["What if I miss it?",interviews,"attendance"],
        ["What if I decline it?",offers,"offer"],["Can I apply for another drive?",offers,"offer"]]) {
        assert.equal(planQuestion(question,jobs,last).topic,"policy");
        const context=policyContext(question,undefined,last);
        assert.ok(context.includes(topic));
        assert.doesNotMatch(context,/Labs|Engineer|Analyst/);
    }
});
