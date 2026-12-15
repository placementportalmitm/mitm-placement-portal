import type { ProfessionalProfile, ExperienceEntry } from "./professional-profile";
import pdfMake from "pdfmake/build/pdfmake.js";
import fonts from "pdfmake/build/vfs_fonts.js";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";

pdfMake.addVirtualFileSystem(fonts);

export type ResumeProfile = {
    professional?: ProfessionalProfile | null;
    full_name: string;
    email: string;
    phone_number: string | null;
    usn: string;
    branch: string | null;
    department: string;
    current_semester: number | null;
    cgpa: number | null;
    tenth_percentage: number | null;
    twelfth_percentage: number | null;
    extracted_skills_text: string | null;
};

const ink = "#172D43";
const accent = "#08685F";
const muted = "#435669";

function section(title: string): Content {
    return {
        text: title.toUpperCase(), headlineLevel: 1, fontSize: 10, bold: true, characterSpacing: 1.6,
        color: accent, margin: [0, 15, 0, 6],
    };
}

function score(value: number | null, max: number) {
    if (value == null || !Number.isFinite(value) || value < 0 || value > max) return "";
    return max === 10 ? `CGPA  ${value.toFixed(2)} / 10` : `${value.toFixed(2)}%`;
}

function educationRow(label: string, result: string): Content {
    return {
        columns: [
            { text: label, bold: true, width: "*" },
            { text: result, width: "auto", bold: true, alignment: "right" },
        ],
        columnGap: 12, margin: [0, 2, 0, 2],
    };
}

function notes(text: string) {
    return text.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
}

function addEntries(content: Content[], heading: string, entries: ExperienceEntry[], additional: string[] = []) {
    if (!entries.length && !additional.length) return;
    content.push(section(heading));
    for (const entry of entries) {
        content.push({
            text: [{ text: entry.title, bold: true }, entry.description ? " — " + entry.description : ""],
            marginBottom: 4,
        });
    }
    if (additional.length) content.push({ ul: additional.map(text => ({ text, marginBottom: 3 })), markerColor: accent });
}

function linksFor(profile?: ProfessionalProfile | null): Content[] {
    if (!profile) return [];
    const links: Content[] = [];
    for (const [label, href] of [["GitHub", profile.github_url], ["LinkedIn", profile.linkedin_url], ["Portfolio", profile.portfolio_url]] as const) {
        if (!href || !URL.canParse(href)) continue;
        const url = new URL(href);
        if (url.protocol !== "https:" || url.username || url.password) continue;
        const display = url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/$/, "");
        if (links.length) links.push("     |     ");
        links.push({ text: display.length <= 46 ? display : label, link: href, color: accent, decoration: "underline" });
    }
    return links;
}

export async function generateResume(
    profile: ResumeProfile, skills: string[], projects = "", experience = "",
): Promise<File> {
    const name = profile.full_name.trim().replace(/\s+/g, " ");
    const branch = profile.branch?.trim() || profile.department?.trim();
    const contact = [profile.email?.trim(), profile.phone_number?.trim()].filter(Boolean);
    if (!name || !branch || !contact.length) {
        throw new Error("Complete your name, branch and contact details in Edit Profile first.");
    }
    const academicDetails = [
        profile.current_semester ? `Semester ${profile.current_semester}` : "",
        profile.usn?.trim() ? `USN  ${profile.usn.trim()}` : "",
    ].filter(Boolean);

    const professional = profile.professional;
    const links = linksFor(professional);
    const content: Content[] = [
        { text: name, bold: true, fontSize: name.length > 26 ? 25 : 32, lineHeight: 1.1 },
        { text: branch, fontSize: 14, color: accent, margin: [0, 4, 0, 8] },
        { text: contact.join("     |     "), fontSize: 11, color: muted },
    ];
    if (links.length) content.push({ text: links, fontSize: 10, marginTop: 5 });
    content.push(
        { canvas: [{ type: "line", x1: 0, y1: 0, x2: 499, y2: 0, lineWidth: 1.4, lineColor: accent }], marginTop: 17 },
        section("Education"),
        educationRow("Maharaja Institute of Technology Mysore", score(profile.cgpa, 10)),
    );
    if (academicDetails.length) {
        content.push({ text: academicDetails.join("     |     "), fontSize: 10.5, color: muted, marginBottom: 8 });
    }
    const twelfth = score(profile.twelfth_percentage, 100);
    const tenth = score(profile.tenth_percentage, 100);
    if (twelfth) content.push(educationRow("Class XII", twelfth));
    if (tenth) content.push(educationRow("Class X", tenth));
    if (skills.length) {
        content.push(section("Technical skills"), { text: skills.join("  ·  "), lineHeight: 1.5 });
    }
    addEntries(content, "Internships", professional?.internships ?? []);
    addEntries(content, "Projects", professional?.projects ?? [], notes(projects));
    addEntries(content, "Certifications", [], professional?.certifications);
    addEntries(content, "Achievements", [], professional?.achievements);
    addEntries(content, "Additional experience", [], notes(experience));
    if (professional?.languages.length) {
        content.push(section("Languages"), { text: professional.languages.join("  ·  ") });
    }

    const definition: TDocumentDefinitions = {
        pageSize: "A4", pageMargins: [48, 52, 48, 54],
        info: { title: `${name} — Résumé`, author: name },
        defaultStyle: { font: "Roboto", fontSize: 11, lineHeight: 1.2, color: ink },
        content,
        pageBreakBefore: (node, container) =>
            node.headlineLevel === 1 && container.getFollowingNodesOnPage().length === 0,
        footer: (page, total) => total > 1 ? {
            text: `${name}    /    ${page} of ${total}`, fontSize: 9, color: muted,
            alignment: "right", margin: [48, 12, 48, 0],
        } : "",
    };
    const blob = await pdfMake.createPdf(definition).getBlob();
    const filename = name.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "Student";
    return new File([blob], `${filename}-Resume.pdf`, { type: "application/pdf" });
}
