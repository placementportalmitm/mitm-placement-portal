import type { StudentDrive } from "../components/drive-details";

export type DriveTopic = "eligibility" | "deadline" | "details" | "skills" | "mock" | "resume";
type Topic = DriveTopic | "applications" | "interviews" | "offers" | "profile" | "career" |
    "help" | "support" | "drives" | "eligible" | "rules" | "policy" | "clarify";
export type Plan = { topic: Topic; drive?: string; choices?: string[] };
type Drive = Pick<StudentDrive, "id" | "company_name" | "title">;

const normal = (s: string) => s.normalize("NFKC").toLowerCase().replaceAll("résumé","resume").replace(/[^\p{L}\p{N}+#]+/gu," ").trim();
const driveTopics: Topic[] = ["eligibility","deadline","details","skills","mock","resume"];
export const needsDrive = (topic: Topic): topic is DriveTopic => driveTopics.includes(topic);
const offer = /\b(offers?|higher tier|upgrad\w*|accept\w*|declin\w*|placement lock|placed|dream company)\b/;
const consequence = /\b(penalt\w*|punish\w*|fine[ds]?|banned|ban|blacklist\w*|exception\w*|waive\w*|sanction\w*|suspend\w*|suspension|policy|rules?)\b/;

export function followsPolicy(question: string) {
    const q = normal(question);
    return /^(and|then|also|what about|how about|what if|if i|why|when|how so|can i still|can i apply (?:again|for another|to another))\b/.test(q) ||
        /\b(it|that|this|those|them|these|instead|afterwards|higher tier)\b/.test(q);
}

// The subject survives short follow-ups. Do not carry a policy turn into a new topic.
export function policyContext(question: string, anchor?: string, last?: Plan) {
    const current = normal(question);
    // Resolve pronouns after private dashboard checks without passing any private data.
    if (!anchor && last?.topic==="interviews" && /\b(miss it|skip it|can t attend|cannot attend|miss the round)\b/.test(current))
        return "What are the attendance rules for an interview round?";
    if (!anchor && last?.topic==="offers" && /\b(accept it|decline it|it expires|miss its deadline|can i still apply|apply again|apply (?:for |to )?another drive)\b/.test(current))
        return "How does a placement offer affect further applications?";
    if (!anchor || !followsPolicy(question)) return undefined;
    const domain = (q: string) => offer.test(q) ? "offer" :
        /\b(dress|wear|clothes|attire)\b/.test(q) ? "dress" :
        /\b(attend\w*|rounds?|interviews?|venue|arrive|absence)\b/.test(q) ? "round" :
        /\b(cgpa|eligib\w*|branch|backlogs?)\b/.test(q) ? "academic" : "";
    const next = domain(current);
    if (next && next !== domain(normal(anchor))) return undefined;
    return anchor;
}

export function planQuestion(question: string, jobs: Drive[], last?: Plan, policyAnchor?: string): Plan {
    const q = normal(question);
    if (/^(hi|hey|hello|help|what can you do|how can you help me)( recruvia)?$/.test(q)) return {topic:"help"};
    const has = (name?: string | null) => !!name && normal(name).length >= 2 &&
        (" "+q+" ").includes(" "+normal(name)+" ");
    const byName = jobs.filter(j=>has(j.company_name));
    const byTitle = jobs.filter(j=>has(j.title));
    const both = byName.filter(j=>byTitle.includes(j));
    const matches = both.length ? both : [...new Set([...byName, ...byTitle])];
    const context = policyContext(question,policyAnchor,last);
    const other = /\b(another|other|different|switch|change drive)\b/.test(q);
    const prior = !other && last?.drive && jobs.some(job=>job.id===last.drive) ? last.drive : undefined;
    // A named drive always wins. Never silently attach an unknown company to the previous drive.
    const newName = /\b(?:at|for|about|of)\s+(?!(?:it|that|this|the|my|its|me|a|an|eligibility|skills|deadlines?|backlogs?|cgpa|branch)\b)\w+/.test(q);
    const drive = matches.length===1 ? matches[0].id : matches.length || newName ? undefined : prior;
    const scoped = (topic: Topic): Plan => ({ topic, drive, ...(matches.length>1 ? {choices:matches.map(j=>j.id)} : {}) });
    if (/^(?:show |read |open |show me |view )?(?:the |all |current |published )*(?:placement )?(?:rules|rulebook|rule book|placement policy)$/.test(q))
        return { topic:"rules" };
    const activity = (topic: "interviews" | "applications" | "offers"): Plan =>
        matches.length || /\b(it|this|that|there)\b/.test(q) ? scoped(topic) : {topic};
    if (context && !matches.length && /\b(miss it|skip it|accept it|decline it|it expires|after that)\b/.test(q))
        return {topic:"policy"};
    if (/\b(my offers?|offer letter|offer history|offer status|pending offers?|offer deadline|my response deadline|any offers?|have (?:an? )?offer|when .*offer expire\w*)\b/.test(q) &&
        !consequence.test(q) && !/\b(what if|can i|after|declin\w*|accept\w*|why)\b/.test(q)) return activity("offers");
    if (consequence.test(q) || offer.test(q) || /\b(dress|wear|miss\w* (?:a |an |my |the )?(?:round|interview)|cannot attend|can t attend|absent)\b/.test(q))
        return {topic:"policy"};
    if (context && offer.test(normal(context)) && /\b(it|higher|expire\w*|deadline|still apply|apply again|apply (?:for |to )?another drive|then)\b/.test(q))
        return {topic:"policy"};
    if (/\b(mock interview\w*|practi[cs]e (?:an? |my |for )?(?:\w+ )?interview\w*|interview practice)\b/.test(q)) return scoped("mock");
    if (/\b(ats|resume check|analy[sz]e (?:my )?resume|review (?:my )?resume|resume score)\b/.test(q)) return scoped("resume");
    if (/\b(career\w*|roadmaps?)\b/.test(q)) return {topic:"career"};
    if (/\b(skills? gaps?|quizzes|quiz|study plan|study materials?|learning plan|revision notes|prepare for)\b/.test(q)) return scoped("skills");
    if (/\b(placement support|contact (?:the )?tpo|help desk|placement office contact|raise a ticket)\b/.test(q)) return {topic:"support"};
    if (/\b(edit|upload|update|change|generate|complete|build|create|open|fill)\b/.test(q) && /\b(profile|resume|documents?|cgpa|marks|branch|certificate\w*|batch)\b/.test(q))
        return {topic:"profile"};
    const timing = /^(and |what about )?(when|when is it|how long|until when|what time|when is the deadline|what is the deadline)$/.test(q);
    if (timing && (last?.topic==="offers" || last?.topic==="interviews")) return last;
    if (last?.topic==="interviews" && /^(where is it|where|which round|what round|where do i go|what is the venue)$/.test(q)) return last;
    if (/\b(my (?:next |upcoming |scheduled )?(?:interviews?|rounds?)|interview (?:dates?|schedule|time|updates?|link|venue|location)|upcoming interviews?|when (?:is|are) (?:the )?interviews?)\b/.test(q)) return activity("interviews");
    if (/\b(my applications?|track applications?|application (status|history)|have i applied|did i apply|am i shortlisted|my results?|application updates?|my status|was i selected)\b/.test(q)) return activity("applications");
    if (/\b(which|list|show|all|any|find)\b/.test(q) && /\b(drives?|jobs?|roles?|companies|apply)\b/.test(q) && !matches.length)
        return {topic:/eligib|can i apply|qualify/.test(q)?"eligible":"drives"};
    if (/\b(deadlines?|last date|apply by|closing date|when .*close|still open|close[sd]?)\b/.test(q)) return scoped("deadline");
    if (/\b(eligib\w*|cgpa|branch\w*|backlogs?|arrears|cut ?off|qualify|apply|appl(?:y|ying) blocked|why not)\b/.test(q)) return scoped("eligibility");
    if (/\b(required skills|skills|package|salary|ctc|location|job description|requirements|drive details|where is it|pay)\b/.test(q))
        return scoped("details");
    if (matches.length && last && ["interviews","applications","offers"].includes(last.topic) && /^(what about|how about|and|for)\b/.test(q)) return scoped(last.topic);
    if (matches.length && !context) return scoped(last && needsDrive(last.topic) ? last.topic : "details");
    if (other && last && needsDrive(last.topic) && /\bdrive\b/.test(q)) return scoped(last.topic);
    if (prior && last && needsDrive(last.topic) && timing) return scoped("deadline");
    if (!context && /^(?:and |then )?(?:it|what about (?:it|that|this)|when|when is it|what next|why|why not|what do you mean|can i do that|can i still do it|what if i miss it|how)$/.test(q))
        return {topic:"clarify"};
    return {topic:"policy"};
}

export const followUps: Record<Topic,string[]> = {
    help:["Check my eligibility", "My applications", "View placement rules"],
    eligibility:["When does it close?", "What skills are required?"],
    deadline:["Am I eligible?", "What skills are required?"],
    details:["Am I eligible?", "When does it close?", "Check my ATS score"],
    skills:["Check my ATS score", "Mock interview"],
    resume:["Show skill gaps", "Am I eligible?"],
    mock:["What skills are required?", "My interview schedule"],
    applications:["My interview schedule", "Show my offers"],
    interviews:["Mock interview", "What if I miss a round?"],
    offers:["Can I apply after accepting an offer?", "What if I decline an offer?"],
    drives:["Which drives am I eligible for?", "Check my eligibility"],
    eligible:["Check my eligibility", "Show skill gaps"],
    career:["Show skill gaps", "Check my ATS score"],
    profile:["Check my eligibility", "Check my ATS score"],
    support:["View placement rules", "My applications"],
    policy:["View placement rules", "Check my eligibility"],
    rules:["Can I apply after accepting an offer?", "What if I miss a round?"],
    clarify:["Check my eligibility", "My interview schedule", "Show my offers"],
};
