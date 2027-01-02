export type Entry = { id:string; revision:number; changed:string };
type Publication = Entry & {
    company:string; position:string; state:"pending"|"approved"|"returned"|"withdrawn"; note:string|null;
};
export type Mentor = Publication & {
    mine:boolean; name:string; batch:number|null; programme:string|null; usn:string|null; bio:string; available:boolean;
};
export type Experience = Publication & {
    mentor:string; year:number; rounds:string; advice:string;
};
export type Conversation = Entry & {
    mentor:string; name:string; incoming:boolean; topic:string; question:string;
    state:"pending"|"accepted"|"cancelled"|"closed"|"declined";
    messages:{mentor:boolean;body:string;sent:string}[];
};
export type Network = {
    staff:boolean; batch:number|null; currentYear:number;
    mentors:Mentor[]; stories:Experience[]; requests:Conversation[];
};
export const ongoing = (thread:Conversation) => thread.state==="accepted" || thread.state==="pending";

export function matchesAlumni(query:string, fields:(string|null)[]) {
    const text=fields.join(" ").normalize("NFKC").toLowerCase();
    return query.normalize("NFKC").toLowerCase().trim().split(/\s+/).every(term=>text.includes(term));
}

export function alumniError(code:string) {
    switch(code) {
        case "23505": return "This profile or request already exists. Refresh to see it.";
        case "PT409": return "This item changed. Refresh and check the latest version before continuing.";
        case "PT422": return "Ask your TPO to confirm your USN and graduating batch first.";
        case "PT429": return "Limit reached. Wait 24 hours after a decline. You can have five stories under review and 50 replies per conversation.";
        case "42501": return "This action is unavailable. Refresh to check your permissions or the current status.";
        case "22023": return "Check field lengths and remove contact details, web links or long numbers.";
        default: return "Could not confirm your change. Refresh before trying again.";
    }
}
