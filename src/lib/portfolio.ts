import type { ProfessionalProfile } from "./professional-profile";

export type PortfolioItem = { title: string; visible: boolean };
export type Project = PortfolioItem & {
    description: string; repo: string; demo: string; showRepo: boolean; showDemo: boolean;
};
export type Portfolio = { projects: Project[]; skills: PortfolioItem[]; achievements: PortfolioItem[] };
export type Showcase = {
    projects: Pick<Project, "title" | "description" | "repo" | "demo">[];
    skills: string[]; achievements: string[];
};
export type Recipient = { application: string; recipient: string; company: string; title: string; shared: boolean };
export type PortfolioState = { revision: number; draft: Portfolio | null; applications: Recipient[] };
export type PortfolioProfile = {
    id: string; full_name: string; professional: ProfessionalProfile | null; extracted_skills_text: string | null;
};
export const limits = { projects: 10, skills: 40, achievements: 20 };

export function newProject(title = "", description = ""): Project {
    return {title, description, visible:false, repo:"", demo:"", showRepo:false, showDemo:false};
}

// Independent copy. Later profile edits must never publish to recruiters automatically.
export function fromProfile(profile: PortfolioProfile): Portfolio {
    const unique = (labels: string[], max: number, count: number) => {
        const seen = new Set<string>();
        return labels.map(s=>s.trim()).filter(s=>{
            const key=s.toLowerCase();
            if (!key || s.length>max || seen.has(key)) return false;
            seen.add(key);
            return true;
        }).slice(0,count).map(title=>({title,visible:false}));
    };
    return {
        projects: (profile.professional?.projects ?? []).slice(0,limits.projects).map(p=>newProject(p.title,p.description)),
        skills: unique((profile.extracted_skills_text ?? "").split(/[,;\n|]+/),80,limits.skills),
        achievements: unique(profile.professional?.achievements ?? [],500,limits.achievements),
    };
}

export function projectLink(input:string, kind:"repo"|"demo") {
    const raw=input.trim();
    if (!raw) return "";
    if (kind==="repo") {
        const match=/^https:\/\/(?:www\.)?github\.com\/([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100})\/?$/i.exec(raw);
        if (!match || /^\.{1,2}$/.test(match[2])) throw Error("Use a GitHub repository URL like https://github.com/owner/project.");
        return "https://github.com/"+match[1]+"/"+match[2];
    }
    const invalid=Error("Use a public HTTPS demo link without credentials or a custom port.");
    if (!/^https:\/\/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}([/?#].*)?$/i.test(raw) ||
        /[\s\\\p{Cc}]/u.test(raw)) throw invalid;
    const url=new URL(raw);
    if (url.href.length>512 || url.username || url.password || url.port) throw invalid;
    return url.href;
}

export function preparePortfolio(input:Portfolio): Portfolio {
    function clean<T extends PortfolioItem>(items:T[],kind:keyof Portfolio,max:number) {
        if (items.length>limits[kind]) throw Error("Too many "+kind+".");
        const seen = new Set<string>();
        return items.map(item=>{
            const title=item.title.trim();
            if (!title || title.length>max) throw Error("Check the "+kind+" section for empty or oversized entries.");
            if (seen.has(title.toLowerCase())) throw Error("Remove duplicate entries in "+kind+".");
            seen.add(title.toLowerCase());
            return {...item,title};
        });
    }
    return {
        projects:clean(input.projects,"projects",120).map((p,i)=>{
            const description=p.description.trim();
            if (description.length>600) throw Error("Keep project descriptions within 600 characters.");
            try {
                const repo=projectLink(p.repo,"repo"), demo=projectLink(p.demo,"demo");
                return {...p, description,repo,demo,showRepo:!!repo && p.showRepo,showDemo:!!demo && p.showDemo};
            } catch (e) { throw Error("Project "+(i+1)+". "+(e instanceof Error ? e.message : "Check your links.")); }
        }),
        skills:clean(input.skills,"skills",80),
        achievements:clean(input.achievements,"achievements",500),
    };
}

export function previewPortfolio(content: Portfolio): Showcase {
    const visible=(items:PortfolioItem[])=>items.filter(i=>i.visible).map(i=>i.title);
    return {
        projects:content.projects.filter(p=>p.visible).map(p=>({
            title:p.title,description:p.description,repo:p.showRepo?p.repo:"",demo:p.showDemo?p.demo:"",
        })),
        skills:visible(content.skills), achievements:visible(content.achievements),
    };
}

export function audience(applications:Recipient[]) {
    return applications.filter(a=>a.shared).map(({application,recipient,company})=>({application,recipient,company}));
}
