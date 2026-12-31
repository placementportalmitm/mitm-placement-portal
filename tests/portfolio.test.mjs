import test from "node:test";
import assert from "node:assert/strict";
import { audience, fromProfile, newProject, preparePortfolio, previewPortfolio, projectLink } from "../src/lib/portfolio.ts";

test("portfolio starts as a private copy of only the professional fields",()=>{
    const profile={extracted_skills_text:"SQL, React; sql | Excel",professional:{
        projects:[{title:"Map",description:"Accessible routes"}],achievements:["Winner","WINNER"],languages:["Private"],github_url:"https://github.com/example",
    }};
    const draft=fromProfile(profile);
    assert.deepEqual(draft.skills.map(s=>s.title),["SQL","React","Excel"]);
    assert.deepEqual(draft.achievements,[{title:"Winner",visible:false}]);
    assert.deepEqual(previewPortfolio(draft),{projects:[],skills:[],achievements:[]});
    draft.projects[0].title="Changed";
    assert.equal(profile.professional.projects[0].title,"Map");
    assert.ok(!JSON.stringify(draft).includes("github.com"));
});

test("only selected project links and labels appear in the recruiter preview",()=>{
    const project={...newProject("Map","Description"),visible:true,repo:"https://github.com/owner/map",demo:"https://demo.example.org",showDemo:true};
    const view=previewPortfolio(preparePortfolio({
        projects:[project,{...project,title:"Hidden",visible:false,showRepo:true}],
        achievements:[{title:"Hidden award",visible:false}],skills:[{title:"SQL",visible:true}],
    }));
    assert.deepEqual(view,{projects:[{title:"Map",description:"Description",repo:"",demo:"https://demo.example.org/"}],skills:["SQL"],achievements:[]});
});

test("links allow GitHub repositories and HTTPS demos without credentials",()=>{
    assert.equal(projectLink(" https://www.github.com/Example/my-app/ ","repo"),"https://github.com/Example/my-app");
    assert.equal(projectLink("https://App.example.org/prototype?lang=kn","demo"),"https://app.example.org/prototype?lang=kn");
    for(const bad of ["https://github.com","https://github.com/org","https://github.com/owner/..","https://github.com/user/repo/issues","https://github.com.evil.org/x/y","http://github.com/x/y"]){
        assert.throws(()=>projectLink(bad,"repo"));
    }
    for(const bad of ["javascript:alert(1)","//evil.org","http://demo.org","https://localhost","https://127.0.0.1","https://example.org@evil.org","https://example.org:123/","https://example.org\\x","https://example.org/\nfoo"]){
        assert.throws(()=>projectLink(bad,"demo"));
    }
});

test("reject empty, duplicate and oversized items and bind audience to application and recipient",()=>{
    const empty={skills:[],achievements:[],projects:[]};
    assert.throws(()=>preparePortfolio({...empty,projects:[newProject()]}));
    assert.throws(()=>preparePortfolio({...empty,projects:[newProject("A"),newProject(" a ")]}));
    assert.throws(()=>preparePortfolio({...empty,skills:[{title:"a".repeat(81),visible:true}]}));
    const a={application:"a",recipient:"r",company:"Company"};
    assert.deepEqual(audience([{...a,title:"Role",shared:true},{...a,application:"b",shared:false}]),[a]);
});
