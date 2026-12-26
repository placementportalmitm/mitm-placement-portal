// MIT Mysore publishes these lists at /under-graduate/ and /post-graduate/
// on mitmysore.in. The stored names are also the eligibility keys in Supabase.
// Keep the original four keys stable, including the shorter ECE spelling.
type Programme = { short: string; value: string; label?: string };
type Group = { name: string; semesters: number; programmes: Programme[] };

export const programmeGroups: Group[] = [
    {
        name: "Undergraduate", semesters: 8,
        programmes: [
            { short: "Civil Engineering", value: "Civil Engineering" },
            { short: "Computer Engineering", value: "Computer Engineering" },
            { short: "CSBS", value: "Computer Science and Business Systems" },
            { short: "CSE", value: "Computer Science and Engineering" },
            { short: "CSE (AI)", value: "Computer Science and Engineering (Artificial Intelligence)" },
            { short: "CSE (AI/ML)", value: "Computer Science and Engineering (Artificial Intelligence and Machine Learning)" },
            { short: "CSE (Data Science)", value: "Computer Science and Engineering (Data Science)" },
            { short: "CSE (IoT & Cyber Security)", value: "Computer Science and Engineering (IoT and Cyber Security including Blockchain Technology)" },
            { short: "ECE", value: "Electronics and Communication", label: "Electronics and Communication Engineering" },
            { short: "ISE", value: "Information Science and Engineering" },
            { short: "Mechanical Engineering", value: "Mechanical Engineering" },
        ],
    },
    {
        name: "Postgraduate", semesters: 4,
        programmes: [
            { short: "MBA", value: "Master of Business Administration (MBA)" },
            { short: "MCA", value: "Master of Computer Applications (MCA)" },
            { short: "M.Tech (Civil)", value: "M.Tech in Civil Engineering" },
            { short: "M.Tech (CSE)", value: "M.Tech in Computer Science and Engineering" },
            { short: "M.Tech (Thermal Power)", value: "M.Tech in Thermal Power Engineering" },
        ],
    },
];

export const programmes = programmeGroups.flatMap(group => group.programmes);

export function semesterCount(branch: string) {
    return programmeGroups.find(group => group.programmes.some(p => p.value === branch))?.semesters ?? 8;
}

// Preserve previously stored choices without making them options on new profiles.
export function extraBranches(values: string[]) {
    return [...new Set(values)].filter(value => value.trim() && !programmes.some(p => p.value === value));
}
