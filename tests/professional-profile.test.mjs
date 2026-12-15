import test from "node:test";
import assert from "node:assert/strict";
import { emptyProfessionalProfile, parseProfileLink, professionalFromForm } from "../src/lib/professional-profile.ts";

test("professional details remain optional and empty rows are skipped", () => {
    const form = new FormData();
    form.set("projects_title", " ");
    assert.deepEqual(professionalFromForm(form), emptyProfessionalProfile);
    form.set("projects_description", "Missing title");
    assert.throws(() => professionalFromForm(form), /title/);
});

test("multiple entries retain their description and order after editing", () => {
    const form = new FormData();
    for (const title of [" First ", "Second"]) {
        form.append("projects_title", title);
        form.append("projects_description", title.trim() + " description");
    }
    form.set("internships_title", "Engineer");
    form.set("languages", "English, Kannada, ENGLISH");
    form.set("certifications", "SQL\nCloud\nSQL");
    form.set("achievements", " Hackathon finalist ");
    const profile = professionalFromForm(form);
    assert.deepEqual(profile.projects, [
        {title:"First", description:"First description"}, {title:"Second", description:"Second description"},
    ]);
    assert.equal(profile.internships[0].title, "Engineer");
    assert.deepEqual(profile.languages, ["English", "Kannada"]);
    assert.deepEqual(profile.certifications, ["SQL", "Cloud"]);
    assert.deepEqual(profile.achievements, ["Hackathon finalist"]);
});

test("professional profile links require HTTPS, reject credentials and enforce profile domains", () => {
    for (const input of ["javascript:alert(1)", "http://example.com", "https://user@example.org", "https://example.org/a b"]) {
        assert.throws(() => parseProfileLink("portfolio_url", input));
    }
    assert.throws(() => parseProfileLink("github_url","https://github.com.example.org/username"));
    assert.throws(() => parseProfileLink("linkedin_url","https://linkedin.com/company/example"));
    assert.equal(parseProfileLink("linkedin_url","https://in.linkedin.com/in/test/?ref=shared"),"https://in.linkedin.com/in/test/");
    assert.equal(parseProfileLink("github_url","https://GitHub.com/test-dev"),"https://github.com/test-dev");
    assert.equal(parseProfileLink("portfolio_url","https://example.org/my-work"),"https://example.org/my-work");
});
