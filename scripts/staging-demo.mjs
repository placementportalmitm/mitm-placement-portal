// Staging only. No service key. All local credentials and generated SQL stay under ignored local-exports.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import pdf from "pdfmake/build/pdfmake.js";
import fonts from "pdfmake/build/vfs_fonts.js";

const root = "supabase/local-exports/phase6/";
// Keep interview test credentials separate from existing classroom manifests.
const operations = process.argv.includes("--operations");
const dir = root + (process.argv.includes("--voice") ? "voice/" :
    process.argv.includes("--portfolio") ? "portfolio/" :
    operations ? "operations/" : process.argv.includes("--reliability") ? "reliability/" :
    process.argv.includes("--preparation") ? "preparation/" :
    process.argv.includes("--interview") ? "interview/" : "");
const project = "anonuecqvezwckbrriap";
const url = "https://" + project + ".supabase.co";
const command = process.argv[2];
const names = ["officer", "north", "south", "ready", "review", "missing", "interview", "offer"];
const demo = "recruvia-classroom";
const read = file => readFileSync(dir + file, "utf8").trim();
function save(file, value) { writeFileSync(dir + file, value, { mode: 0o600 }); }
const email = name => demo + "-" + name + "@example.invalid";
const kinds = ["tenth", "twelfth", "degree", "resume"];
const refCheck = "IF NOT EXISTS (SELECT FROM recruvia_private.push_config WHERE project_ref='" + project + "') THEN RAISE EXCEPTION 'Wrong project'; END IF;";
const guard = "IF EXISTS(SELECT FROM public.students) OR EXISTS(SELECT FROM public.jobs) OR EXISTS(SELECT FROM public.recruiters) THEN RAISE EXCEPTION 'Use an empty staging cohort'; END IF;";
if (command === "init") {
    mkdirSync(dir, { recursive: true });
    if (existsSync(dir + "accounts.json")) throw Error("A demo is already prepared. Keep its account file for cleanup.");
    const accounts = Object.fromEntries(names.map(name => [name, { id: randomUUID(), email: email(name),
        password: randomBytes(20).toString("hex") }]));
    if (operations) save("writer.key", randomBytes(32).toString("hex"));
    save("accounts.json", JSON.stringify(accounts, null, 2));
    save("drives.json", JSON.stringify([randomUUID(), randomUUID()]));
}
const accounts = JSON.parse(read("accounts.json"));
const drives = JSON.parse(read("drives.json"));
const ids = names.map(name => accounts[name].id);
const id = name => accounts[name].id;
if (![...ids, ...drives].every(v => /^[a-f0-9-]{36}$/.test(v)) ||
    !names.every(n => accounts[n].email === email(n) && /^[a-f0-9]{40}$/.test(accounts[n].password))) throw Error("Invalid manifest");
const list = "ARRAY['" + ids.join("','") + "']::uuid[]";
const jobs = "ARRAY['" + drives.join("','") + "']::uuid[]";
const check = "IF (SELECT count(*) FROM auth.users WHERE id=ANY(" + list + ") AND raw_app_meta_data->>'demo'='" + demo +
    "' AND email LIKE 'recruvia-classroom-%@example.invalid')<>8 THEN RAISE EXCEPTION 'Wrong class'; END IF;";
const password = n => accounts[n].password;

if (command === "init" || command === "prepare") {
    const rows = names.map(n => "('" + id(n) + "','" + email(n) + "','" + password(n) + "','" +
        (n === 'north' || n === 'south' ? 'hr' : 'student') + "')").join(",\n");
    const cohort = names.slice(3).map((n,i) => "('" + id(n) + "','Demo " + n + "','4MH23" + (i===2 ? 'IS' : 'CS') +
        "09" + (i+1) + "','" + (i===2 ? "ISE" : "CSE") + "'," + (i===2 ? 6 : 8) + ",7,90,92,'SQL, Python')").join(",\n");
    save("1-accounts.sql", `DO $$ BEGIN
${refCheck}
${guard}
INSERT INTO auth.users(id,instance_id,email,aud,role,encrypted_password,email_confirmed_at,confirmation_token,recovery_token,email_change,email_change_token_new,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT uid::uuid,'00000000-0000-0000-0000-000000000000',mail,'authenticated','authenticated',extensions.crypt(pw,extensions.gen_salt('bf')),now(),'','','','',
    '{"provider":"email","providers":["email"],"demo":"recruvia-classroom"}',jsonb_build_object('role',kind),now(),now()
FROM (VALUES ${rows}) AS x(uid,mail,pw,kind);
UPDATE public.users SET role='tpo',tpo_approved_at=now() WHERE id='${id('officer')}';
INSERT INTO public.recruiters(id,full_name,company_name,designation) VALUES
 ('${id("north")}','North Recruiter','North Labs Demo','HR'),('${id('south')}','South Recruiter','South Labs Demo','HR');
INSERT INTO public.students(id,full_name,usn,department,cgpa,current_semester,tenth_percentage,twelfth_percentage,extracted_skills_text)
VALUES ${cohort};
END $$;`);
    save("3-cleanup.sql", `DO $$ BEGIN
${refCheck}
${check}
IF EXISTS(SELECT FROM storage.objects WHERE owner_id=ANY(${list}::text[]) OR split_part(name,'/',1)=ANY(${list}::text[]))
 OR EXISTS(SELECT FROM public.jobs WHERE recruiter_id=ANY(${list}) AND id<>ALL(${jobs}))
 OR EXISTS(SELECT FROM public.applications WHERE (student_id=ANY(${list}))<>(job_id=ANY(${jobs})))
 OR EXISTS(SELECT FROM public.jobs WHERE id=ANY(${jobs}) AND recruiter_id<>ALL(${list}))
 OR EXISTS(SELECT FROM public.student_notifications WHERE job_id=ANY(${jobs}) AND student_id<>ALL(${list}))
 THEN RAISE EXCEPTION 'Files or unexpected dependencies exist. Stop and review.'; END IF;
DELETE FROM recruvia_private.account_events WHERE subject=ANY(${list}) AND actor=ANY(${list});
DELETE FROM public.applications WHERE student_id=ANY(${list}) AND job_id=ANY(${jobs});
DELETE FROM public.jobs WHERE id=ANY(${jobs}) AND recruiter_id=ANY(${list});
DELETE FROM auth.users WHERE id=ANY(${list}) AND raw_app_meta_data->>'demo'='${demo}';
END $$;`);
    console.log("Private demo manifest and setup SQL prepared under " + dir);
    process.exit(0);
}
const key = readFileSync(root + "publishable.txt", "utf8").trim();
if (!key.startsWith("sb_publishable_")) throw Error("Staging publishable key required");
if (["start","build","preview"].includes(command)) {
    const args = command === "build" ? ["build"] : [command === "preview" ? "start" : "dev", "--hostname", "127.0.0.1", "--port", "3217"];
    const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", ...args],
        { stdio: "inherit", env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: key,
            AI_OPERATIONS_KEY: operations ? read("writer.key") : "",
            PROJECT_REVIEW_SIGNING_KEY: randomBytes(48).toString("hex") } });
    server.on("exit", code => process.exit(code ?? 1));
} else {
    if (!["upload","unlink"].includes(command)) throw Error("Choose init, prepare, upload, start, build, preview or unlink");
    const ok = ({data,error}) => { if (error) throw Error(error.message); return data; };
    pdf.addVirtualFileSystem(fonts);
    const makePdf = async (heading, body) => Buffer.from(await pdf.createPdf({ content: [
        { text: "RECRUVIA   /   STAGING SAMPLE", fontSize: 11, color: "#4338ca" },
        { text: heading, fontSize: 24, margin: [0,25,0,14] }, { text: body, fontSize: 14 },
        { text: "Synthetic record for a classroom demonstration only.", margin:[0,20,0,0], color:"#64748b" }] }).getBuffer());
    const labels = { tenth: "Class 10", twelfth: "Class 12", degree:"Degree", resume:"Resume" };
    for (const n of ["ready","review","interview","offer"]) {
        const c = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
        const login = ok(await c.auth.signInWithPassword({email:email(n),password:password(n)}));
        if (login.user.id !== id(n) || login.user.app_metadata.demo !== demo) throw Error("Unexpected account");
        const store = c.storage.from("student-documents");
        const fields = {};
        const paths = [];
        const bodies = { tenth:"Percentage: " + (n==="review" ? "87" : "90") + "%", twelfth:"Percentage: 92%",
            degree:"Cumulative Grade Point Average (CGPA): 8.00 / 10", resume:"Python, SQL. Project: Campus resource planner." };
        for (const kind of kinds) {
            const path = id(n) + "/" + kind + "/" + drives[0] + ".pdf";
            paths.push(path);
            fields[kind === "resume" ? "resume_url" : kind + "_marks_url"] = command==="upload" ? path : null;
            if (command === "upload") {
                const data = await makePdf("Demo " + n + " / " + labels[kind], bodies[kind]);
                const {error} = await store.upload(path,data,{contentType:"application/pdf",upsert:false});
                if (error && String(error.statusCode) !== "409") throw error;
            }
        }
        if (command === "unlink") {
            const profile = ok(await c.from("students").select(Object.keys(fields).join(",")).eq("id",id(n)).single());
            if (Object.values(profile).some(p => p && !paths.includes(p))) throw Error("Unexpected profile file. Review manually.");
        }
        ok(await c.from("students").update(fields).eq("id",id(n)).select("id").single());
        if (command==="unlink") ok(await store.remove(paths));
        await c.auth.signOut({scope:"local"});
    }
    if (command === "upload") {
        const letter = await makePdf("Demo offer / North Labs", "Demo offer · Analyst · 6 LPA. For demonstration only.");
        save("2-drives.sql",`BEGIN;
DO $$ BEGIN
${refCheck}
${check}
IF EXISTS(SELECT FROM public.students WHERE id<>ALL(${list})) OR EXISTS(SELECT FROM public.jobs)
 THEN RAISE EXCEPTION 'Unexpected staging data'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE rules record; s record; roster jsonb; app uuid; interview uuid; BEGIN
PERFORM set_config('request.jwt.claim.sub','${id("officer")}',true);
PERFORM public.review_recruiter('${id("north")}',true);
PERFORM public.review_recruiter('${id("south")}',true);
SELECT jsonb_agg(jsonb_build_object('id',id,'usn',usn,'year',graduation_year)) INTO roster FROM public.students WHERE id=ANY(${list});
PERFORM public.set_graduation_year(roster,2027);
FOR s IN SELECT * FROM public.students WHERE id IN ('${id("ready")}','${id("interview")}','${id("offer")}') LOOP
    PERFORM public.verify_student_academics(s.id,s.usn,s.cgpa,0,'CSE');
END LOOP;
PERFORM set_config('request.jwt.claim.sub','${id("north")}',true);
INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,required_skills,min_cgpa,max_backlogs_allowed,location)
VALUES ('${drives[0]}','${id("north")}','Analyst','Build Python ETL jobs and SQL reports.',6,'Mass','{CSE,ISE}',now()+interval '10 days','{Python,SQL,Git}',7,0,'Mysuru');
PERFORM set_config('request.jwt.claim.sub','${id("south")}',true);
INSERT INTO public.jobs(id,recruiter_id,title,description,ctc_lpa,tier,allowed_departments,deadline,required_skills,min_cgpa,max_backlogs_allowed,location)
VALUES ('${drives[1]}','${id("south")}','Web Engineer','Build React components with accessible navigation.',9,'Dream','{CSE}',now()+interval '14 days','{React,TypeScript}',7.5,0,'Bengaluru');
PERFORM set_config('request.jwt.claim.sub','${id("interview")}',true);
SELECT * INTO STRICT rules FROM public.current_placement_rules();
INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES('${id("interview")}','${drives[0]}',rules.version,rules.rules);
INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES('${id("interview")}','${drives[1]}',rules.version,rules.rules);
PERFORM set_config('request.jwt.claim.sub','${id("offer")}',true);
INSERT INTO public.applications(student_id,job_id,rules_version,accepted_rules) VALUES('${id("offer")}','${drives[0]}',rules.version,rules.rules);
PERFORM set_config('request.jwt.claim.sub','${id("north")}',true);
SELECT id INTO STRICT app FROM public.applications WHERE student_id='${id("offer")}' AND job_id='${drives[0]}';
SELECT id INTO STRICT interview FROM public.applications WHERE student_id='${id("interview")}' AND job_id='${drives[0]}';
UPDATE public.applications SET status='shortlisted' WHERE id=interview;
UPDATE public.applications SET status='interviewing',interviewer_name='North panel',interview_round='Technical',
 interview_at=date_trunc('hour',now())+interval '2 days',interview_end_at=date_trunc('hour',now())+interval '2 days 30 minutes',
 interview_location='Lab 1' WHERE id=interview;
PERFORM public.mark_drive_attendance('${drives[0]}',interview,'checkin','present',0);
PERFORM public.issue_placement_offer(app,6,'${letter.toString('base64')}',now()+interval '4 days');
END $$;
COMMIT;`);
    }
    console.log(command === "upload" ? "Prepared 16 private PDFs and drive SQL." : "Removed only the generated object paths.");
}
