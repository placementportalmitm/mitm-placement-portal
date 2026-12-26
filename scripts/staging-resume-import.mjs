// Run from staging-check.mjs with the seeded student. Never saves a profile.
import assert from "node:assert/strict";
import pdf from "pdfmake/build/pdfmake.js";
import fonts from "pdfmake/build/vfs_fonts.js";

export async function resumeImportChecks(page) {
    assert.equal(new URL(page.url()).origin, "http://127.0.0.1:3217");
    pdf.addVirtualFileSystem(fonts);
    const content = [
        "Kavya Rao", "+91 91234 56789", "EDUCATION", "CGPA 9.7 | Semester 5",
        "TECHNICAL SKILLS", "SQL, Excel, AutoCAD", "PROJECTS", "Water audit — Compared consumption",
        "CERTIFICATIONS", "SQL Foundation", "LANGUAGES", "English, Kannada",
    ];
    const file = {name:"import-sample.pdf", mimeType:"application/pdf",
        buffer:Buffer.from(await pdf.createPdf({content}).getBuffer())};
    const button = (p, name) => p.getByRole("button", {name,exact:true});
    const calls = [];
    const record = request => {
        if (request.method() === "POST" && /\/api\/|\/storage\/|\/rpc\/save_student_profile/.test(request.url())) {
            calls.push(new URL(request.url()).pathname);
        }
    };
    await button(page, "My profile").click();
    await button(page, "Edit Profile").click();
    const edit = page.locator("#student-edit");
    const input = page.locator('input[aria-label="Résumé"]');
    const review = page.getByRole("dialog", {name:"Review résumé details"});
    const fields = async () => edit.evaluate(form => Object.fromEntries(
        [...new FormData(form)].filter(([,value]) => typeof value === "string")));
    await edit.locator('[name="certifications"]').fill("Existing qualification");
    await button(edit,"+ Add project").click();
    await edit.locator('[name="projects_title"]').last().fill("Unfinished project");
    const before = await fields();
    page.on("request", record);
    try {
        await input.setInputFiles({ ...file, buffer:Buffer.from("invalid") });
        await review.getByRole("alert").waitFor();
        await button(review,"Cancel").click();
        await input.setInputFiles(file);
        await review.getByRole("checkbox",{name:/Excel/}).check();
        await button(review,"Cancel").click();
        assert.deepEqual(await fields(), before);
        await button(page,"Review again").click();
        await button(review,"Add to draft (0)").waitFor();
        assert.ok(await button(review,"Add to draft (0)").isDisabled());
        assert.equal(await review.getByText("SQL",{exact:true}).count(),0);
        await review.getByRole("checkbox",{name:/Excel/}).check();
        await review.getByLabel("Edit Skills").fill("Advanced Excel");
        await review.getByRole("checkbox",{name:/Water audit/}).check();
        await review.getByRole("checkbox",{name:/SQL Foundation/}).check();
        await button(review,"Add to draft (3)").click();
        await review.waitFor({state:"hidden"});
        const after = await fields();
        assert.equal(after.fullName, before.fullName);
        assert.equal(after.phone, before.phone);
        assert.equal(after.skills, before.skills + ", Advanced Excel");
        assert.equal(after.certifications, "Existing qualification\nSQL Foundation");
        assert.equal(await edit.locator('[name="projects_title"]').first().inputValue(),"Unfinished project");
        assert.equal(after.projects_title, "Water audit");
        assert.equal(await edit.evaluate(form=>new FormData(form).has("resume_url")),false);
        assert.deepEqual(calls,[]);
        await button(page,"Cancel").click();
        await button(page,"Edit Profile").waitFor();
        console.log("Résumé preview, cancellation, selective edits, draft preservation and no uploads passed");
    } finally {
        page.off("request", record);
    }
}
