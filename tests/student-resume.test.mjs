import assert from "node:assert/strict";
import test from "node:test";
import { generateResume } from "../src/lib/student-resume.ts";

const student = {
    full_name: "Ananya Rao", email: "ananya@example.com", phone_number: null,
    usn: "4MH23IS000", branch: null, department: "Information Science and Engineering",
    current_semester: 6, cgpa: 8.64, tenth_percentage: null, twelfth_percentage: null,
    extracted_skills_text: null,
};

test("a saved profile alone produces a named PDF suitable for private storage", async () => {
    const file = await generateResume(student, [], "", "");
    assert.equal(file.name, "Ananya-Rao-Resume.pdf");
    assert.equal(file.type, "application/pdf");
    assert.equal(await file.slice(0, 5).text(), "%PDF-");
    assert.match(await file.slice(-16).text(), /%%EOF\s*$/);
    assert.ok(file.size < 5 * 1024 * 1024);
});

test("a résumé requires a name, a branch or department, and a contact method", async () => {
    for (const missing of [{ full_name: " " }, { department: "" }, { email: "" }]) {
        await assert.rejects(generateResume({ ...student, ...missing }, [], "", ""), /Edit Profile/);
    }
});

test("a saved professional profile produces a PDF with clickable, safe profile links", async () => {
    const professional = {
        projects: [{ title: "Portal", description: "Built with React" }],
        internships: [{ title: "Intern", description: "Created dashboards" }],
        certifications: ["Cloud"], achievements: ["Hackathon"], languages: ["English", "Kannada"],
        github_url: "https://github.com/example", linkedin_url: "https://linkedin.com/in/example",
        portfolio_url: "javascript:alert(1)",
    };
    const file = await generateResume({ ...student, professional }, ["React"]);
    const pdf = Buffer.from(await file.arrayBuffer()).toString("latin1");
    assert.match(pdf, /github\.com\/example/);
    assert.match(pdf, /linkedin\.com\/in\/example/);
    assert.doesNotMatch(pdf, /javascript:/);
});
